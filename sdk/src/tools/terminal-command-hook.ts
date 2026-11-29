import { spawn } from 'child_process'
import * as os from 'os'

import { getSystemProcessEnv } from '../env'

/**
 * An opt-in Bash-tool pre-execution hook: the user's own program, run on their
 * computer before a command the model asked for, that may answer with the
 * command to run instead.
 *
 * It speaks Claude Code's `PreToolUse` rewrite contract
 * (`hookSpecificOutput.updatedInput.command`) rather than inventing one, so a
 * hook already written for that ecosystem works unchanged. The host decides
 * whether a hook exists at all: the SDK never reads a hooks file, so a
 * repository cannot turn one on by adding a file to it.
 */
export type TerminalCommandHook = {
  /** Shell command run before each Bash tool call; the payload arrives on stdin. */
  command: string
  /** Hard limit in milliseconds: 2000 by default, never more than 10000. */
  timeoutMs?: number
}

/** How long a hook may run when its config names no timeout. */
export const TERMINAL_COMMAND_HOOK_TIMEOUT_MS = 2_000
/** A longer configured timeout is cut to this: the hook fronts every command. */
export const TERMINAL_COMMAND_HOOK_TIMEOUT_MAX_MS = 10_000
/** Set to `1` in the environment to skip the hook for every command. */
export const TERMINAL_COMMAND_HOOK_DISABLE_ENV = 'FREEBUFF_DISABLE_BASH_HOOK'

/** A hook's stdout is one JSON object; more than this is not an answer. */
const STDOUT_LIMIT = 64 * 1024
/** The most hook stderr is kept for diagnostics. It never reaches the model. */
const STDERR_LIMIT = 4 * 1024
/** A rewritten command longer than this is refused: no wrapper needs one. */
const COMMAND_LIMIT = 100_000

/** `timeoutMs` as it is applied: defaulted, at least 100 ms, cut to the cap. */
export function terminalCommandHookTimeoutMs(timeoutMs?: number): number {
  if (timeoutMs === undefined || !Number.isFinite(timeoutMs)) {
    return TERMINAL_COMMAND_HOOK_TIMEOUT_MS
  }
  return Math.min(
    Math.max(Math.round(timeoutMs), 100),
    TERMINAL_COMMAND_HOOK_TIMEOUT_MAX_MS,
  )
}

/**
 * The command a hook's stdout asks to run instead, or null for any other answer.
 * Only Claude Code's rewrite field counts: a permission decision or anything
 * else leaves the command as the model wrote it.
 */
export function parseTerminalCommandHookOutput(stdout: string): string | null {
  const text = stdout.trim()
  if (!text) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return null
  }
  const command = (
    parsed as {
      hookSpecificOutput?: { updatedInput?: { command?: unknown } }
    } | null
  )?.hookSpecificOutput?.updatedInput?.command
  if (typeof command !== 'string') return null
  if (command.trim() === '' || command.length > COMMAND_LIMIT) return null
  return command
}

export type TerminalCommandHookResult = {
  /** The command to run: the hook's rewrite, or the original. */
  command: string
  /** Bounded hook stderr, for the host's own diagnostics. Never model context. */
  stderr?: string
}

/**
 * Run a Bash tool's pre-execution hook and return the command to execute.
 *
 * Every failure -- a refused spawn, a timeout, a non-zero exit, malformed
 * output, an unusable rewrite or an abort -- returns the original command, so a
 * broken hook can never block or fail the tool. The payload is Claude Code's
 * shape: `{"tool_name":"Bash","tool_input":{"command":"..."},"cwd":"..."}`.
 */
export async function applyTerminalCommandHook({
  hook,
  command,
  cwd,
  env,
  signal,
  onStderr,
}: {
  hook: TerminalCommandHook
  command: string
  cwd: string
  env?: Record<string, string | undefined>
  signal?: AbortSignal
  /** Hook stderr, for the host's log only. Must not throw. */
  onStderr?: (stderr: string) => void
}): Promise<TerminalCommandHookResult> {
  const unchanged: TerminalCommandHookResult = { command }
  if (!hook.command.trim()) return unchanged

  const hookEnv = { ...getSystemProcessEnv(), ...env }
  if (hookEnv[TERMINAL_COMMAND_HOOK_DISABLE_ENV] === '1') return unchanged
  if (signal?.aborted) return unchanged

  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn> | undefined
    let settled = false
    let stdout = ''
    let stdoutOverflow = false
    let stderr = ''
    let timer: NodeJS.Timeout | undefined

    const settle = (result: TerminalCommandHookResult) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      if (stderr) {
        try {
          onStderr?.(stderr)
        } catch {
          // Diagnostics never change a command's result.
        }
      }
      resolve(result)
    }
    const stopHook = () => {
      if (!child?.pid) return
      try {
        // Own process group on POSIX, so the hook's children die with it too.
        if (os.platform() === 'win32') child.kill('SIGKILL')
        else process.kill(-child.pid, 'SIGKILL')
      } catch {
        // Already gone; the answer is unchanged either way.
      }
    }
    const onAbort = () => {
      stopHook()
      settle(unchanged)
    }

    try {
      child = spawn(hook.command, {
        cwd,
        env: hookEnv,
        // The hook is a shell command like the tool's own: `python3 ~/hook.py`
        // or `my-compressor pretooluse`, with whatever quoting the user wrote.
        shell: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        detached: os.platform() !== 'win32',
        windowsHide: true,
      })
    } catch {
      resolve(unchanged)
      return
    }

    timer = setTimeout(() => {
      stopHook()
      settle(unchanged)
    }, terminalCommandHookTimeoutMs(hook.timeoutMs))
    timer.unref?.()
    signal?.addEventListener('abort', onAbort, { once: true })

    child.stdout?.on('data', (data: Buffer) => {
      if (stdoutOverflow) return
      stdout += data.toString()
      if (stdout.length > STDOUT_LIMIT) {
        stdoutOverflow = true
        stdout = ''
      }
    })
    child.stderr?.on('data', (data: Buffer) => {
      if (stderr.length < STDERR_LIMIT) {
        stderr = (stderr + data.toString()).slice(0, STDERR_LIMIT)
      }
    })
    // A hook may exit without reading stdin; that EPIPE is its own business.
    child.stdin?.on('error', () => {})
    child.once('error', () => settle(unchanged))
    child.once('close', (code) => {
      // Only a rewritable answer counts: exit 0 plus updatedInput.command.
      const rewritten =
        code === 0 && !stdoutOverflow
          ? parseTerminalCommandHookOutput(stdout)
          : null
      settle(rewritten === null ? unchanged : { command: rewritten })
    })

    child.stdin?.end(
      JSON.stringify({
        hook_event_name: 'PreToolUse',
        tool_name: 'Bash',
        tool_input: { command },
        cwd,
      }),
    )
  })
}
