import { describe, expect, test } from 'bun:test'

import { deriveHerdrState, startHerdrStateReporting } from '../herdr-state'

import type { HerdrClient, HerdrState } from '../herdr'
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
    })
  })

  test('login error is blocked with login-failed message', () => {
    expect(deriveHerdrState({ surface: 'login', loginError: 'boom' })).toEqual({
      state: 'blocked',
      message: 'Login failed',
    })
  })

  test('project picker is blocked', () => {
    expect(deriveHerdrState({ surface: 'project-picker' })).toEqual({
      state: 'blocked',
      message: 'Waiting for project selection',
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
    ).toEqual({ state: 'blocked', message: 'Waiting for your answer' })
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
  const reports: Array<{ state: HerdrState; message?: string }> = []
  const client: HerdrClient = {
    enabled,
    reportState: (state, opts) =>
      reports.push({ state, message: opts?.message }),
    reportSession: () => {},
    release: async () => {},
  }
  return { client, reports }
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
    })
    expect(reports).toEqual([{ state: 'idle', message: undefined }])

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
    expect(reports).toEqual([
      { state: 'blocked', message: 'Waiting for login' },
      { state: 'blocked', message: 'Login failed' },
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
