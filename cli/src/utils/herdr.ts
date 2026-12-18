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
 */

import { execFile } from 'child_process'

import { getCliEnv } from './env'

export type HerdrState = 'idle' | 'working' | 'blocked'

export type HerdrEnv = {
  HERDR_ENV?: string
  HERDR_PANE_ID?: string
  HERDR_BIN_PATH?: string
  HERDR_SOCKET_PATH?: string
}

/** Runs one herdr CLI invocation. Must not throw synchronously. */
export type HerdrRunner = (binPath: string, args: string[]) => Promise<void>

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
          () => resolve(),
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
  | { kind: 'release'; args: string[]; done: () => void }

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
    Promise.resolve()
      .then(() => run(binPath as string, withSeq(job.args)))
      .catch(() => undefined)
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
    } else {
      // Release supersedes anything still queued, and is never dropped.
      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].kind !== 'release') queue.splice(i, 1)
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
      // Queued reports are moot once we are leaving; settle any queued
      // release waiters so nobody hangs on a job that will never dispatch.
      for (const job of queue.splice(0)) {
        if (job.kind === 'release') job.done()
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
