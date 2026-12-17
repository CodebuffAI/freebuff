/**
 * Deriving the herdr state (idle / working / blocked) from what the TUI
 * already knows. Pure and unit-testable; the wiring lives in
 * hooks/use-herdr-state-reporting.ts, transport in utils/herdr.ts.
 *
 * Priority: blocked > working > idle. Idle means "ready for input" — it
 * must never fire while a turn is still thinking, streaming, retrying or
 * waiting on capacity, so every in-flight signal counts as working.
 */

import type { HerdrClient, HerdrState } from './herdr'

/** Which top-level surface the app is showing. */
export type HerdrSurface = 'starting' | 'project-picker' | 'login' | 'chat'

export type HerdrStateInput = {
  surface: HerdrSurface
  /** Login modal error text, when the login surface shows one. */
  loginError?: string | null
  /** Ask-user dialog open (chat store askUserState non-null). */
  askUser?: boolean
  chainInProgress?: boolean
  streamingCount?: number
  activeSubagentCount?: number
  retrying?: boolean
  capacityWait?: boolean
  pendingBashCount?: number
}

export type DerivedHerdrState = {
  state: HerdrState
  message?: string
}

export const deriveHerdrState = (input: HerdrStateInput): DerivedHerdrState => {
  // Blocked: the agent cannot proceed without the user.
  if (input.askUser) {
    return { state: 'blocked', message: 'Waiting for your answer' }
  }
  if (input.surface === 'project-picker') {
    return { state: 'blocked', message: 'Waiting for project selection' }
  }
  if (input.surface === 'login') {
    return input.loginError
      ? { state: 'blocked', message: 'Login failed' }
      : { state: 'blocked', message: 'Waiting for login' }
  }
  if (input.surface === 'starting') {
    // Auth/startup still resolving: not ready for input yet, so not idle.
    return { state: 'working', message: 'Starting' }
  }

  // Working: a turn is in flight in any form. Thinking and streaming are
  // covered by streamingCount/chainInProgress; retry and capacity waits
  // keep the turn alive between streams, so they must not read as idle.
  if (input.capacityWait) {
    return { state: 'working', message: 'Waiting for capacity' }
  }
  if (input.retrying) {
    return { state: 'working', message: 'Retrying' }
  }
  if (
    input.chainInProgress ||
    (input.streamingCount ?? 0) > 0 ||
    (input.activeSubagentCount ?? 0) > 0 ||
    (input.pendingBashCount ?? 0) > 0
  ) {
    return { state: 'working' }
  }

  // Chat surface, nothing in flight: ready for input. This includes the
  // fresh-login "Enter a coding task" prompt.
  return { state: 'idle' }
}

/** The chat-store fields the derivation reads. */
export type HerdrChatSnapshot = {
  askUserState: unknown
  isChainInProgress: boolean
  streamingAgents: { size: number }
  activeSubagents: { size: number }
  isRetrying: boolean
  isCapacityWait: boolean
  pendingBashMessages: { length: number }
}

export type HerdrLoginSnapshot = {
  error: string | null
}

type StoreLike<T> = {
  getState: () => T
  subscribe: (listener: () => void) => () => void
}

/**
 * Wire a surface + the chat/login stores to a herdr client: report the
 * derived state immediately, then on every store change. The client
 * dedupes identical reports and coalesces bursts, so subscribing to every
 * change is cheap. Returns a stop function. No-op when the client is
 * disabled (outside herdr).
 */
export const startHerdrStateReporting = (deps: {
  surface: HerdrSurface
  client: HerdrClient
  chatStore: StoreLike<HerdrChatSnapshot>
  loginStore: StoreLike<HerdrLoginSnapshot>
}): (() => void) => {
  const { surface, client, chatStore, loginStore } = deps
  if (!client.enabled) return () => {}

  const report = () => {
    const chat = chatStore.getState()
    const { state, message } = deriveHerdrState({
      surface,
      loginError: loginStore.getState().error,
      askUser: chat.askUserState !== null,
      chainInProgress: chat.isChainInProgress,
      streamingCount: chat.streamingAgents.size,
      activeSubagentCount: chat.activeSubagents.size,
      retrying: chat.isRetrying,
      capacityWait: chat.isCapacityWait,
      pendingBashCount: chat.pendingBashMessages.length,
    })
    client.reportState(state, { message })
  }

  report()
  const unsubscribeChat = chatStore.subscribe(report)
  const unsubscribeLogin = loginStore.subscribe(report)
  return () => {
    unsubscribeChat()
    unsubscribeLogin()
  }
}
