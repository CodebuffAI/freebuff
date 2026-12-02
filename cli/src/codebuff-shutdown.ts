import { spawn } from 'child_process'
import path from 'path'
import readline from 'readline'

import { getCliEnv } from './utils/env'

import type { CliEnv } from './types/env'

// Codebuff shut down on 2026-12-01. The last Codebuff release keeps only this
// entry path: it never calls a Codebuff endpoint, and sends users to Freebuff.

export const CODEBUFF_SHUTDOWN_NOTICE =
  'Codebuff has shut down. Freebuff is the free replacement: https://freebuff.com'

const INSTALL_HINT =
  'Install Freebuff with: npm install -g freebuff\nThen run: freebuff\n'

// The release smoke test (cli/scripts/smoke-binary.ts) still needs the full
// CLI for these probes.
const RELEASE_SMOKE_FLAGS = new Set([
  '--smoke-tree-sitter',
  '--smoke-api-url',
  '--smoke-terminal-broker',
])

/**
 * True for a compiled Codebuff (or codecane) binary. A Freebuff build and a
 * source run (`bun dev`, tests) keep the full CLI.
 */
export function isCodebuffShutdown(
  argv: string[],
  env: Pick<CliEnv, 'FREEBUFF_MODE' | 'CODEBUFF_IS_BINARY'> = getCliEnv(),
): boolean {
  return (
    env.FREEBUFF_MODE !== 'true' &&
    env.CODEBUFF_IS_BINARY === 'true' &&
    !argv.slice(2).some((arg) => RELEASE_SMOKE_FLAGS.has(arg))
  )
}

export type ShutdownIo = {
  argv: string[]
  cwd: string
  interactive: boolean
  version: string
  write: (text: string) => void
  ask: (question: string) => Promise<string>
  /** Resolves to Freebuff's exit code, or the error that kept it from starting. */
  startFreebuff: (cwd: string) => Promise<number | Error>
}

/** Prints the notice, offers to start Freebuff, and returns the exit code. */
export async function runCodebuffShutdown(
  overrides: Partial<ShutdownIo> = {},
): Promise<number> {
  const io: ShutdownIo = {
    argv: process.argv,
    cwd: process.cwd(),
    interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
    version: getCliEnv().CODEBUFF_CLI_VERSION ?? 'dev',
    write: (text) => process.stdout.write(text),
    ask: askOnTerminal,
    startFreebuff: startFreebuffWithNpx,
    ...overrides,
  }
  const args = io.argv.slice(2)

  if (args.includes('--version') || args.includes('-v')) {
    io.write(`${io.version}\n`)
    return 0
  }

  io.write(`\n${CODEBUFF_SHUTDOWN_NOTICE}\n\n`)
  if (!io.interactive) {
    io.write(INSTALL_HINT)
    return 1
  }

  const answer = (
    await io.ask('Start Freebuff now? This runs `npx freebuff@latest`. [Y/n] ')
  )
    .trim()
    .toLowerCase()
  if (answer !== '' && answer !== 'y' && answer !== 'yes') {
    io.write(INSTALL_HINT)
    return 0
  }

  // Freebuff rejects Codebuff's prompt and mode arguments, so only the
  // working directory carries over.
  const result = await io.startFreebuff(resolveCwd(args, io.cwd))
  if (result instanceof Error) {
    io.write(`Could not start Freebuff (${result.message}).\n${INSTALL_HINT}`)
    return 1
  }
  return result
}

function resolveCwd(args: string[], cwd: string): string {
  const flagIndex = args.indexOf('--cwd')
  const value =
    flagIndex === -1
      ? args.find((arg) => arg.startsWith('--cwd='))?.slice('--cwd='.length)
      : args[flagIndex + 1]
  return value ? path.resolve(cwd, value) : cwd
}

function askOnTerminal(question: string): Promise<string> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  })
  return new Promise((resolve) => {
    // Ctrl+C or Ctrl+D at the prompt declines.
    rl.once('SIGINT', () => rl.close())
    rl.once('close', () => resolve('n'))
    rl.question(question, (answer) => {
      resolve(answer)
      rl.close()
    })
  })
}

function startFreebuffWithNpx(cwd: string): Promise<number | Error> {
  return new Promise((resolve) => {
    // Freebuff owns Ctrl+C while it runs; this process waits for its exit.
    const ignoreSigint = () => {}
    process.on('SIGINT', ignoreSigint)
    const finish = (result: number | Error) => {
      process.off('SIGINT', ignoreSigint)
      resolve(result)
    }
    // Fixed arguments only, so the Windows shell (needed for npx.cmd) never
    // sees user input.
    const child = spawn('npx', ['--yes', 'freebuff@latest'], {
      cwd,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    })
    child.once('error', finish)
    child.once('exit', (code, signal) => finish(signal ? 1 : (code ?? 1)))
  })
}
