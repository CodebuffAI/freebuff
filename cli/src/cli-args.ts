import { createRequire } from 'module'

import { Argument, Command } from 'commander'

import { getCliEnv } from './utils/env'

const require = createRequire(import.meta.url)

export type ParsedArgs = {
  command?: string
  continue: boolean
  continueId?: string | null
  cwd?: string
  /** Send this prompt once after the chat mounts. */
  prompt?: string
  /** Run without the TUI, print the answer to stdout, then exit. */
  print: boolean
  /** Load repository `.agents` content without the trust prompt (CI opt-in). */
  trustAgents: boolean
}

export function loadPackageVersion(): string {
  const env = getCliEnv()
  if (env.CODEBUFF_CLI_VERSION) {
    return env.CODEBUFF_CLI_VERSION
  }

  try {
    const pkg = require('../package.json') as { version?: string }
    if (pkg.version) {
      return pkg.version
    }
  } catch {
    // Continue to dev fallback
  }

  return 'dev'
}

export function parseArgs({
  argv = process.argv,
  version = loadPackageVersion(),
}: {
  argv?: string[]
  version?: string
} = {}): ParsedArgs {
  const program = new Command()

  program
    .name('freebuff')
    .description('Freebuff - Free AI coding assistant')
    .version(version, '-v, --version', 'Print the CLI version')
    .option(
      '--continue [conversation-id]',
      'Continue from a previous conversation (optionally specify a conversation id)',
    )
    .option(
      '--cwd <directory>',
      'Set the working directory (default: current directory)',
    )
    .option(
      '--prompt <text>',
      'Send this prompt once after the chat opens',
    )
    .option(
      '--print',
      'Run without the TUI, print the answer to stdout, then exit (requires --prompt)',
    )
    .option(
      '--trust-agents',
      "Load this repository's .agents files and mcp.json without asking (for CI)",
    )
    .addArgument(
      new Argument('[command]', 'Command to run: login, doctor, or /import to review your local setup').choices(['login', 'doctor', '/import']),
    )
    .helpOption('-h, --help', 'Show this help message')

  program.parse(argv)

  const options = program.opts()
  const args = program.args

  const continueFlag = options.continue
  const prompt =
    typeof options.prompt === 'string' ? options.prompt.trim() : undefined

  if (prompt !== undefined && prompt.length === 0) {
    throw new Error('--prompt requires a non-empty value.')
  }
  if (options.print && prompt === undefined) {
    throw new Error('--print requires --prompt.')
  }
  if (prompt !== undefined && continueFlag) {
    throw new Error('--prompt cannot be used with --continue.')
  }
  if (options.print && continueFlag) {
    throw new Error('--print cannot be used with --continue.')
  }
  if (args[0] && (prompt !== undefined || options.print)) {
    throw new Error('--prompt and --print cannot be used with a command.')
  }

  return {
    command: args[0],
    continue: Boolean(continueFlag),
    continueId:
      typeof continueFlag === 'string' && continueFlag.trim().length > 0
        ? continueFlag.trim()
        : null,
    cwd: options.cwd,
    prompt,
    print: Boolean(options.print),
    trustAgents: Boolean(options.trustAgents),
  }
}
