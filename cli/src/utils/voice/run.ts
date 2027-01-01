import { spawnSync } from 'node:child_process'

export type RunResult = {
  ok: boolean
  missing: boolean
  status: number | null
  stdout: string
  stderr: string
}

export function runCommand(
  command: string,
  args: string[],
  options: { input?: string; timeoutMs?: number } = {},
): RunResult {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    input: options.input,
    timeout: options.timeoutMs,
    windowsHide: true,
  })
  const error = result.error as NodeJS.ErrnoException | undefined
  return {
    ok: result.status === 0 && !error,
    missing: error?.code === 'ENOENT',
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? (error ? error.message : ''),
  }
}

export function commandExists(command: string): boolean {
  const probe = process.platform === 'win32' ? 'where' : 'which'
  return runCommand(probe, [command]).ok
}

export function firstAvailable(commands: string[]): string | undefined {
  return commands.find((command) => commandExists(command))
}
