import { describe, expect, test } from 'bun:test'

import {
  buildHerdrResumeArgv,
  createHerdrReportGate,
  createHerdrSessionTracker,
  deriveHerdrState,
  deriveHerdrTurnOutcome,
  herdrSessionReportOptions,
  startHerdrStateReporting,
} from '../herdr-state'

import type {
  HerdrClient,
  HerdrReportOptions,
  HerdrState,
  HerdrTurnEvent,
  HerdrTurnEventOptions,
} from '../herdr'
import type {
  HerdrAdmissionSnapshot,
  HerdrChatSnapshot,
  HerdrLoginSnapshot,
  HerdrQueueSnapshot,
  HerdrTurnMessageSnapshot,
} from '../herdr-state'

describe('deriveHerdrState', () => {
  test('chat surface with nothing in flight is idle (fresh-login prompt)', () => {
    expect(deriveHerdrState({ surface: 'chat' })).toEqual({ state: 'idle' })
  })

  test('starting derives no state: not working, not early idle', () => {
    expect(deriveHerdrState({ surface: 'starting' })).toBeNull()
  })

  test('starting with admission/queue activity is still silence', () => {
    // Fresh-login blip: session admission resolving while auth is
    // still settling must not read as a working turn before
    // session_ready / a chat surface exists.
    for (const extra of [
      { chainInProgress: true },
      { queuedCount: 1 },
      { queuedCount: 1, admissionPhase: 'requested' as const },
      { queuedCount: 1, admissionPhase: 'starting' as const },
      { queueProcessing: true },
      { streamStatus: 'waiting' as const },
      { retrying: true },
      { capacityWait: true },
    ]) {
      expect(deriveHerdrState({ surface: 'starting', ...extra })).toBeNull()
    }
    // The same admission activity on the chat surface (after
    // readiness) still derives working: prompt --wait depends on it.
    expect(
      deriveHerdrState({
        surface: 'chat',
        queuedCount: 1,
        admissionPhase: 'starting',
      }),
    ).toEqual({ state: 'working', message: 'Waiting for session' })
  })

  test('starting with a blocked surface is still blocked', () => {
    expect(deriveHerdrState({ surface: 'starting', askUser: true })).toEqual({
      state: 'blocked',
      message: 'Waiting for your answer',
      kind: 'question',
    })
  })

  test('login gate is blocked waiting for login', () => {
    expect(deriveHerdrState({ surface: 'login' })).toEqual({
      state: 'blocked',
      message: 'Waiting for login',
      kind: 'auth',
    })
  })

  test('login error is blocked with login-failed message', () => {
    expect(deriveHerdrState({ surface: 'login', loginError: 'boom' })).toEqual({
      state: 'blocked',
      message: 'Login failed',
      kind: 'auth',
    })
  })

  test('project picker is blocked', () => {
    expect(deriveHerdrState({ surface: 'project-picker' })).toEqual({
      state: 'blocked',
      message: 'Waiting for project selection',
      kind: 'question',
    })
  })

  test('ask-user dialog is blocked even mid-turn', () => {
    expect(
      deriveHerdrState({
        surface: 'chat',
        askUser: true,
        chainInProgress: true,
        streamingCount: 1,
      }),
    ).toEqual({
      state: 'blocked',
      message: 'Waiting for your answer',
      kind: 'question',
    })
  })

  test('every in-flight signal counts as working (no early idle)', () => {
    const workingInputs = [
      { chainInProgress: true },
      { streamingCount: 1 },
      { activeSubagentCount: 2 },
      { pendingBashCount: 1 },
    ]
    for (const extra of workingInputs) {
      expect(deriveHerdrState({ surface: 'chat', ...extra })?.state).toBe(
        'working',
      )
    }
  })

  test('retry and capacity waits are working with a message', () => {
    expect(deriveHerdrState({ surface: 'chat', retrying: true })).toEqual({
      state: 'working',
      message: 'Retrying',
    })
    expect(
      deriveHerdrState({
        surface: 'chat',
        retrying: true,
        capacityWait: true,
      }),
    ).toEqual({ state: 'working', message: 'Waiting for capacity' })
  })

  test('blocked beats working beats idle', () => {
    expect(
      deriveHerdrState({
        surface: 'login',
        chainInProgress: true,
      })?.state,
    ).toBe('blocked')
    expect(
      deriveHerdrState({ surface: 'chat', streamingCount: 0 })?.state,
    ).toBe('idle')
  })
})

const fakeStore = <T>(initial: T) => {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    set: (next: T) => {
      state = next
      for (const listener of listeners) listener()
    },
    listenerCount: () => listeners.size,
  }
}

const idleChat: HerdrChatSnapshot = {
  askUserState: null,
  isChainInProgress: false,
  streamingAgents: new Set(),
  activeSubagents: new Set(),
  isRetrying: false,
  isCapacityWait: false,
  pendingBashMessages: [],
}

const recordingClient = (enabled = true) => {
  const reports: Array<{
    state: HerdrState
    message?: string
    opts?: HerdrReportOptions
  }> = []
  const sessionReports: Array<{ chatId: string; resumeArgv?: string[] }> = []
  const turnEvents: Array<{
    event: HerdrTurnEvent
    turnId: string
    opts?: HerdrTurnEventOptions
  }> = []
  /** State reports and turn events interleaved, for ordering asserts. */
  const log: string[] = []
  const client: HerdrClient = {
    enabled,
    reportState: (state, opts) => {
      reports.push({ state, message: opts?.message, opts })
      log.push(`state:${state}`)
    },
    reportSession: (chatId, resumeArgv) =>
      sessionReports.push({ chatId, resumeArgv }),
    reportTurnEvent: (event, turnId, opts) => {
      turnEvents.push({ event, turnId, opts })
      log.push(`event:${event}`)
    },
    release: async () => {},
    releaseNow: async () => {},
  }
  return { client, reports, sessionReports, turnEvents, log }
}

describe('startHerdrStateReporting', () => {
  test('reports initial state and follows store changes', () => {
    const { client, reports } = recordingClient()
    const chatStore = fakeStore(idleChat)
    const loginStore = fakeStore<HerdrLoginSnapshot>({ error: null })

    const stop = startHerdrStateReporting({
      surface: 'chat',
      client,
      chatStore,
      loginStore,
      idleDelayMs: 0,
    })
    expect(reports.map((r) => r.state)).toEqual(['idle'])

    chatStore.set({ ...idleChat, isChainInProgress: true })
    chatStore.set({
      ...idleChat,
      isChainInProgress: true,
      askUserState: { questions: [] },
    })
    chatStore.set(idleChat)
    expect(reports.map((r) => r.state)).toEqual([
      'idle',
      'working',
      'blocked',
      'idle',
    ])
    expect(reports[2].message).toBe('Waiting for your answer')

    stop()
    chatStore.set({ ...idleChat, isChainInProgress: true })
    expect(reports).toHaveLength(4)
    expect(chatStore.listenerCount()).toBe(0)
    expect(loginStore.listenerCount()).toBe(0)
  })

  test('idle after working is debounced; turn-start flicker absorbed', () => {
    const { client, reports } = recordingClient()
    const chatStore = fakeStore(idleChat)
    const scheduledRef: { fn: (() => void) | null } = { fn: null }
    const stop = startHerdrStateReporting({
      surface: 'chat',
      client,
      chatStore,
      loginStore: fakeStore<HerdrLoginSnapshot>({ error: null }),
      schedule: (fn) => {
        scheduledRef.fn = fn
        return fn
      },
      cancelScheduled: () => {
        scheduledRef.fn = null
      },
    })
    // Initial idle is immediate; working is immediate.
    expect(reports.map((r) => r.state)).toEqual(['idle'])
    chatStore.set({ ...idleChat, isChainInProgress: true })
    // Brief idle gap at turn start: held, then working resumes.
    chatStore.set(idleChat)
    expect(reports.map((r) => r.state)).toEqual(['idle', 'working'])
    chatStore.set({ ...idleChat, isChainInProgress: true })
    expect(scheduledRef.fn).toBeNull()
    // Genuine idle: reported once the delay elapses.
    chatStore.set(idleChat)
    // (duplicate working: the real client dedupes identical reports)
    expect(reports.map((r) => r.state)).toEqual(['idle', 'working', 'working'])
    scheduledRef.fn?.()
    expect(reports.map((r) => r.state)).toEqual([
      'idle',
      'working',
      'working',
      'idle',
    ])
    stop()
  })

  test('shared gate: surface-change restart mid-turn does not report idle', () => {
    const { client, reports } = recordingClient()
    const chatStore = fakeStore(idleChat)
    const loginStore = fakeStore<HerdrLoginSnapshot>({ error: null })
    const gate = createHerdrReportGate()
    const scheduledRef: { fn: (() => void) | null } = { fn: null }
    const schedule = (fn: () => void) => {
      scheduledRef.fn = fn
      return fn
    }
    const cancelScheduled = () => {
      scheduledRef.fn = null
    }
    // Turn starts on the chat surface: idle -> working.
    const stopFirst = startHerdrStateReporting({
      surface: 'chat',
      client,
      chatStore,
      loginStore,
      gate,
      schedule,
      cancelScheduled,
    })
    chatStore.set({ ...idleChat, isChainInProgress: true })
    expect(reports.map((r) => r.state)).toEqual(['idle', 'working'])
    // Surface flaps (effect restart) while the store briefly reads idle
    // between submit and chain start. With a per-instance gate the new
    // instance's initial idle would bypass the debounce and herdr's
    // prompt --wait would match it as completion; the shared gate holds
    // it.
    chatStore.set(idleChat)
    stopFirst()
    const stopSecond = startHerdrStateReporting({
      surface: 'chat',
      client,
      chatStore,
      loginStore,
      gate,
      schedule,
      cancelScheduled,
    })
    expect(reports.map((r) => r.state)).toEqual(['idle', 'working'])
    // Chain resumes: pending idle is cancelled, still no idle report.
    chatStore.set({ ...idleChat, isChainInProgress: true })
    expect(scheduledRef.fn).toBeNull()
    expect(reports.map((r) => r.state)).toEqual(['idle', 'working', 'working'])
    // Genuine turn end: idle once the debounce elapses.
    chatStore.set(idleChat)
    scheduledRef.fn?.()
    expect(reports.map((r) => r.state)).toEqual([
      'idle',
      'working',
      'working',
      'idle',
    ])
    stopSecond()
  })

  test('login surface follows login-store error', () => {
    const { client, reports } = recordingClient()
    const loginStore = fakeStore<HerdrLoginSnapshot>({ error: null })
    const stop = startHerdrStateReporting({
      surface: 'login',
      client,
      chatStore: fakeStore(idleChat),
      loginStore,
    })
    loginStore.set({ error: 'invalid' })
    expect(reports.map((r) => [r.state, r.message])).toEqual([
      ['blocked', 'Waiting for login'],
      ['blocked', 'Login failed'],
    ])
    stop()
  })

  test('disabled client: no reports, no subscriptions', () => {
    const { client, reports } = recordingClient(false)
    const chatStore = fakeStore(idleChat)
    const stop = startHerdrStateReporting({
      surface: 'chat',
      client,
      chatStore,
      loginStore: fakeStore<HerdrLoginSnapshot>({ error: null }),
    })
    expect(reports).toEqual([])
    expect(chatStore.listenerCount()).toBe(0)
    stop()
  })
})

describe('buildHerdrResumeArgv', () => {
  test('continue the chat, with project cwd when argv-safe', () => {
    expect(buildHerdrResumeArgv('2026-12-17T10-00-00.000Z')).toEqual([
      'freebuff',
      '--continue',
      '2026-12-17T10-00-00.000Z',
    ])
    expect(buildHerdrResumeArgv('chat-1', '/home/user/project')).toEqual([
      'freebuff',
      '--continue',
      'chat-1',
      '--cwd',
      '/home/user/project',
    ])
  })

  test('unsafe cwd is dropped, resume command survives', () => {
    expect(buildHerdrResumeArgv('chat-1', "/home/o'brien/project")).toEqual([
      'freebuff',
      '--continue',
      'chat-1',
    ])
  })

  test('session options are empty until a chat is known', () => {
    expect(herdrSessionReportOptions(null)).toEqual({})
    expect(herdrSessionReportOptions(undefined)).toEqual({})
    expect(herdrSessionReportOptions('chat-1', '/proj')).toEqual({
      agentSessionId: 'chat-1',
      resumeArgv: ['freebuff', '--continue', 'chat-1', '--cwd', '/proj'],
    })
  })
})

describe('createHerdrSessionTracker', () => {
  test('initial id, then switches notify once per change', () => {
    let notify: (chatId: string) => void = () => {}
    const tracker = createHerdrSessionTracker({
      initialChatId: 'chat-1',
      subscribeChatId: (listener) => {
        notify = listener
        return () => {}
      },
    })
    const seen: string[] = []
    tracker.subscribe((chatId) => seen.push(chatId))
    expect(tracker.getChatId()).toBe('chat-1')
    notify('chat-1')
    notify('chat-2')
    notify('chat-2')
    expect(tracker.getChatId()).toBe('chat-2')
    expect(seen).toEqual(['chat-2'])
  })

  test('bare --continue: unknown until the load names the chat', () => {
    let notify: (chatId: string) => void = () => {}
    const tracker = createHerdrSessionTracker({
      initialChatId: null,
      subscribeChatId: (listener) => {
        notify = listener
        return () => {}
      },
    })
    expect(tracker.getChatId()).toBeNull()
    notify('loaded-chat')
    expect(tracker.getChatId()).toBe('loaded-chat')
  })
})

describe('session reporting in startHerdrStateReporting', () => {
  const fakeSession = (initialChatId: string | null) => {
    let notify: (chatId: string) => void = () => {}
    const tracker = createHerdrSessionTracker({
      initialChatId,
      subscribeChatId: (listener) => {
        notify = listener
        return () => {}
      },
    })
    return { tracker, switchTo: (chatId: string) => notify(chatId) }
  }

  test('state reports carry session id and resume argv from the start', () => {
    const { client, reports, sessionReports } = recordingClient()
    const { tracker } = fakeSession('chat-1')
    const stop = startHerdrStateReporting({
      surface: 'login',
      client,
      chatStore: fakeStore(idleChat),
      loginStore: fakeStore<HerdrLoginSnapshot>({ error: null }),
      session: tracker,
      getCwd: () => '/proj',
    })
    // Login gate included: restart during login returns to the same chat.
    expect(reports).toHaveLength(1)
    expect(reports[0].state).toBe('blocked')
    expect(reports[0].opts?.agentSessionId).toBe('chat-1')
    expect(reports[0].opts?.resumeArgv).toEqual([
      'freebuff',
      '--continue',
      'chat-1',
      '--cwd',
      '/proj',
    ])
    expect(sessionReports).toEqual([])
    stop()
  })

  test('chat switch re-reports session only, then state carries new id', () => {
    const { client, reports, sessionReports } = recordingClient()
    const { tracker, switchTo } = fakeSession('chat-1')
    const chatStore = fakeStore(idleChat)
    const stop = startHerdrStateReporting({
      surface: 'chat',
      client,
      chatStore,
      loginStore: fakeStore<HerdrLoginSnapshot>({ error: null }),
      session: tracker,
      getCwd: () => '/proj',
    })
    switchTo('chat-2')
    expect(sessionReports).toEqual([
      {
        chatId: 'chat-2',
        resumeArgv: ['freebuff', '--continue', 'chat-2', '--cwd', '/proj'],
      },
    ])
    chatStore.set({ ...idleChat, isChainInProgress: true })
    expect(reports.at(-1)?.opts?.agentSessionId).toBe('chat-2')
    stop()
    switchTo('chat-3')
    expect(sessionReports).toHaveLength(1)
  })

  test('no session fields until a bare --continue load names the chat', () => {
    const { client, reports, sessionReports } = recordingClient()
    const { tracker, switchTo } = fakeSession(null)
    const stop = startHerdrStateReporting({
      surface: 'starting',
      client,
      chatStore: fakeStore(idleChat),
      loginStore: fakeStore<HerdrLoginSnapshot>({ error: null }),
      session: tracker,
      getCwd: () => '/proj',
    })
    // Starting derives no state, so nothing is reported yet; the
    // session identity still arrives via report-agent-session below.
    expect(reports).toEqual([])
    switchTo('loaded-chat')
    expect(sessionReports).toEqual([
      {
        chatId: 'loaded-chat',
        resumeArgv: ['freebuff', '--continue', 'loaded-chat', '--cwd', '/proj'],
      },
    ])
    stop()
  })
})

describe('deriveHerdrTurnOutcome', () => {
  test('done by default, error from banner/error message, cancelled from interruption', () => {
    expect(deriveHerdrTurnOutcome(undefined)).toBe('done')
    expect(deriveHerdrTurnOutcome([])).toBe('done')
    expect(deriveHerdrTurnOutcome([{ id: 'a1', variant: 'ai' }])).toBe('done')
    expect(
      deriveHerdrTurnOutcome([
        { id: 'a1', variant: 'ai', userError: 'Network timeout' },
      ]),
    ).toBe('error')
    expect(deriveHerdrTurnOutcome([{ id: 'e1', variant: 'error' }])).toBe(
      'error',
    )
    expect(
      deriveHerdrTurnOutcome([
        {
          id: 'a1',
          variant: 'ai',
          blocks: [
            { type: 'text', content: 'partial\n\n[response interrupted]' },
          ],
        },
      ]),
    ).toBe('cancelled')
    // A cancelled subagent alone does not cancel the main turn.
    expect(
      deriveHerdrTurnOutcome([
        {
          id: 'a1',
          variant: 'ai',
          blocks: [{ type: 'agent', status: 'cancelled' }],
        },
      ]),
    ).toBe('done')
  })
})

describe('turn lifecycle in startHerdrStateReporting', () => {
  const userMsg = (id: string): HerdrTurnMessageSnapshot => ({
    id,
    variant: 'user',
  })
  const aiMsg = (
    id: string,
    extra: Partial<HerdrTurnMessageSnapshot> = {},
  ): HerdrTurnMessageSnapshot => ({ id, variant: 'ai', ...extra })

  test('normal turn: accepted+started at chain start, completed before idle', () => {
    const { client, turnEvents, log } = recordingClient()
    const chatStore = fakeStore<HerdrChatSnapshot>({
      ...idleChat,
      messages: [userMsg('msg-1')],
    })
    const scheduledRef: { fn: (() => void) | null } = { fn: null }
    const stop = startHerdrStateReporting({
      surface: 'chat',
      client,
      chatStore,
      loginStore: fakeStore<HerdrLoginSnapshot>({ error: null }),
      schedule: (fn) => {
        scheduledRef.fn = fn
        return fn
      },
      cancelScheduled: () => {
        scheduledRef.fn = null
      },
    })
    // Initial idle: no turn, no events.
    expect(log).toEqual(['state:idle'])

    chatStore.set({
      ...idleChat,
      isChainInProgress: true,
      messages: [userMsg('msg-1')],
    })
    // Repeated working observations do not re-emit.
    chatStore.set({
      ...idleChat,
      isChainInProgress: true,
      streamingAgents: new Set(['a']),
      messages: [userMsg('msg-1'), aiMsg('ai-1')],
    })
    expect(log).toEqual([
      'state:idle',
      'event:prompt_accepted',
      'event:turn_started',
      'state:working',
      'state:working',
    ])
    expect(turnEvents.map((e) => e.turnId)).toEqual(['msg-1', 'msg-1'])

    // Turn ends: completion waits out the idle debounce (a flicker
    // must not complete the turn), then precedes the idle report.
    chatStore.set({
      ...idleChat,
      messages: [userMsg('msg-1'), aiMsg('ai-1')],
    })
    expect(turnEvents).toHaveLength(2)
    scheduledRef.fn?.()
    expect(log.slice(-2)).toEqual(['event:turn_completed', 'state:idle'])
    expect(turnEvents.at(-1)).toEqual({
      event: 'turn_completed',
      turnId: 'msg-1',
      opts: { outcome: 'done' },
    })
    stop()
  })

  test('blocked sub-state: turn_blocked once, turn_resumed on answer', () => {
    const { client, turnEvents, log } = recordingClient()
    const chatStore = fakeStore<HerdrChatSnapshot>({
      ...idleChat,
      messages: [userMsg('msg-1')],
    })
    const stop = startHerdrStateReporting({
      surface: 'chat',
      client,
      chatStore,
      loginStore: fakeStore<HerdrLoginSnapshot>({ error: null }),
      idleDelayMs: 0,
    })
    chatStore.set({
      ...idleChat,
      isChainInProgress: true,
      messages: [userMsg('msg-1')],
    })
    chatStore.set({
      ...idleChat,
      isChainInProgress: true,
      askUserState: { questions: [] },
      messages: [userMsg('msg-1')],
    })
    // Still blocked on the next store change: no duplicate event.
    chatStore.set({
      ...idleChat,
      isChainInProgress: true,
      askUserState: { questions: [] },
      streamingAgents: new Set(['a']),
      messages: [userMsg('msg-1')],
    })
    chatStore.set({
      ...idleChat,
      isChainInProgress: true,
      messages: [userMsg('msg-1'), aiMsg('ai-1')],
    })
    chatStore.set({
      ...idleChat,
      messages: [userMsg('msg-1'), aiMsg('ai-1')],
    })
    expect(log).toEqual([
      'state:idle',
      'event:prompt_accepted',
      'event:turn_started',
      'state:working',
      'event:turn_blocked',
      'state:blocked',
      'state:blocked',
      'event:turn_resumed',
      'state:working',
      'event:turn_completed',
      'state:idle',
    ])
    expect(turnEvents[2].opts).toEqual({
      kind: 'question',
      message: 'Waiting for your answer',
    })
    expect(turnEvents.at(-1)?.opts).toEqual({ outcome: 'done' })
    stop()
  })

  test('error and cancelled outcomes', () => {
    const { client, turnEvents } = recordingClient()
    const chatStore = fakeStore<HerdrChatSnapshot>({
      ...idleChat,
      messages: [userMsg('m1')],
    })
    const stop = startHerdrStateReporting({
      surface: 'chat',
      client,
      chatStore,
      loginStore: fakeStore<HerdrLoginSnapshot>({ error: null }),
      idleDelayMs: 0,
    })
    // Turn 1 fails: userError on the ai message.
    chatStore.set({
      ...idleChat,
      isChainInProgress: true,
      messages: [userMsg('m1')],
    })
    chatStore.set({
      ...idleChat,
      messages: [userMsg('m1'), aiMsg('a1', { userError: 'boom' })],
    })
    // Turn 2 is interrupted by the user.
    chatStore.set({
      ...idleChat,
      isChainInProgress: true,
      messages: [
        userMsg('m1'),
        aiMsg('a1', { userError: 'boom' }),
        userMsg('m2'),
      ],
    })
    chatStore.set({
      ...idleChat,
      messages: [
        userMsg('m1'),
        aiMsg('a1', { userError: 'boom' }),
        userMsg('m2'),
        aiMsg('a2', {
          blocks: [
            { type: 'text', content: 'partial\n\n[response interrupted]' },
          ],
        }),
      ],
    })
    expect(
      turnEvents
        .filter((e) => e.event === 'turn_completed')
        .map((e) => [e.turnId, e.opts?.outcome]),
    ).toEqual([
      ['m1', 'error'],
      ['m2', 'cancelled'],
    ])
    stop()
  })

  test('stale error marker from the previous turn is not re-reported', () => {
    const { client, turnEvents } = recordingClient()
    // Previous turn errored; its ai message is still last at the next
    // chain start, and that turn ends without a new message.
    const messages = [userMsg('m1'), aiMsg('a1', { userError: 'boom' })]
    const chatStore = fakeStore<HerdrChatSnapshot>({ ...idleChat, messages })
    let nextId = 0
    const stop = startHerdrStateReporting({
      surface: 'chat',
      client,
      chatStore,
      loginStore: fakeStore<HerdrLoginSnapshot>({ error: null }),
      idleDelayMs: 0,
      generateTurnId: () => `gen-${++nextId}`,
    })
    chatStore.set({ ...idleChat, isChainInProgress: true, messages })
    chatStore.set({ ...idleChat, messages })
    expect(turnEvents.at(-1)?.opts).toEqual({ outcome: 'done' })
    stop()
  })

  test('generated turn_id when no fresh user message id is available', () => {
    const { client, turnEvents } = recordingClient()
    const chatStore = fakeStore<HerdrChatSnapshot>({
      ...idleChat,
      messages: [],
    })
    let nextId = 0
    const stop = startHerdrStateReporting({
      surface: 'chat',
      client,
      chatStore,
      loginStore: fakeStore<HerdrLoginSnapshot>({ error: null }),
      idleDelayMs: 0,
      generateTurnId: () => `gen-${++nextId}`,
    })
    chatStore.set({ ...idleChat, isChainInProgress: true, messages: [] })
    chatStore.set({ ...idleChat, messages: [] })
    // Second turn with the same (stale) latest user message: the id
    // that named the first turn is never reused.
    chatStore.set({
      ...idleChat,
      isChainInProgress: true,
      messages: [userMsg('gen-1')],
    })
    chatStore.set({ ...idleChat, messages: [userMsg('gen-1')] })
    expect(
      turnEvents.filter((e) => e.event === 'turn_started').map((e) => e.turnId),
    ).toEqual(['gen-1', 'gen-2'])
    stop()
  })

  test('surface restart mid-turn: no duplicate started, blocked kind kept', () => {
    const { client, turnEvents, log } = recordingClient()
    const chatStore = fakeStore<HerdrChatSnapshot>({
      ...idleChat,
      isChainInProgress: true,
      askUserState: { questions: [] },
      messages: [userMsg('m1')],
    })
    const loginStore = fakeStore<HerdrLoginSnapshot>({ error: null })
    const gate = createHerdrReportGate()
    const scheduledRef: { fn: (() => void) | null } = { fn: null }
    const schedule = (fn: () => void) => {
      scheduledRef.fn = fn
      return fn
    }
    const cancelScheduled = () => {
      scheduledRef.fn = null
    }
    const deps = {
      client,
      chatStore,
      loginStore,
      gate,
      schedule,
      cancelScheduled,
    }
    // Reporting starts mid-turn at the ask-user dialog (e.g. surface
    // flap): the turn opens and is immediately blocked.
    const stopFirst = startHerdrStateReporting({ surface: 'chat', ...deps })
    expect(turnEvents.map((e) => e.event)).toEqual([
      'prompt_accepted',
      'turn_started',
      'turn_blocked',
    ])
    stopFirst()
    // Restart on the same gate while still blocked: state re-reports,
    // turn events do not repeat.
    const stopSecond = startHerdrStateReporting({ surface: 'chat', ...deps })
    expect(turnEvents).toHaveLength(3)
    // Answer, then a brief idle flicker across another restart must
    // not complete the turn.
    chatStore.set({
      ...idleChat,
      isChainInProgress: true,
      messages: [userMsg('m1'), aiMsg('a1')],
    })
    expect(turnEvents.at(-1)?.event).toBe('turn_resumed')
    chatStore.set({ ...idleChat, messages: [userMsg('m1'), aiMsg('a1')] })
    stopSecond()
    const stopThird = startHerdrStateReporting({ surface: 'chat', ...deps })
    expect(turnEvents.filter((e) => e.event === 'turn_completed')).toHaveLength(
      0,
    )
    expect(log).not.toContain('state:idle')
    // Genuine end: idle persists through the debounce.
    scheduledRef.fn?.()
    expect(turnEvents.at(-1)).toEqual({
      event: 'turn_completed',
      turnId: 'm1',
      opts: { outcome: 'done' },
    })
    expect(log.at(-1)).toBe('state:idle')
    stopThird()
  })

  test('login/project-picker blocked with no open turn emits no turn events', () => {
    const { client, turnEvents, reports } = recordingClient()
    const chatStore = fakeStore(idleChat)
    const loginStore = fakeStore<HerdrLoginSnapshot>({ error: null })
    const stopLogin = startHerdrStateReporting({
      surface: 'login',
      client,
      chatStore,
      loginStore,
      idleDelayMs: 0,
    })
    loginStore.set({ error: 'invalid' })
    stopLogin()
    const stopPicker = startHerdrStateReporting({
      surface: 'project-picker',
      client,
      chatStore,
      loginStore,
      idleDelayMs: 0,
    })
    stopPicker()
    const stopChat = startHerdrStateReporting({
      surface: 'chat',
      client,
      chatStore,
      loginStore,
      idleDelayMs: 0,
    })
    stopChat()
    expect(turnEvents).toEqual([])
    expect(reports.map((r) => r.state)).toEqual([
      'blocked',
      'blocked',
      'blocked',
      'idle',
    ])
  })

  test('auth block mid-turn (surface leaves chat) blocks and resumes the turn', () => {
    const { client, turnEvents } = recordingClient()
    const chatStore = fakeStore<HerdrChatSnapshot>({
      ...idleChat,
      isChainInProgress: true,
      messages: [userMsg('m1')],
    })
    const loginStore = fakeStore<HerdrLoginSnapshot>({ error: null })
    const gate = createHerdrReportGate()
    const deps = {
      client,
      chatStore,
      loginStore,
      gate,
      idleDelayMs: 0,
    }
    const stopChat = startHerdrStateReporting({ surface: 'chat', ...deps })
    stopChat()
    const stopLogin = startHerdrStateReporting({ surface: 'login', ...deps })
    stopLogin()
    const stopChat2 = startHerdrStateReporting({ surface: 'chat', ...deps })
    chatStore.set({ ...idleChat, messages: [userMsg('m1'), aiMsg('a1')] })
    stopChat2()
    expect(
      turnEvents.map((e) => [e.event, e.opts?.kind ?? e.opts?.outcome]),
    ).toEqual([
      ['prompt_accepted', undefined],
      ['turn_started', undefined],
      ['turn_blocked', 'auth'],
      ['turn_resumed', undefined],
      ['turn_completed', 'done'],
    ])
  })
})

describe('queue/admission derivation', () => {
  test('queued prompt is working, never idle (submit->chain gap)', () => {
    expect(deriveHerdrState({ surface: 'chat', queuedCount: 1 })).toEqual({
      state: 'working',
      message: 'Queued',
    })
    expect(
      deriveHerdrState({ surface: 'chat', queueProcessing: true }),
    ).toEqual({ state: 'working', message: 'Starting turn' })
    expect(
      deriveHerdrState({ surface: 'chat', streamStatus: 'waiting' })?.state,
    ).toBe('working')
  })

  test('admission pending is working; confirm/failed/paused blocked', () => {
    for (const admissionPhase of ['requested', 'starting'] as const) {
      expect(
        deriveHerdrState({ surface: 'chat', queuedCount: 1, admissionPhase }),
      ).toEqual({ state: 'working', message: 'Waiting for session' })
    }
    expect(
      deriveHerdrState({
        surface: 'chat',
        queuedCount: 1,
        admissionPhase: 'failed',
      }),
    ).toEqual({
      state: 'blocked',
      message: 'Session admission failed',
      kind: 'auth',
    })
    expect(
      deriveHerdrState({
        surface: 'chat',
        queuedCount: 1,
        admissionPhase: 'confirm',
      })?.state,
    ).toBe('blocked')
    expect(
      deriveHerdrState({ surface: 'chat', queuedCount: 2, queuePaused: true }),
    ).toEqual({ state: 'blocked', message: 'Queue paused', kind: 'question' })
  })

  test('paused queue behind a running turn stays working', () => {
    expect(
      deriveHerdrState({
        surface: 'chat',
        chainInProgress: true,
        queuedCount: 1,
        queuePaused: true,
        admissionPhase: 'failed',
      })?.state,
    ).toBe('working')
  })
})

describe('queue turn lifecycle', () => {
  const queueSnap = (
    queuedIds: string[],
    extra: Partial<HerdrQueueSnapshot> = {},
  ): HerdrQueueSnapshot => ({
    queuedIds,
    queuePaused: false,
    processing: false,
    streamStatus: 'idle',
    ...extra,
  })

  const setup = () => {
    const { client, reports, turnEvents, log } = recordingClient()
    const chatStore = fakeStore<HerdrChatSnapshot>({
      ...idleChat,
      messages: [{ id: 'msg-0', variant: 'user' }],
    })
    const queueStore = fakeStore<HerdrQueueSnapshot>(queueSnap([]))
    const admissionStore = fakeStore<HerdrAdmissionSnapshot>({
      admission: null,
    })
    const stop = startHerdrStateReporting({
      surface: 'chat',
      client,
      chatStore,
      loginStore: fakeStore<HerdrLoginSnapshot>({ error: null }),
      queueStore,
      admissionStore,
      idleDelayMs: 0,
    })
    return {
      reports,
      turnEvents,
      log,
      chatStore,
      queueStore,
      admissionStore,
      stop,
    }
  }

  test('accepted at enqueue, started at chain, completed before idle', () => {
    const { reports, turnEvents, log, chatStore, queueStore, stop } = setup()
    queueStore.set(queueSnap(['q1']))
    // Enqueue alone: accepted + working, no chain flag yet.
    expect(log).toEqual([
      'state:idle',
      'event:prompt_accepted',
      'state:working',
    ])
    expect(reports.at(-1)?.message).toBe('Queued')

    // Dequeue + dispatch, then chain claims it.
    queueStore.set(queueSnap([], { processing: true }))
    chatStore.set({
      ...idleChat,
      isChainInProgress: true,
      messages: [
        { id: 'msg-0', variant: 'user' },
        { id: 'msg-1', variant: 'user' },
      ],
    })
    expect(turnEvents.map((e) => [e.event, e.turnId])).toEqual([
      ['prompt_accepted', 'q1'],
      ['turn_started', 'q1'],
    ])

    queueStore.set(queueSnap([]))
    chatStore.set({
      ...idleChat,
      messages: [
        { id: 'msg-1', variant: 'user' },
        { id: 'ai-1', variant: 'ai' },
      ],
    })
    expect(log.slice(-2)).toEqual(['event:turn_completed', 'state:idle'])
    expect(turnEvents.at(-1)?.opts).toEqual({ outcome: 'done' })
    stop()
  })

  test('immediate drain: no duplicate accepted/started', () => {
    const { turnEvents, chatStore, queueStore, stop } = setup()
    queueStore.set(queueSnap(['q1']))
    queueStore.set(queueSnap([], { processing: true, streamStatus: 'waiting' }))
    chatStore.set({ ...idleChat, isChainInProgress: true, messages: [] })
    chatStore.set({ ...idleChat, isChainInProgress: true, messages: [] })
    queueStore.set(
      queueSnap([], { processing: true, streamStatus: 'streaming' }),
    )
    expect(turnEvents.map((e) => e.event)).toEqual([
      'prompt_accepted',
      'turn_started',
    ])
    stop()
  })

  test('multi-queue: distinct turns in order, exact boundary', () => {
    const { turnEvents, chatStore, queueStore, stop } = setup()
    queueStore.set(queueSnap(['q1']))
    queueStore.set(queueSnap(['q1', 'q2']))
    queueStore.set(queueSnap(['q2'], { processing: true }))
    chatStore.set({ ...idleChat, isChainInProgress: true, messages: [] })
    // q1 chain ends and its dispatch releases while q2 still queued:
    // q1 completes exactly, without waiting for idle/debounce.
    chatStore.set({ ...idleChat, messages: [{ id: 'ai-1', variant: 'ai' }] })
    queueStore.set(queueSnap(['q2']))
    queueStore.set(queueSnap([], { processing: true }))
    chatStore.set({ ...idleChat, isChainInProgress: true, messages: [] })
    queueStore.set(queueSnap([]))
    chatStore.set({ ...idleChat, messages: [{ id: 'ai-2', variant: 'ai' }] })
    expect(turnEvents.map((e) => [e.event, e.turnId])).toEqual([
      ['prompt_accepted', 'q1'],
      ['prompt_accepted', 'q2'],
      ['turn_started', 'q1'],
      ['turn_completed', 'q1'],
      ['turn_started', 'q2'],
      ['turn_completed', 'q2'],
    ])
    stop()
  })

  test('cancelled queued prompt completes cancelled, no leak', () => {
    const { reports, turnEvents, queueStore, stop } = setup()
    queueStore.set(queueSnap(['q1', 'q2']))
    queueStore.set(queueSnap(['q2']))
    expect(turnEvents.map((e) => [e.event, e.turnId, e.opts?.outcome])).toEqual(
      [
        ['prompt_accepted', 'q1', undefined],
        ['prompt_accepted', 'q2', undefined],
        ['turn_completed', 'q1', 'cancelled'],
      ],
    )
    queueStore.set(queueSnap([]))
    expect(turnEvents.at(-1)).toEqual({
      event: 'turn_completed',
      turnId: 'q2',
      opts: { outcome: 'cancelled' },
    })
    expect(reports.at(-1)?.state).toBe('idle')
    stop()
  })

  test('paused queue blocks pending turn; resume unblocks pre-start', () => {
    const { reports, turnEvents, chatStore, queueStore, stop } = setup()
    queueStore.set(queueSnap(['q1'], { queuePaused: true }))
    expect(reports.at(-1)).toEqual(
      expect.objectContaining({ state: 'blocked', message: 'Queue paused' }),
    )
    expect(turnEvents.map((e) => e.event)).toEqual([
      'prompt_accepted',
      'turn_blocked',
    ])
    queueStore.set(queueSnap(['q1']))
    // No turn_resumed before turn_started; start announces it.
    expect(turnEvents.map((e) => e.event)).toEqual([
      'prompt_accepted',
      'turn_blocked',
    ])
    queueStore.set(queueSnap([], { processing: true }))
    chatStore.set({ ...idleChat, isChainInProgress: true, messages: [] })
    expect(turnEvents.map((e) => e.event)).toEqual([
      'prompt_accepted',
      'turn_blocked',
      'turn_started',
    ])
    stop()
  })

  test('admission pending keeps working; failed blocks pending turn', () => {
    const { reports, turnEvents, queueStore, admissionStore, stop } = setup()
    admissionStore.set({ admission: { phase: 'starting' } })
    queueStore.set(queueSnap(['q1']))
    expect(reports.at(-1)).toEqual(
      expect.objectContaining({
        state: 'working',
        message: 'Waiting for session',
      }),
    )
    admissionStore.set({ admission: { phase: 'failed' } })
    expect(reports.at(-1)?.state).toBe('blocked')
    expect(turnEvents.at(-1)).toEqual({
      event: 'turn_blocked',
      turnId: 'q1',
      opts: { kind: 'auth', message: 'Session admission failed' },
    })
    stop()
  })

  test('chain flap while prompt queued: one prompt, one turn (herdr.9 ephemeral turn)', () => {
    const { turnEvents, chatStore, queueStore, stop } = setup()
    queueStore.set(queueSnap(['q1']))
    // Pre-claim chain flap (validation/title/admission chain claims
    // and releases while q1 is still queued), twice. Neither flap may
    // synthesize its own accepted/started/completed turn: that
    // ephemeral turn settled herdr prompt --wait before the answer.
    for (let i = 0; i < 2; i++) {
      chatStore.set({ ...idleChat, isChainInProgress: true, messages: [] })
      chatStore.set({ ...idleChat, messages: [] })
    }
    expect(turnEvents.map((e) => [e.event, e.turnId])).toEqual([
      ['prompt_accepted', 'q1'],
    ])
    // Real dispatch: dequeue, chain claims, answer, dispatch releases.
    queueStore.set(queueSnap([], { processing: true }))
    chatStore.set({ ...idleChat, isChainInProgress: true, messages: [] })
    chatStore.set({
      ...idleChat,
      messages: [{ id: 'ai-1', variant: 'ai' }],
    })
    queueStore.set(queueSnap([]))
    expect(turnEvents.map((e) => [e.event, e.turnId])).toEqual([
      ['prompt_accepted', 'q1'],
      ['turn_started', 'q1'],
      ['turn_completed', 'q1'],
    ])
    stop()
  })

  test('chain flap mid-dispatch does not complete the open turn', () => {
    const { turnEvents, chatStore, queueStore, stop } = setup()
    queueStore.set(queueSnap(['q1', 'q2']))
    queueStore.set(queueSnap(['q2'], { processing: true }))
    chatStore.set({ ...idleChat, isChainInProgress: true, messages: [] })
    // Chain releases but q1's dispatch is still processing (flap
    // inside sendMessage) and q2 waits behind: no exact completion.
    chatStore.set({ ...idleChat, messages: [] })
    expect(turnEvents.map((e) => [e.event, e.turnId])).toEqual([
      ['prompt_accepted', 'q1'],
      ['prompt_accepted', 'q2'],
      ['turn_started', 'q1'],
    ])
    // Chain reclaims, answers, dispatch releases: q1 completes once.
    chatStore.set({ ...idleChat, isChainInProgress: true, messages: [] })
    chatStore.set({
      ...idleChat,
      messages: [{ id: 'ai-1', variant: 'ai' }],
    })
    queueStore.set(queueSnap(['q2']))
    expect(turnEvents.at(-1)).toEqual({
      event: 'turn_completed',
      turnId: 'q1',
      opts: { outcome: 'done' },
    })
    stop()
  })

  test('admission requeue: synthesized turn completes only after the real turn (herdr.10 fresh session)', () => {
    const { turnEvents, chatStore, queueStore, stop } = setup()
    // Fresh session, direct send: sendMessage claims the chain before
    // any queue enqueue, so a synthesized turn opens. Admission then
    // requeues the same prompt under a new id (real prompt_accepted)
    // and releases the chain. The synthesized completion must not
    // settle herdr prompt --wait at that point: it is deferred until
    // the real turn completes.
    chatStore.set({
      ...idleChat,
      isChainInProgress: true,
      messages: [{ id: 'msg-0', variant: 'user' }],
    })
    queueStore.set(queueSnap(['q1']))
    chatStore.set({ ...idleChat, messages: [] })
    expect(turnEvents.map((e) => [e.event, e.turnId])).toEqual([
      ['prompt_accepted', 'msg-0'],
      ['turn_started', 'msg-0'],
      ['prompt_accepted', 'q1'],
    ])
    // Admission done: dequeue, chain claims the real turn, answers.
    queueStore.set(queueSnap([], { processing: true }))
    chatStore.set({ ...idleChat, isChainInProgress: true, messages: [] })
    chatStore.set({
      ...idleChat,
      messages: [{ id: 'ai-1', variant: 'ai' }],
    })
    queueStore.set(queueSnap([]))
    expect(turnEvents.map((e) => [e.event, e.turnId])).toEqual([
      ['prompt_accepted', 'msg-0'],
      ['turn_started', 'msg-0'],
      ['prompt_accepted', 'q1'],
      ['turn_started', 'q1'],
      ['turn_completed', 'q1'],
      ['turn_completed', 'msg-0'],
    ])
    stop()
  })

  test('sponsored/wake chain while user prompt queued emits no synthesized turn', () => {
    const { turnEvents, chatStore, queueStore, stop } = setup()
    queueStore.set(queueSnap(['q1']))
    // A chain with no dequeued user prompt (sponsored/wake, or the
    // queued prompt's own pre-claim flap — indistinguishable here)
    // must not synthesize a turn ahead of the accepted q1: herdr's
    // prompt --wait binds to the first turn and would settle on it.
    chatStore.set({
      ...idleChat,
      isChainInProgress: true,
      messages: [{ id: 'msg-0', variant: 'user' }],
    })
    chatStore.set({ ...idleChat, messages: [{ id: 'ai-s', variant: 'ai' }] })
    expect(turnEvents.map((e) => [e.event, e.turnId])).toEqual([
      ['prompt_accepted', 'q1'],
    ])
    queueStore.set(queueSnap([], { processing: true }))
    chatStore.set({ ...idleChat, isChainInProgress: true, messages: [] })
    expect(turnEvents.at(-1)).toEqual({
      event: 'turn_started',
      turnId: 'q1',
      opts: undefined,
    })
    stop()
  })
})

describe('startup state reporting', () => {
  test('nothing until chat surface idle; no working before first prompt', () => {
    const { client, log, reports } = recordingClient()
    const chatStore = fakeStore(idleChat)
    const loginStore = fakeStore<HerdrLoginSnapshot>({ error: null })
    const gate = createHerdrReportGate()
    const onStates: string[] = []
    const deps = {
      client,
      chatStore,
      loginStore,
      gate,
      idleDelayMs: 0,
      onState: (derived: { state: string }) => onStates.push(derived.state),
    }

    const stopStarting = startHerdrStateReporting({
      surface: 'starting',
      ...deps,
    })
    chatStore.set(idleChat)
    expect(log).toEqual([])
    expect(reports).toEqual([])
    expect(onStates).toEqual([])
    stopStarting()

    const stop = startHerdrStateReporting({ surface: 'chat', ...deps })
    expect(log).toEqual(['state:idle'])
    expect(onStates).toEqual(['idle'])
    chatStore.set({ ...idleChat, isChainInProgress: true })
    expect(log.slice(-1)).toEqual(['state:working'])
    stop()
  })

  test('fresh login: silence during starting+admission, then blocked only', () => {
    const { client, log, reports } = recordingClient()
    const chatStore = fakeStore(idleChat)
    const loginStore = fakeStore<HerdrLoginSnapshot>({ error: null })
    const queueStore = fakeStore<HerdrQueueSnapshot>({
      queuedIds: ['q1'],
      queuePaused: false,
      processing: true,
      streamStatus: 'waiting',
    })
    const admissionStore = fakeStore<HerdrAdmissionSnapshot>({
      admission: { phase: 'starting' },
    })
    const gate = createHerdrReportGate()
    const deps = {
      client,
      chatStore,
      loginStore,
      queueStore,
      admissionStore,
      gate,
      idleDelayMs: 0,
    }
    const stopStarting = startHerdrStateReporting({
      surface: 'starting',
      ...deps,
    })
    admissionStore.set({ admission: { phase: 'requested' } })
    expect(log).toEqual([])
    expect(reports).toEqual([])
    stopStarting()

    // Auth resolves to the login gate; no prompt is queued there.
    queueStore.set({
      queuedIds: [],
      queuePaused: false,
      processing: false,
      streamStatus: 'idle',
    })
    admissionStore.set({ admission: null })
    const stopLogin = startHerdrStateReporting({ surface: 'login', ...deps })
    expect(log).toEqual(['state:blocked'])
    stopLogin()
  })
})
