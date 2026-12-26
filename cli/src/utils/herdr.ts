/**
 * Native herdr (https://github.com/herdrdev/herdr) state reporting.
 *
 * When Freebuff runs inside a herdr pane, herdr sets HERDR_ENV=1,
 * HERDR_PANE_ID and HERDR_BIN_PATH. This client reports Freebuff's
 * lifecycle state (idle / working / blocked), session identity and resume
 * command through herdr's public agent-reporting CLI, so the pane gets
 * sidebar state, notifications, `herdr agent wait` and session restore
 * after a herdr server restart. Outside herdr every method is a no-op.
 *
 * Reporting must never slow the agent down: reports are fire-and-forget
 * background spawns with a short timeout, failures are ignored, and queued
 * state reports coalesce to the latest one. Release is never coalesced
 * away, and reporting again after a release works (the pane is re-claimed).
 *
 * Turn events (prompt_accepted / turn_started / turn_blocked /
 * turn_resumed / turn_completed) are the agent-owned, typed lifecycle:
 * each carries a turn_id and shares the state reports' monotonic --seq,
 * so herdr can order every report from this pane on one timeline and
 * treat turn_completed — not an idle state report — as the terminal
 * signal for a turn. Turn events are never coalesced or dropped (a
 * queued turn_completed survives a release). State reports declare the
 * capability with `--turn-events`; an older herdr that rejects the flag
 * or the report-turn-event subcommand disables turn events for the
 * process and state reporting continues without the flag, so upgrading
 * Freebuff ahead of herdr never breaks pane state.
 */

import { execFile } from 'child_process'

import { getCliEnv } from './env'

export type HerdrState = 'idle' | 'working' | 'blocked'

export type HerdrTurnEvent =
  | 'prompt_accepted'
  | 'turn_started'
  | 'turn_blocked'
  | 'turn_resumed'
  | 'turn_completed'

export type HerdrTurnBlockedKind = 'question' | 'permission' | 'auth'

export type HerdrTurnOutcome = 'done' | 'error' | 'cancelled'

export type HerdrTurnEventOptions = {
  /** Why the turn is blocked; only meaningful for turn_blocked. */
  kind?: HerdrTurnBlockedKind
  /** How the turn ended; only meaningful for turn_completed. */
  outcome?: HerdrTurnOutcome
  /** Human-readable detail, e.g. why the agent is blocked. */
  message?: string
}

export type HerdrEnv = {
  HERDR_ENV?: string
  HERDR_PANE_ID?: string
  HERDR_BIN_PATH?: string
  HERDR_SOCKET_PATH?: string
}

/**
 * Outcome of one herdr CLI invocation, when the runner can report it.
 * Only used to detect an older herdr without turn-event support (an
 * unknown subcommand/flag error); every other failure is ignored.
 */
export type HerdrRunResult = {
  stderr?: string
  errorMessage?: string
} | void

/** Runs one herdr CLI invocation. Must not throw synchronously. */
export type HerdrRunner = (
  binPath: string,
  args: string[],
) => Promise<HerdrRunResult>

export type HerdrReportOptions = {
  /** Human-readable detail, e.g. why the agent is blocked. */
  message?: string
  agentSessionId?: string
  /**
   * Command herdr runs to resume this session after a server restart,
   * e.g. ['freebuff', '--continue', '<chatId>']. Validated client-side;
   * an invalid argv is dropped (the report is still sent without it)
   * because herdr rejects the whole report for a bad resume argv.
   */
  resumeArgv?: string[]
}

export type HerdrClient = {
  /** True when running inside a herdr pane with a usable CLI path. */
  readonly enabled: boolean
  reportState: (state: HerdrState, opts?: HerdrReportOptions) => void
  reportSession: (agentSessionId: string, resumeArgv?: string[]) => void
  /**
   * Report one typed turn-lifecycle event. Never coalesced or dropped,
   * shares the monotonic --seq with state reports, and is a silent
   * no-op when disabled or once an older herdr has rejected turn
   * events (unknown subcommand/flag).
   */
  reportTurnEvent: (
    event: HerdrTurnEvent,
    turnId: string,
    opts?: HerdrTurnEventOptions,
  ) => void
  /**
   * Clear this agent from the pane. Resolves once the release has been
   * sent (or timed out / failed — never rejects), so exit paths can await
   * it briefly. Safe to call when disabled.
   */
  release: () => Promise<void>
  /**
   * Like release(), but spawns the release immediately, bypassing the
   * report queue: an in-flight report must not delay clearing the pane
   * on the way out, and a fatal-error path that calls process.exit()
   * synchronously still gets the child spawned (it is unref'd and
   * outlives us). Idempotent until the next report re-claims the pane.
   * Never rejects.
   */
  releaseNow: () => Promise<void>
}

export type HerdrClientDeps = {
  env?: HerdrEnv
  run?: HerdrRunner
  /** Per-invocation timeout in ms. Default 2000. */
  timeoutMs?: number
  now?: () => number
}

const SOURCE = 'freebuff'
const AGENT = 'freebuff'
const DEFAULT_TIMEOUT_MS = 2000
const MAX_RESUME_ARGS = 64
const MAX_RESUME_BYTES = 8 * 1024

/**
 * Env for the herdr CLI child. LD_PRELOAD/LD_LIBRARY_PATH are scrubbed:
 * under the Termux musl bundle they point at the bundled libucontext,
 * which needs musl libc, so a native (bionic/glibc) herdr binary
 * inheriting them dies at the dynamic linker before it can report
 * (CANNOT LINK EXECUTABLE ... libc.musl-aarch64.so.1 not found).
 * Herdr never needs Freebuff's loader tweaks.
 */
export const herdrChildEnv = (
  env: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv => {
  const childEnv = { ...env }
  delete childEnv.LD_PRELOAD
  delete childEnv.LD_LIBRARY_PATH
  return childEnv
}

const defaultRunner =
  (timeoutMs: number): HerdrRunner =>
  (binPath, args) =>
    new Promise((resolve) => {
      try {
        const child = execFile(
          binPath,
          args,
          { timeout: timeoutMs, windowsHide: true, env: herdrChildEnv() },
          (error, _stdout, stderr) =>
            resolve({
              stderr: stderr?.toString(),
              errorMessage: error?.message,
            }),
        )
        // A pending report must not keep the process alive on its own.
        child.unref()
      } catch {
        resolve()
      }
    })

/**
 * herdr's resume-argv rules (verified against herdr 0.9.5): starts with a
 * plain command name (no path separators), no apostrophes or control
 * characters in any arg, at most 64 args and 8 KiB total.
 */
export const isValidResumeArgv = (argv: string[]): boolean => {
  if (argv.length === 0 || argv.length > MAX_RESUME_ARGS) return false
  const [command, ...rest] = argv
  if (!command || /[/\\]/.test(command)) return false
  let bytes = 0
  for (const arg of [command, ...rest]) {
    if (arg.includes("'")) return false
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u001f\u007f]/.test(arg)) return false
    bytes += Buffer.byteLength(arg, 'utf8') + 1
    if (bytes > MAX_RESUME_BYTES) return false
  }
  return true
}

type Job =
  | { kind: 'state'; args: string[]; signature: string }
  | { kind: 'session'; args: string[] }
  | { kind: 'turn-event'; args: string[] }
  | { kind: 'release'; args: string[]; done: () => void }

/**
 * An older herdr rejecting the turn-event surface: clap-style
 * "unrecognized subcommand 'report-turn-event'" / "unexpected argument
 * '--turn-events' found", and the equivalent phrasings other CLI
 * parsers use. Deliberately narrow — a missing socket or a timeout
 * must not disable turn events for the rest of the process.
 */
const TURN_EVENTS_UNSUPPORTED =
  /unrecognized subcommand|unexpected argument|unknown (command|subcommand|argument|option|flag)|invalid (argument|option)/i

const isTurnEventsUnsupported = (result: HerdrRunResult): boolean =>
  !!result &&
  TURN_EVENTS_UNSUPPORTED.test(
    `${result.stderr ?? ''}\n${result.errorMessage ?? ''}`,
  )

export const createHerdrClient = (deps: HerdrClientDeps = {}): HerdrClient => {
  const env = deps.env ?? getCliEnv()
  const paneId = env.HERDR_PANE_ID
  const binPath = env.HERDR_BIN_PATH
  const enabled = env.HERDR_ENV === '1' && !!paneId && !!binPath
  const timeoutMs = deps.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const run = deps.run ?? defaultRunner(timeoutMs)
  const now = deps.now ?? Date.now

  // Seed from wall-clock time so seq never goes backwards across restarts;
  // max() keeps it strictly increasing within the process even if the
  // clock jumps or many reports land in the same millisecond.
  let lastSeq = 0
  const nextSeq = (): number => {
    lastSeq = Math.max(lastSeq + 1, now())
    return lastSeq
  }

  const queue: Job[] = []
  let inFlight = false
  let lastStateSignature: string | null = null
  // Cleared permanently when herdr rejects the turn-event flag or
  // subcommand (older herdr): state reports then omit --turn-events
  // and turn events stop being attempted.
  let turnEventsSupported = true
  // True until a report claims the pane, and again once a release has
  // been sent: guards exit paths that can fire twice (signal + fatal
  // handler) and releases from invocations that never reported.
  let released = true

  // --seq is an option, so it must land before the `--` that starts the
  // resume argv.
  const withSeq = (args: string[]): string[] => {
    const sep = args.indexOf('--')
    const seqArgs = ['--seq', String(nextSeq())]
    return sep >= 0
      ? [...args.slice(0, sep), ...seqArgs, ...args.slice(sep)]
      : [...args, ...seqArgs]
  }

  const disableTurnEvents = (failed: Job): void => {
    turnEventsSupported = false
    // Queued turn events would only fail the same way; drop them.
    // (On a supporting herdr they are never dropped.)
    for (let i = queue.length - 1; i >= 0; i--) {
      if (queue[i].kind === 'turn-event') queue.splice(i, 1)
    }
    if (failed.kind !== 'state') return
    // The state report itself was rejected for the --turn-events flag:
    // resend it without the flag (unless a newer state report is
    // already queued, which will go out flagless at dispatch), so an
    // older herdr still gets pane state.
    const args = failed.args.filter((arg) => arg !== '--turn-events')
    if (args.length === failed.args.length) return
    const signature = args.join('\u0000')
    if (lastStateSignature === failed.signature) {
      lastStateSignature = signature
    }
    if (!queue.some((j) => j.kind === 'state')) {
      queue.unshift({ kind: 'state', args, signature })
    }
  }

  const pump = (): void => {
    if (inFlight) return
    const job = queue.shift()
    if (!job) return
    inFlight = true
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      inFlight = false
      if (job.kind === 'release') job.done()
      pump()
    }
    // Bound every invocation even if an injected runner never settles.
    const timer = setTimeout(finish, timeoutMs)
    timer.unref?.()
    // A state report queued before turn events were disabled still
    // carries the flag; strip it at dispatch.
    const args =
      job.kind === 'state' && !turnEventsSupported
        ? job.args.filter((arg) => arg !== '--turn-events')
        : job.args
    Promise.resolve()
      .then(() => run(binPath as string, withSeq(args)))
      .then(
        (result) => {
          if (
            turnEventsSupported &&
            (job.kind === 'turn-event' || job.kind === 'state') &&
            isTurnEventsUnsupported(result)
          ) {
            disableTurnEvents(job)
          }
        },
        (error: unknown) => {
          // An injected runner may surface the CLI error by throwing.
          if (
            turnEventsSupported &&
            (job.kind === 'turn-event' || job.kind === 'state') &&
            isTurnEventsUnsupported({
              errorMessage:
                error instanceof Error ? error.message : String(error),
            })
          ) {
            disableTurnEvents(job)
          }
        },
      )
      .then(() => {
        clearTimeout(timer)
        finish()
      })
  }

  const enqueue = (job: Job): void => {
    if (job.kind === 'state') {
      // Coalesce: a queued state report is superseded by the latest one.
      const pending = queue.findIndex((j) => j.kind === 'state')
      if (pending >= 0) queue.splice(pending, 1)
      queue.push(job)
    } else if (job.kind === 'session') {
      // Only the latest session identity matters, but it always goes out.
      const pending = queue.findIndex((j) => j.kind === 'session')
      if (pending >= 0) queue.splice(pending, 1)
      queue.push(job)
    } else if (job.kind === 'turn-event') {
      // Turn events are the lifecycle record: never coalesced, never
      // dropped, dispatched in order with everything else so the
      // shared --seq orders them against state reports.
      queue.push(job)
    } else {
      // Release supersedes queued state/session reports and is never
      // dropped — but queued turn events (above all a terminal
      // turn_completed) still go out ahead of it.
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].kind === 'state' || queue[i].kind === 'session') {
          queue.splice(i, 1)
        }
      }
      queue.push(job)
      lastStateSignature = null
    }
    pump()
  }

  const resumeArgs = (resumeArgv?: string[]): string[] =>
    resumeArgv && isValidResumeArgv(resumeArgv) ? ['--', ...resumeArgv] : []

  const releaseArgs = (): string[] => [
    'pane',
    'release-agent',
    paneId as string,
    '--source',
    SOURCE,
    '--agent',
    AGENT,
  ]

  return {
    enabled,

    reportState(state, opts = {}) {
      if (!enabled) return
      released = false
      const args = [
        'pane',
        'report-agent',
        paneId as string,
        '--source',
        SOURCE,
        '--agent',
        AGENT,
        '--state',
        state,
      ]
      // Declare turn-event capability on every state report (until an
      // older herdr rejects it; see disableTurnEvents).
      if (turnEventsSupported) args.push('--turn-events')
      if (opts.message) args.push('--message', opts.message)
      if (opts.agentSessionId) {
        args.push('--agent-session-id', opts.agentSessionId)
      }
      args.push(...resumeArgs(opts.resumeArgv))
      const signature = args.join('\u0000')
      if (signature === lastStateSignature) return
      lastStateSignature = signature
      enqueue({ kind: 'state', args, signature })
    },

    reportSession(agentSessionId, resumeArgv) {
      if (!enabled) return
      released = false
      const args = [
        'pane',
        'report-agent-session',
        paneId as string,
        '--source',
        SOURCE,
        '--agent',
        AGENT,
        '--agent-session-id',
        agentSessionId,
        ...resumeArgs(resumeArgv),
      ]
      enqueue({ kind: 'session', args })
    },

    reportTurnEvent(event, turnId, opts = {}) {
      if (!enabled || !turnEventsSupported) return
      released = false
      const args = [
        'pane',
        'report-turn-event',
        paneId as string,
        '--source',
        SOURCE,
        '--agent',
        AGENT,
        '--event',
        event,
        '--turn-id',
        turnId,
      ]
      if (opts.kind) args.push('--kind', opts.kind)
      if (opts.outcome) args.push('--outcome', opts.outcome)
      if (opts.message) args.push('--message', opts.message)
      enqueue({ kind: 'turn-event', args })
    },

    release() {
      if (!enabled || released) return Promise.resolve()
      released = true
      return new Promise<void>((resolve) => {
        enqueue({ kind: 'release', args: releaseArgs(), done: resolve })
      })
    },

    releaseNow() {
      if (!enabled || released) return Promise.resolve()
      released = true
      // Queued state/session reports are moot once we are leaving;
      // settle any queued release waiters so nobody hangs on a job
      // that will never dispatch. Queued turn events are not moot —
      // a terminal turn_completed must not die with the process — so
      // spawn them synchronously, in order, ahead of the release
      // (the shared --seq keeps them ordered before it).
      for (const job of queue.splice(0)) {
        if (job.kind === 'release') job.done()
        if (job.kind === 'turn-event' && turnEventsSupported) {
          try {
            Promise.resolve(run(binPath as string, withSeq(job.args))).catch(
              () => undefined,
            )
          } catch {
            // Ignored: exit paths never fail on reporting.
          }
        }
      }
      lastStateSignature = null
      return new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, timeoutMs)
        timer.unref?.()
        const finish = () => {
          clearTimeout(timer)
          resolve()
        }
        try {
          // Spawned synchronously: the default runner calls execFile
          // inside its promise executor, so the child exists before a
          // caller's process.exit() can preempt it.
          Promise.resolve(run(binPath as string, withSeq(releaseArgs())))
            .catch(() => undefined)
            .then(finish)
        } catch {
          finish()
        }
      })
    },
  }
}

let sharedClient: HerdrClient | null = null

/** Process-wide client; env is read once, on first use. */
export const getHerdrClient = (): HerdrClient => {
  sharedClient ??= createHerdrClient()
  return sharedClient
}

/** Test hook: forget the shared client so env is re-read. */
export const resetHerdrClient = (): void => {
  sharedClient = null
}
