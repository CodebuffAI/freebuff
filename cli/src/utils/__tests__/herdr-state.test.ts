import { describe, expect, test } from 'bun:test'

import {
  buildHerdrResumeArgv,
  createHerdrReportGate,
  createHerdrSessionTracker,
  deriveHerdrState,
  herdrSessionReportOptions,
  startHerdrStateReporting,
} from '../herdr-state'

import type { HerdrClient, HerdrReportOptions, HerdrState } from '../herdr'
import type { HerdrChatSnapshot, HerdrLoginSnapshot } from '../herdr-state'

describe('deriveHerdrState', () => {
  test('chat surface with nothing in flight is idle (fresh-login prompt)', () => {
    expect(deriveHerdrState({ surface: 'chat' })).toEqual({ state: 'idle' })
  })

  test('starting is working, never early idle', () => {
    expect(deriveHerdrState({ surface: 'starting' })).toEqual({
      state: 'working',
      message: 'Starting',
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
    ).toEqual({ state: 'blocked', message: 'Waiting for your answer', kind: 'question' })
  })

  test('every in-flight signal counts as working (no early idle)', () => {
    const workingInputs = [
      { chainInProgress: true },
      { streamingCount: 1 },
      { activeSubagentCount: 2 },
      { pendingBashCount: 1 },
    ]
    for (const extra of workingInputs) {
      expect(deriveHerdrState({ surface: 'chat', ...extra }).state).toBe(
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
      }).state,
    ).toBe('blocked')
    expect(deriveHerdrState({ surface: 'chat', streamingCount: 0 }).state).toBe(
      'idle',
    )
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
  const client: HerdrClient = {
    enabled,
    reportState: (state, opts) =>
      reports.push({ state, message: opts?.message, opts }),
    reportSession: (chatId, resumeArgv) =>
      sessionReports.push({ chatId, resumeArgv }),
    release: async () => {},
    releaseNow: async () => {},
  }
  return { client, reports, sessionReports }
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
    let scheduled: (() => void) | null = null
    const stop = startHerdrStateReporting({
      surface: 'chat',
      client,
      chatStore,
      loginStore: fakeStore<HerdrLoginSnapshot>({ error: null }),
      schedule: (fn) => {
        scheduled = fn
        return fn
      },
      cancelScheduled: () => {
        scheduled = null
      },
    })
    // Initial idle is immediate; working is immediate.
    expect(reports.map((r) => r.state)).toEqual(['idle'])
    chatStore.set({ ...idleChat, isChainInProgress: true })
    // Brief idle gap at turn start: held, then working resumes.
    chatStore.set(idleChat)
    expect(reports.map((r) => r.state)).toEqual(['idle', 'working'])
    chatStore.set({ ...idleChat, isChainInProgress: true })
    expect(scheduled).toBeNull()
    // Genuine idle: reported once the delay elapses.
    chatStore.set(idleChat)
    // (duplicate working: the real client dedupes identical reports)
    expect(reports.map((r) => r.state)).toEqual(['idle', 'working', 'working'])
    scheduled?.()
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
    let scheduled: (() => void) | null = null
    const schedule = (fn: () => void) => {
      scheduled = fn
      return fn
    }
    const cancelScheduled = () => {
      scheduled = null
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
    expect(scheduled).toBeNull()
    expect(reports.map((r) => r.state)).toEqual(['idle', 'working', 'working'])
    // Genuine turn end: idle once the debounce elapses.
    chatStore.set(idleChat)
    scheduled?.()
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
    expect(reports[0].opts?.agentSessionId).toBeUndefined()
    expect(reports[0].opts?.resumeArgv).toBeUndefined()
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
