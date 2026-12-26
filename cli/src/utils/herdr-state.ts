/**
 * Deriving the herdr state (idle / working / blocked) from what the TUI
 * already knows. Pure and unit-testable; the wiring lives in
 * hooks/use-herdr-state-reporting.ts, transport in utils/herdr.ts.
 *
 * Priority: blocked > working > idle. Idle means "ready for input" — it
 * must never fire while a turn is still thinking, streaming, retrying or
 * waiting on capacity, so every in-flight signal counts as working.
 * The starting surface (auth/session still resolving) derives no state
 * at all (null): startup is not a turn, so it must not read as working,
 * and it is not ready for input, so it must not read as idle either.
 * Admission/queue activity resolving during startup is silence too —
 * only once a chat surface exists does it derive working. The first
 * state report is the idle once the chat surface is up, or blocked on
 * a genuine blocked startup surface (login, project picker, ask-user).
 *
 * On top of the derived state, the reporting wiring drives the typed
 * turn lifecycle (see herdr.ts): prompt_accepted at enqueue (the
 * queued message's stable id is the turn_id), turn_started when its
 * chain starts, turn_blocked / turn_resumed as the blocked sub-state
 * comes and goes, and turn_completed when the turn ends — emitted
 * before the idle state report that follows it, so idle is only ever
 * reported after turn_completed (or as the initial / non-turn ready
 * state: fresh chat, login or project-picker resolved). A queued
 * prompt removed before it starts completes as cancelled, so no
 * accepted turn leaks. Turns with no user-queue enqueue point
 * (sponsored, background wakes, direct sends) synthesize
 * prompt_accepted + turn_started at chain start. Blocked surfaces
 * with no accepted/open turn (login gate, project picker, trust
 * prompt) are state-only and emit no turn events.
 *
 * The queue/admission phase is part of derivation: between Enter and
 * sendMessage claiming the chain, every chat-store flag reads idle,
 * so without the queue snapshot the pane flickers idle after submit.
 * Queued/processing/admission-pending derives working; a user-paused
 * queue or failed admission with a prompt waiting derives blocked
 * (the agent cannot proceed without the user), unless a turn is
 * already running, which stays working.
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
  /** User prompts waiting in the message queue (enqueue -> dequeue). */
  queuedCount?: number
  /** Queue is dispatching a dequeued prompt (dequeue -> chain claim). */
  queueProcessing?: boolean
  /** User paused the queue; queued prompts cannot proceed. */
  queuePaused?: boolean
  /** Message-queue stream status; non-idle means a turn is in flight. */
  streamStatus?: 'idle' | 'waiting' | 'streaming'
  /** Freebuff session admission phase for the queued prompt, if any. */
  admissionPhase?: 'requested' | 'confirm' | 'starting' | 'failed' | null
}

export type DerivedHerdrState = {
  state: HerdrState
  message?: string
  /** OSC 7501 blocked kind, when blocked. */
  kind?: BlockedKind
}

export const deriveHerdrState = (
  input: HerdrStateInput,
): DerivedHerdrState | null => {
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
    // Auth/startup still resolving: report nothing, even when session
    // admission or queue activity is already moving underneath. That
    // activity is not a turn yet; on the chat surface the same signals
    // derive working as before. Idle announces
    // readiness once the chat surface is up.
    return null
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
    (input.pendingBashCount ?? 0) > 0 ||
    (input.streamStatus !== undefined && input.streamStatus !== 'idle')
  ) {
    return { state: 'working' }
  }

  // No turn running, but a submitted prompt is waiting: never idle.
  // A paused queue, a model-pick confirmation, or a failed admission
  // cannot proceed without the user, so those read blocked; admission
  // in flight and plain queueing read working.
  const queued = (input.queuedCount ?? 0) > 0
  if (queued && input.queuePaused) {
    return {
      state: 'blocked',
      message: 'Queue paused',
      kind: 'question',
    }
  }
  if (queued && input.admissionPhase === 'failed') {
    return {
      state: 'blocked',
      message: 'Session admission failed',
      kind: 'auth',
    }
  }
  if (queued && input.admissionPhase === 'confirm') {
    return {
      state: 'blocked',
      message: 'Waiting for model confirmation',
      kind: 'question',
    }
  }
  if (
    queued &&
    (input.admissionPhase === 'requested' ||
      input.admissionPhase === 'starting')
  ) {
    return { state: 'working', message: 'Waiting for session' }
  }
  if (input.queueProcessing) {
    return { state: 'working', message: 'Starting turn' }
  }
  if (queued) {
    return { state: 'working', message: 'Queued' }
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

/**
 * Message-queue snapshot for state derivation + turn lifecycle. The
 * queue lives in React context (chat-runtime), reporting in app.tsx;
 * this tracker is the bridge. The runtime publishes synchronously on
 * every queue write (enqueue included), so prompt_accepted fires at
 * enqueue, before the dequeue effect can run. queuedIds are the
 * queued messages' stable ids, in order — each is its turn_id.
 */
export type HerdrQueueSnapshot = {
  queuedIds: ReadonlyArray<string>
  queuePaused: boolean
  /** A dequeued prompt is being dispatched (held for its whole run). */
  processing: boolean
  streamStatus: 'idle' | 'waiting' | 'streaming'
}

export const emptyHerdrQueueSnapshot: HerdrQueueSnapshot = {
  queuedIds: [],
  queuePaused: false,
  processing: false,
  streamStatus: 'idle',
}

export type HerdrQueueTracker = StoreLike<HerdrQueueSnapshot> & {
  publish: (snapshot: HerdrQueueSnapshot) => void
}

export const createHerdrQueueTracker = (): HerdrQueueTracker => {
  let current = emptyHerdrQueueSnapshot
  const listeners = new Set<() => void>()
  return {
    getState: () => current,
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    publish: (snapshot) => {
      current = snapshot
      for (const listener of listeners) listener()
    },
  }
}

/** The one queue tracker the chat runtime publishes to. */
export const sharedHerdrQueueTracker = createHerdrQueueTracker()

/** Freebuff session-admission fields the derivation reads. */
export type HerdrAdmissionSnapshot = {
  admission: {
    phase: 'requested' | 'confirm' | 'starting' | 'failed'
  } | null
}

export type HerdrOpenTurn = {
  turnId: string
  /** prompt_accepted emitted; turn_started once the chain claims it. */
  started: boolean
  /** Accepted via the user queue (turnId is the queued message id);
   * false for synthesized sponsored/wake/direct turns. */
  queued: boolean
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
  /** Accepted queued turns not yet started, in queue order. */
  pendingTurns: HerdrOpenTurn[]
  /**
   * Synthesized turns that ended while an accepted queued turn was
   * pending; their turn_completed is held until that queued turn
   * completes (or is cancelled). Fresh-session admission is the
   * case: a direct send claims the chain (synthesized turn opens),
   * admission requeues the same prompt under a new id (real
   * prompt_accepted), then the chain releases — completing the
   * synthesized turn there settled herdr prompt --wait ~0.5s in,
   * before the real answer (herdr.10 phone repro). A sponsored turn
   * ending ahead of a queued prompt defers the same way; its
   * completion reporting lags, but no wait can settle early on it.
   */
  deferredTurns: Array<{ turnId: string; outcome: HerdrTurnOutcome }>
  /** Queued ids seen in the last queue snapshot, for enqueue /
   * dequeue / cancel diffs. */
  knownQueuedIds: string[]
  /** Turn whose dequeue was inferred and whose dispatch is still
   * processing; distinguishes its removal from a user cancel. */
  processingTurnId: string | null
  /** Last turn_id used, so a stale latest-user-message id (the new
   * prompt's message may not be appended yet at chain start) is never
   * reused for the next turn. */
  lastTurnId: string | null
}

export const createHerdrReportGate = (): HerdrReportGate => ({
  lastReported: null,
  pendingIdle: null,
  openTurn: null,
  pendingTurns: [],
  deferredTurns: [],
  knownQueuedIds: [],
  processingTurnId: null,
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
  /** Message-queue snapshot (enqueue/pause/processing). Defaults to
   * an always-empty queue: chain-start lifecycle only. */
  queueStore?: StoreLike<HerdrQueueSnapshot>
  /** Freebuff session-admission phase. Defaults to no admission. */
  admissionStore?: StoreLike<HerdrAdmissionSnapshot>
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
   * Debounce for working/blocked -> idle state reports (default
   * 1500ms). Queue/admission derivation closed the submit->chain idle
   * gap, and turn events are exact, but the state snapshot still
   * feeds old-Herdr waits, the sidebar, and OSC 7501, where a brief
   * idle read between streams would flicker the pane done; the delay
   * absorbs that. It no longer gates turn events: accepted /
   * cancelled / started apply immediately, and completion with
   * prompts queued behind is exact. Only completion-on-idle (queue
   * drained) still waits it out, so state-only consumers never see
   * idle before turn_completed. Initial idle and non-idle reports
   * are never delayed.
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
   * Drive the turn lifecycle from one observation. Queue diffs
   * (accepted/cancelled) and starts/blocked apply immediately, even
   * while an idle state report is debounce-held; completing the open
   * turn on idle waits for `idleSettled` (debounce elapsed or
   * disabled), so a brief idle flicker neither completes the turn nor
   * reports idle, and turn_completed precedes the idle report.
   * Completion with prompts still queued is exact instead: chain
   * inactive + derived working/blocked from the queue means the open
   * turn ended and the next accepted turn is waiting its chain.
   */
  const driveTurnLifecycle = (
    derived: DerivedHerdrState | null,
    chat: HerdrChatSnapshot,
    queue: HerdrQueueSnapshot,
    idleSettled: boolean,
  ): void => {
    if (!client.enabled) return
    const messages = chat.messages ?? []

    // --- Queue diff: enqueue accepts, removal cancels or dequeues.
    const prevIds = gate.knownQueuedIds
    const nextIds = [...queue.queuedIds]
    for (const id of nextIds) {
      if (prevIds.includes(id)) continue
      const turn: HerdrOpenTurn = {
        turnId: id,
        started: false,
        queued: true,
        blockedKind: null,
        messageIdAtOpen: null,
        outcomeAtOpen: 'done',
      }
      gate.pendingTurns.push(turn)
      gate.lastTurnId = id
      client.reportTurnEvent('prompt_accepted', id)
    }
    for (const id of prevIds) {
      if (nextIds.includes(id)) continue
      const isDequeue =
        id === prevIds[0] &&
        queue.processing &&
        // No dispatch in flight, or the previous dispatch's turn
        // already completed (its release notify may not have landed).
        (gate.processingTurnId === null ||
          (gate.openTurn?.turnId !== gate.processingTurnId &&
            !gate.pendingTurns.some((t) => t.turnId === gate.processingTurnId)))
      if (isDequeue) {
        // Dispatch claimed it; the turn starts when its chain does.
        gate.processingTurnId = id
        continue
      }
      const index = gate.pendingTurns.findIndex((t) => t.turnId === id)
      if (index === -1) continue
      gate.pendingTurns.splice(index, 1)
      client.reportTurnEvent('turn_completed', id, {
        outcome: 'cancelled',
      })
    }
    if (!queue.processing) gate.processingTurnId = null
    gate.knownQueuedIds = nextIds
    // Queue-editor reorders reorder the pending turns with it.
    gate.pendingTurns.sort(
      (a, b) => nextIds.indexOf(a.turnId) - nextIds.indexOf(b.turnId),
    )

    const turnActive =
      surface === 'chat' &&
      (chat.isChainInProgress ||
        chat.streamingAgents.size > 0 ||
        chat.activeSubagents.size > 0 ||
        chat.isRetrying ||
        chat.isCapacityWait ||
        chat.askUserState !== null)

    const outcomeFor = (turn: HerdrOpenTurn): HerdrTurnOutcome => {
      let outcome = deriveHerdrTurnOutcome(messages)
      const lastMessageId = messages[messages.length - 1]?.id ?? null
      if (
        outcome !== 'done' &&
        outcome === turn.outcomeAtOpen &&
        lastMessageId === turn.messageIdAtOpen
      ) {
        outcome = 'done'
      }
      return outcome
    }

    const flushDeferredTurns = () => {
      for (const deferred of gate.deferredTurns.splice(0)) {
        client.reportTurnEvent('turn_completed', deferred.turnId, {
          outcome: deferred.outcome,
        })
      }
    }

    const completeOpenTurn = () => {
      const turn = gate.openTurn
      if (!turn) return
      gate.openTurn = null
      client.reportTurnEvent('turn_completed', turn.turnId, {
        outcome: outcomeFor(turn),
      })
      // A queued turn completing releases any synthesized completion
      // deferred behind it (admission requeue: same prompt, two ids).
      if (turn.queued) flushDeferredTurns()
    }

    // Synthesized turn ended while accepted queued turns wait: hold
    // its completion behind theirs (see deferredTurns). Clearing
    // openTurn lets the queued head start when its chain claims it.
    const deferOpenTurn = () => {
      const turn = gate.openTurn
      if (!turn) return
      gate.openTurn = null
      gate.deferredTurns.push({
        turnId: turn.turnId,
        outcome: outcomeFor(turn),
      })
    }

    // Open turn ended while accepted prompts wait behind it: derived
    // state is queue working/blocked, chain inactive, and the open
    // turn's dispatch has released (processingTurnId moved on).
    // Exact boundary, no debounce — each queued prompt keeps its own
    // turn. While its dispatch is still processing, a chain release
    // is a flap inside sendMessage, not the turn's end.
    if (
      gate.openTurn &&
      !turnActive &&
      gate.pendingTurns.length > 0 &&
      derived !== null &&
      derived.state !== 'idle' &&
      gate.processingTurnId !== gate.openTurn.turnId
    ) {
      // A synthesized turn here is either the queued prompt's own
      // admission requeue (direct send claimed the chain, admission
      // requeued it under a new id) or a sponsored/wake turn ahead
      // of it. Completing it now settles herdr prompt --wait before
      // the real answer; defer behind the queued turn instead.
      if (gate.openTurn.queued) completeOpenTurn()
      else deferOpenTurn()
    }

    if (!gate.openTurn && turnActive) {
      const head = gate.pendingTurns[0]
      if (head && !nextIds.includes(head.turnId)) {
        // Dequeued head + live chain: its chain claimed the turn.
        gate.pendingTurns.shift()
        head.started = true
        head.messageIdAtOpen = messages[messages.length - 1]?.id ?? null
        head.outcomeAtOpen = deriveHerdrTurnOutcome(messages)
        gate.openTurn = head
        client.reportTurnEvent('turn_started', head.turnId)
      } else if (head) {
        // A user prompt is accepted and still queued. This chain is
        // either its own pre-claim flap (validation/title/admission
        // chain claiming and releasing before dequeue) or a
        // sponsored/wake chain running ahead of it — indistinguishable
        // here, and synthesizing a turn for it is the herdr.9 bug:
        // the ephemeral turn completed in ~40ms and settled herdr
        // prompt --wait before the real answer. One prompt, one
        // turn: emit nothing; the queued turn starts at its dequeue.
      } else {
        // No dequeued user prompt owns this chain: sponsored,
        // background-wake, or direct send. Synthesize accepted+started
        // at chain start. turn_id is the latest user message's id when
        // unused; the prompt's own message may not be appended yet, in
        // which case the lastTurnId check falls back to a generated id
        // rather than ever reusing one.
        let turnId: string | null = null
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
          started: true,
          queued: false,
          blockedKind: null,
          messageIdAtOpen: messages[messages.length - 1]?.id ?? null,
          outcomeAtOpen: deriveHerdrTurnOutcome(messages),
        }
        client.reportTurnEvent('prompt_accepted', turnId)
        client.reportTurnEvent('turn_started', turnId)
      }
    }

    // Deferred synthesized completions flush once nothing is open,
    // pending, or active — e.g. the queued turn they waited behind
    // was cancelled before starting.
    if (
      gate.deferredTurns.length > 0 &&
      !gate.openTurn &&
      gate.pendingTurns.length === 0 &&
      !turnActive
    ) {
      flushDeferredTurns()
    }

    // Blocked/resumed target the running turn, else the head accepted
    // turn (paused queue, admission confirm/failed, login gate).
    const target = gate.openTurn ?? gate.pendingTurns[0]
    if (derived?.state === 'blocked') {
      if (target) {
        const kind = derived.kind ?? 'question'
        if (target.blockedKind !== kind) {
          target.blockedKind = kind
          client.reportTurnEvent('turn_blocked', target.turnId, {
            kind,
            message: derived.message,
          })
        }
      }
      return
    }

    if (derived?.state === 'working') {
      if (target && target.blockedKind !== null) {
        target.blockedKind = null
        // Resumed only for a started turn; a pending turn leaving its
        // blocked sub-state is announced by turn_started instead.
        if (target.started) {
          client.reportTurnEvent('turn_resumed', target.turnId)
        }
      }
      return
    }

    // Idle: the open turn is over, once the idle is settled and its
    // dispatch has released (a chain flap inside a still-processing
    // dispatch must not complete it, however long the flap lasts).
    if (
      derived?.state === 'idle' &&
      gate.openTurn &&
      idleSettled &&
      gate.processingTurnId !== gate.openTurn.turnId
    ) {
      if (!gate.openTurn.queued && gate.pendingTurns.length > 0) {
        deferOpenTurn()
      } else {
        completeOpenTurn()
      }
    }
  }

  const report = (allowIdle = false) => {
    const chat = chatStore.getState()
    const queue = deps.queueStore?.getState() ?? emptyHerdrQueueSnapshot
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
      queuedCount: queue.queuedIds.length,
      queueProcessing: queue.processing,
      queuePaused: queue.queuePaused,
      streamStatus: queue.streamStatus,
      admissionPhase: deps.admissionStore?.getState().admission?.phase ?? null,
    })
    const idleHeld =
      derived?.state === 'idle' &&
      !allowIdle &&
      idleDelayMs > 0 &&
      gate.lastReported !== null &&
      gate.lastReported !== 'idle'
    // Turn events first, even while the idle state report is held:
    // accepted/cancelled/started must not wait out the debounce, and
    // turn_completed precedes the idle report. The client's queue is
    // FIFO with one shared --seq, so herdr sees that order. The
    // starting surface drives nothing: no turn exists before a chat
    // surface, and a prompt queued underneath is accepted when the
    // chat surface first observes the queue.
    if (surface !== 'starting') {
      driveTurnLifecycle(derived, chat, queue, !idleHeld)
    }
    if (derived === null) {
      // Starting surface, nothing in flight: report nothing (and no
      // OSC state either). lastReported stays untouched, so the
      // first idle is never debounce-held as a working -> idle
      // completion.
      return
    }
    if (idleHeld) {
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
  const unsubscribeQueue = deps.queueStore?.subscribe(report)
  const unsubscribeAdmission = deps.admissionStore?.subscribe(report)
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
    unsubscribeQueue?.()
    unsubscribeAdmission?.()
    unsubscribeSession?.()
  }
}
