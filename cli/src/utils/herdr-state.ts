/**
 * Deriving the herdr state (idle / working / blocked) from what the TUI
 * already knows. Pure and unit-testable; the wiring lives in
 * hooks/use-herdr-state-reporting.ts, transport in utils/herdr.ts.
 *
 * Priority: blocked > working > idle. Idle means "ready for input" — it
 * must never fire while a turn is still thinking, streaming, retrying or
 * waiting on capacity, so every in-flight signal counts as working.
 *
 * On top of the derived state, the reporting wiring drives the typed
 * turn lifecycle (see herdr.ts): prompt_accepted + turn_started when a
 * turn's chain starts, turn_blocked / turn_resumed as the blocked
 * sub-state of the open turn comes and goes, and turn_completed when
 * the turn ends — emitted before the idle state report that follows
 * it, so idle is only ever reported after turn_completed (or as the
 * initial / non-turn ready state: fresh chat, login or project-picker
 * resolved). Blocked surfaces with no open turn (login gate, project
 * picker, trust prompt) are state-only and emit no turn events.
 */

import { isValidResumeArgv } from './herdr'

import type {
  HerdrClient,
  HerdrReportOptions,
  HerdrState,
  HerdrTurnOutcome,
} from './herdr'
import type { BlockedKind } from './program-status'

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
  /** OSC 7501 blocked kind, when blocked. */
  kind?: BlockedKind
}

export const deriveHerdrState = (input: HerdrStateInput): DerivedHerdrState => {
  // Blocked: the agent cannot proceed without the user.
  if (input.askUser) {
    return {
      state: 'blocked',
      message: 'Waiting for your answer',
      kind: 'question',
    }
  }
  if (input.surface === 'project-picker') {
    return {
      state: 'blocked',
      message: 'Waiting for project selection',
      kind: 'question',
    }
  }
  if (input.surface === 'login') {
    return input.loginError
      ? { state: 'blocked', message: 'Login failed', kind: 'auth' }
      : { state: 'blocked', message: 'Waiting for login', kind: 'auth' }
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

/**
 * Resume command herdr runs after a server restart. The session id is the
 * chatId (the `--continue` id), not the chat store's runtime UUID. No
 * model/permission options exist on the CLI — the model pick persists via
 * settings — so the argv is just `--continue <chatId>`, plus `--cwd` for
 * the project root when it is argv-safe: herdr reopens the pane in its
 * recorded cwd, but that can diverge from the project root (project
 * picker, git-root switch, `--cwd` launch), and chat lookup is per
 * project. An unsafe cwd (apostrophe/control chars) is dropped rather
 * than losing the whole resume command to herdr's argv validation.
 */
export const buildHerdrResumeArgv = (
  chatId: string,
  cwd?: string,
): string[] => {
  const argv = ['freebuff', '--continue', chatId]
  if (cwd && isValidResumeArgv([...argv, '--cwd', cwd])) {
    argv.push('--cwd', cwd)
  }
  return argv
}

/** Session fields for a state report, or {} while no chat is known yet. */
export const herdrSessionReportOptions = (
  chatId: string | null | undefined,
  cwd?: string,
): Pick<HerdrReportOptions, 'agentSessionId' | 'resumeArgv'> =>
  chatId
    ? {
        agentSessionId: chatId,
        resumeArgv: buildHerdrResumeArgv(chatId, cwd),
      }
    : {}

/**
 * Tracks the authoritative chatId for session reporting. The initial id
 * is decided by the caller: the `--continue <id>` argument when given
 * (reported from the login gate on, before the chat loads), a freshly
 * minted id for a new chat, or null for a bare `--continue` whose chat
 * is only named once the continue-load runs. Later switches arrive via
 * the injected subscription (project-files' subscribeCurrentChatId:
 * continue-load, history resume, /new). Note getCurrentChatId() alone
 * is not authoritative during startup — the logger mints an id for its
 * chat directory before a continue-load overwrites it.
 */
export type HerdrSessionTracker = {
  getChatId: () => string | null
  subscribe: (listener: (chatId: string) => void) => () => void
}

export const createHerdrSessionTracker = (deps: {
  initialChatId: string | null
  subscribeChatId: (listener: (chatId: string) => void) => () => void
}): HerdrSessionTracker => {
  let current = deps.initialChatId
  const listeners = new Set<(chatId: string) => void>()
  deps.subscribeChatId((chatId) => {
    if (chatId === current) return
    current = chatId
    for (const listener of listeners) listener(chatId)
  })
  return {
    getChatId: () => current,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/** The message fields turn-id/outcome derivation reads. */
export type HerdrTurnMessageSnapshot = {
  id: string
  variant: string
  userError?: string
  blocks?: ReadonlyArray<{
    type: string
    status?: string
    content?: string
  }>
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
  /**
   * Transcript, read only at turn open (turn_id from the latest user
   * message) and turn end (outcome from the last message) — never
   * scanned on streaming updates.
   */
  messages?: ReadonlyArray<HerdrTurnMessageSnapshot>
}

/**
 * How a turn ended, from its last message: the interruption notice the
 * abort handler appends means the user cancelled; an error message or
 * a userError banner means it failed; anything else finished. A
 * cancelled subagent block alone does not count — the main turn can
 * still complete after one.
 */
export const deriveHerdrTurnOutcome = (
  messages: ReadonlyArray<HerdrTurnMessageSnapshot> | undefined,
): HerdrTurnOutcome => {
  const last = messages?.[messages.length - 1]
  if (!last) return 'done'
  const interrupted = last.blocks?.some(
    (block) =>
      block.type === 'text' &&
      block.content?.trimEnd().endsWith('[response interrupted]'),
  )
  if (interrupted) return 'cancelled'
  if (last.variant === 'error' || last.userError) return 'error'
  return 'done'
}

export type HerdrLoginSnapshot = {
  error: string | null
}

type StoreLike<T> = {
  getState: () => T
  subscribe: (listener: () => void) => () => void
}

export type HerdrOpenTurn = {
  turnId: string
  /** Blocked sub-state kind while blocked, else null. */
  blockedKind: BlockedKind | null
  /**
   * Last message at turn open and its outcome marker: an error /
   * interruption marker already present then belongs to the previous
   * turn and must not be re-reported as this turn's outcome if this
   * turn ends without a new message.
   */
  messageIdAtOpen: string | null
  outcomeAtOpen: HerdrTurnOutcome
}

/**
 * Debounce state shared across reporting instances. The hook restarts
 * reporting whenever the top-level surface changes (starting -> chat,
 * login -> chat, ...); if each instance kept its own lastReported, the
 * fresh instance's initial report would bypass the idle debounce
 * (lastReported === null reads as "initial idle, never delay") and a
 * surface flap mid-turn could report idle between turn start and turn
 * end — which herdr's `agent prompt --wait` then matches as completion.
 * One gate per app mount keeps the debounce honest across restarts.
 */
export type HerdrReportGate = {
  lastReported: HerdrState | null
  pendingIdle: unknown
  /**
   * The open turn, shared across surface-change restarts for the same
   * reason as the idle debounce: a restarted instance must neither
   * re-emit prompt_accepted/turn_started for the turn already in
   * flight nor lose its blocked sub-state.
   */
  openTurn: HerdrOpenTurn | null
  /** Last turn_id used, so a stale latest-user-message id (the new
   * prompt's message may not be appended yet at chain start) is never
   * reused for the next turn. */
  lastTurnId: string | null
}

export const createHerdrReportGate = (): HerdrReportGate => ({
  lastReported: null,
  pendingIdle: null,
  openTurn: null,
  lastTurnId: null,
})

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
  /**
   * Session identity: state reports carry `--agent-session-id` + resume
   * argv once a chat is known (including at the login gate, so a herdr
   * restart returns to the same chat), and a chat switch with no state
   * change re-reports via report-agent-session.
   */
  session?: HerdrSessionTracker
  /** Project root for the resume argv's `--cwd` (read per report). */
  getCwd?: () => string | undefined
  /**
   * Debounce for working/blocked -> idle (default 1500ms). At turn start
   * the store briefly reads idle between submit and chain start (live
   * observed ~1.3s, milestone 6), which would flicker the pane idle
   * mid-turn; a short delay absorbs that gap. Initial idle and
   * non-idle reports are never delayed.
   */
  idleDelayMs?: number
  /** Shared debounce gate surviving surface-change restarts (see
   * HerdrReportGate). Defaults to a fresh gate per instance. */
  gate?: HerdrReportGate
  /** Turn-id generator when no fresh user-message id is available.
   * Defaults to a random UUID. */
  generateTurnId?: () => string
  /** Also receive every derived state (OSC 7501 emission); runs even
   * when the herdr client is disabled. */
  onState?: (derived: DerivedHerdrState) => void
  schedule?: (fn: () => void, ms: number) => unknown
  cancelScheduled?: (handle: unknown) => void
}): (() => void) => {
  const { surface, client, chatStore, loginStore, session, getCwd, onState } =
    deps
  if (!client.enabled && !onState) return () => {}
  const idleDelayMs = deps.idleDelayMs ?? 1500
  const schedule = deps.schedule ?? ((fn, ms) => setTimeout(fn, ms) as unknown)
  const cancelScheduled =
    deps.cancelScheduled ??
    ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  const gate = deps.gate ?? createHerdrReportGate()
  const generateTurnId =
    deps.generateTurnId ?? (() => `turn-${crypto.randomUUID()}`)

  /**
   * Drive the turn lifecycle from one derived-state observation.
   * Called only for observations that are actually reported (the idle
   * debounce holds its observation back), so a brief idle flicker at
   * turn start neither completes the turn nor reports idle, and
   * turn_completed always precedes the idle state report. Queued
   * prompts whose chain restarts inside the debounce window merge
   * into the open turn — the pane stays busy until the queue drains,
   * which is the completion herdr's prompt --wait wants.
   */
  const driveTurnLifecycle = (
    derived: DerivedHerdrState,
    chat: HerdrChatSnapshot,
  ): void => {
    if (!client.enabled) return
    const turnActive =
      surface === 'chat' &&
      (chat.isChainInProgress ||
        chat.streamingAgents.size > 0 ||
        chat.activeSubagents.size > 0 ||
        chat.isRetrying ||
        chat.isCapacityWait ||
        chat.askUserState !== null)

    if (!gate.openTurn && turnActive) {
      // Chain start (sendMessage claims the chain synchronously at
      // submit). turn_id is the latest user message's id when that id
      // has not already named a turn; the submitted prompt's own
      // message may not be appended yet, in which case the id is the
      // previous prompt's — still unique per turn thanks to the
      // lastTurnId check, which falls back to a generated id rather
      // than ever reusing one.
      let turnId: string | null = null
      const messages = chat.messages ?? []
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i].variant === 'user') {
          if (messages[i].id !== gate.lastTurnId) turnId = messages[i].id
          break
        }
      }
      turnId ??= generateTurnId()
      gate.lastTurnId = turnId
      gate.openTurn = {
        turnId,
        blockedKind: null,
        messageIdAtOpen: messages[messages.length - 1]?.id ?? null,
        outcomeAtOpen: deriveHerdrTurnOutcome(messages),
      }
      client.reportTurnEvent('prompt_accepted', turnId)
      client.reportTurnEvent('turn_started', turnId)
    }

    const turn = gate.openTurn
    if (!turn) return

    if (derived.state === 'blocked') {
      const kind = derived.kind ?? 'question'
      if (turn.blockedKind !== kind) {
        turn.blockedKind = kind
        client.reportTurnEvent('turn_blocked', turn.turnId, {
          kind,
          message: derived.message,
        })
      }
      return
    }

    if (derived.state === 'working') {
      if (turn.blockedKind !== null) {
        turn.blockedKind = null
        client.reportTurnEvent('turn_resumed', turn.turnId)
      }
      return
    }

    // Idle with a turn open: the turn is over. (Reached only after
    // the idle debounce, or immediately when it is disabled/initial.)
    let outcome = deriveHerdrTurnOutcome(chat.messages)
    const lastMessageId = chat.messages?.[chat.messages.length - 1]?.id ?? null
    if (
      outcome !== 'done' &&
      outcome === turn.outcomeAtOpen &&
      lastMessageId === turn.messageIdAtOpen
    ) {
      outcome = 'done'
    }
    gate.openTurn = null
    client.reportTurnEvent('turn_completed', turn.turnId, { outcome })
  }

  const report = (allowIdle = false) => {
    const chat = chatStore.getState()
    const derived = deriveHerdrState({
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
    if (
      derived.state === 'idle' &&
      !allowIdle &&
      idleDelayMs > 0 &&
      gate.lastReported !== null &&
      gate.lastReported !== 'idle'
    ) {
      if (gate.pendingIdle === null) {
        gate.pendingIdle = schedule(() => {
          gate.pendingIdle = null
          report(true)
        }, idleDelayMs)
      }
      return
    }
    if (gate.pendingIdle !== null) {
      cancelScheduled(gate.pendingIdle)
      gate.pendingIdle = null
    }
    gate.lastReported = derived.state
    // Turn events first: prompt_accepted/turn_started precede the
    // working report, turn_completed precedes idle. The client's
    // queue is FIFO with one shared --seq, so herdr sees that order.
    driveTurnLifecycle(derived, chat)
    onState?.(derived)
    if (!client.enabled) return
    client.reportState(derived.state, {
      message: derived.message,
      ...herdrSessionReportOptions(session?.getChatId(), getCwd?.()),
    })
  }

  report()
  const unsubscribeChat = chatStore.subscribe(report)
  const unsubscribeLogin = loginStore.subscribe(report)
  const unsubscribeSession = session?.subscribe((chatId) => {
    // Only the session changed: report-agent-session updates the stored
    // identity/resume without touching lifecycle state. The next state
    // report carries the new id too.
    client.reportSession(chatId, buildHerdrResumeArgv(chatId, getCwd?.()))
  })
  return () => {
    if (gate.pendingIdle !== null) {
      cancelScheduled(gate.pendingIdle)
      gate.pendingIdle = null
    }
    unsubscribeChat()
    unsubscribeLogin()
    unsubscribeSession?.()
  }
}
