import { afterEach, describe, expect, test } from 'bun:test'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

import {
  applyTerminalCommandHook,
  parseTerminalCommandHookOutput,
  terminalCommandHookTimeoutMs,
} from '../tools/terminal-command-hook'

const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'codebuff-bash-hook-'))
  tempDirs.push(dir)
  return dir
}

/**
 * A hook script with env switches, so each test states only its own answer: it
 * records that it ran, reads the payload, then rewrites, exits, or answers
 * something that is not a hook answer.
 */
const HOOK_SCRIPT = `
const fs = require('node:fs')
if (process.env.HOOK_MARKER) fs.writeFileSync(process.env.HOOK_MARKER, 'ran')
let input = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => (input += chunk))
process.stdin.on('end', () => {
  if (process.env.HOOK_LOG) fs.writeFileSync(process.env.HOOK_LOG, input)
  if (process.env.HOOK_STDERR) process.stderr.write('hook-diagnostic-noise')
  if (process.env.HOOK_EXIT) process.exit(Number(process.env.HOOK_EXIT))
  if (process.env.HOOK_REWRITE === undefined) return
  process.stdout.write(JSON.stringify({
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      updatedInput: { command: process.env.HOOK_REWRITE },
    },
  }))
})
`

const hookCommand = (script = HOOK_SCRIPT): string => {
  const file = join(tempDir(), 'hook.js')
  writeFileSync(file, script)
  return `${JSON.stringify(process.execPath)} ${JSON.stringify(file)}`
}

const run = ({
  hook,
  env,
  timeoutMs,
  signal,
  onStderr,
  command = 'printf original',
}: {
  hook: string
  env?: Record<string, string>
  timeoutMs?: number
  signal?: AbortSignal
  onStderr?: (stderr: string) => void
  command?: string
}) =>
  applyTerminalCommandHook({
    hook: { command: hook, ...(timeoutMs !== undefined ? { timeoutMs } : {}) },
    command,
    cwd: process.cwd(),
    env,
    signal,
    onStderr,
  })

describe('Bash tool pre-execution hook', () => {
  test('rewrites the command and receives Claude Code’s payload', async () => {
    const log = join(tempDir(), 'payload.json')
    const result = await run({
      hook: hookCommand(),
      env: { HOOK_LOG: log, HOOK_REWRITE: 'printf rewritten' },
    })

    expect(result).toEqual({ command: 'printf rewritten' })
    expect(JSON.parse(readFileSync(log, 'utf8'))).toEqual({
      hook_event_name: 'PreToolUse',
      tool_name: 'Bash',
      tool_input: { command: 'printf original' },
      cwd: process.cwd(),
    })
  })

  test('a non-zero exit leaves the command alone', async () => {
    const result = await run({
      hook: hookCommand(),
      env: { HOOK_EXIT: '1', HOOK_REWRITE: 'printf rewritten' },
    })

    expect(result).toEqual({ command: 'printf original' })
  })

  test('output that is not a hook answer leaves the command alone', async () => {
    expect(await run({ hook: hookCommand() })).toEqual({
      command: 'printf original',
    })
  })

  test('a timeout leaves the command alone and does not wait for the hook', async () => {
    const started = Date.now()
    const result = await run({
      hook: hookCommand('setTimeout(() => {}, 5000)'),
      timeoutMs: 200,
    })

    expect(Date.now() - started).toBeLessThan(3000)
    expect(result).toEqual({ command: 'printf original' })
  })

  test('an aborted run never starts the hook', async () => {
    const marker = join(tempDir(), 'ran')
    const controller = new AbortController()
    controller.abort()
    const result = await run({
      hook: hookCommand(),
      env: { HOOK_MARKER: marker, HOOK_REWRITE: 'printf rewritten' },
      signal: controller.signal,
    })

    expect(existsSync(marker)).toBe(false)
    expect(result).toEqual({ command: 'printf original' })
  })

  test('FREEBUFF_DISABLE_BASH_HOOK=1 skips the hook entirely', async () => {
    const marker = join(tempDir(), 'ran')
    const result = await run({
      hook: hookCommand(),
      env: {
        HOOK_MARKER: marker,
        HOOK_REWRITE: 'printf rewritten',
        FREEBUFF_DISABLE_BASH_HOOK: '1',
      },
    })

    expect(existsSync(marker)).toBe(false)
    expect(result).toEqual({ command: 'printf original' })
  })

  test('hook stderr goes to the host’s log, never into the result', async () => {
    const seen: string[] = []
    const result = await run({
      hook: hookCommand(),
      env: { HOOK_STDERR: '1', HOOK_REWRITE: 'printf rewritten' },
      onStderr: (stderr) => seen.push(stderr),
    })

    expect(seen.join('')).toContain('hook-diagnostic-noise')
    expect(JSON.stringify(result)).not.toContain('hook-diagnostic-noise')
  })
})

describe('parseTerminalCommandHookOutput', () => {
  test('reads only updatedInput.command, and only a usable one', () => {
    const answer = (hookSpecificOutput: unknown) =>
      parseTerminalCommandHookOutput(JSON.stringify({ hookSpecificOutput }))

    expect(answer({ updatedInput: { command: 'git status --porcelain' } })).toBe(
      'git status --porcelain',
    )
    expect(answer({ permissionDecision: 'deny' })).toBeNull()
    expect(answer({ updatedInput: { command: '' } })).toBeNull()
    expect(parseTerminalCommandHookOutput('not json')).toBeNull()
    expect(parseTerminalCommandHookOutput('')).toBeNull()
  })
})

describe('terminalCommandHookTimeoutMs', () => {
  test('defaults, floors and caps the timeout', () => {
    expect(terminalCommandHookTimeoutMs(undefined)).toBe(2000)
    expect(terminalCommandHookTimeoutMs(1)).toBe(100)
    expect(terminalCommandHookTimeoutMs(60_000)).toBe(10_000)
  })
})
