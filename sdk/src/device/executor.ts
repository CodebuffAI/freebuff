/**
 * Answers Cloud's device operations for one folder, so a Freebuff turn that
 * Cloud runs can use this computer's files and terminal
 * (docs/desktop/device-execution.md). The CLI's executor: only what a Freebuff
 * agent turn sends (`manifest`, `tool`, `exec`, `receipt`), with the SDK's own
 * tool adapters, as the CLI's local loop runs them. Anything else is refused,
 * and the registration advertises none of it.
 *
 * A BACKGROUND command runs as in the local loop: its result names its log
 * files and PID, which the agent reads and stops with later terminal calls. It
 * lives until `close()` (or the process exits), not until its operation ends.
 *
 * The journal rule is Desktop's (freebuff-desktop/.../device-executor.ts): a
 * changing step writes its `.started` marker BEFORE any side effect, and its
 * result after. A crash between the two is unknown, never replayed; a
 * redelivered operation with the same request answers the saved result.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { mkdir, open, opendir, readFile, realpath, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

import {
  DEVICE_EXEC_FRAME_BYTES,
  deviceRequest,
  deviceResult,
  type DeviceOperation,
  type DeviceResult,
  type DeviceToolScope,
} from '@codebuff/common/desktop-cloud/device-execution'
import {
  refusedUserFolderDelete,
  userFolderDeleteRefusal,
} from '@codebuff/common/desktop-cloud/user-folder-delete'

import { getSystemProcessEnv } from '../env'
import { getBundledRgPath } from '../native/ripgrep'
import { applyPatchTool } from '../tools/apply-patch'
import { changeFile } from '../tools/change-file'
import { codeSearch } from '../tools/code-search'
import { glob } from '../tools/glob'
import { listDirectory } from '../tools/list-directory'
import { getFiles, getImageFile } from '../tools/read-files'
import {
  getActiveTerminalCommandProcesses,
  killProcessGroup,
  runTerminalCommand,
} from '../tools/run-terminal-command'
import { findWindowsBash } from '../tools/windows-bash'

/** How long a result answers a reconnect that lost it; its `.started` marker stays. */
const RECEIPT_MS = 10 * 60_000
/** How long a `.started` marker refuses its operation id (Desktop's TOMBSTONE_MS). */
const TOMBSTONE_MS = 35 * 24 * 60 * 60_000
const PRUNE_MS = 60 * 60_000

/** Tools that change nothing: answered without a journal entry. */
const READ_TOOLS = new Set(['read_image', 'read_files', 'list_directory', 'glob', 'code_search'])
const PLAN_MODE_REFUSAL = 'Plan mode cannot change files. Present the plan instead.'

export type DeviceExecutor = Awaited<ReturnType<typeof createDeviceExecutor>>

export async function createDeviceExecutor(params: {
  root: string
  /** A private directory for this folder's receipts. */
  journal: string
}) {
  const cwd = await realpath(params.root)
  const folder = await stat(cwd)
  if (!folder.isDirectory()) throw new Error('Device execution requires a directory')
  await mkdir(params.journal, { recursive: true, mode: 0o700 })
  /** By `session:binding:operation`; a scope-less `exec` has no workspace. */
  const running = new Map<string, { digest: string; result: Promise<DeviceResult>; workspaceId?: string }>()
  /** Each chat's BACKGROUND commands, by PID. */
  const background = new Map<string, Set<number>>()
  const lifetime = new AbortController()
  let prunedAt = 0

  /** Nothing of this chat can still change files: Cloud may move it off this computer (web transfer.ts). */
  function settled(workspaceId: string, self: string) {
    const live = new Set(getActiveTerminalCommandProcesses().map(process => process.pid))
    const pids = background.get(workspaceId)
    for (const pid of pids ?? []) if (!live.has(pid)) pids!.delete(pid)
    return (
      !pids?.size &&
      ![...running].some(([key, work]) => key !== self && (!work.workspaceId || work.workspaceId === workspaceId))
    )
  }

  /** Old receipts and markers go; bounded by age, not count, as Desktop's are. */
  async function prune() {
    if (Date.now() - prunedAt < PRUNE_MS) return
    prunedAt = Date.now()
    for await (const file of await opendir(params.journal)) {
      if (!file.isFile() || !/^[a-f0-9]{64}\.(started|json|json\.tmp)$/.test(file.name)) continue
      const path = join(params.journal, file.name)
      const info = await stat(path).catch(() => null)
      const maxAge = file.name.endsWith('.started') ? TOMBSTONE_MS : RECEIPT_MS
      if (info && info.mtimeMs < Date.now() - maxAge) await rm(path, { force: true }).catch(() => {})
    }
  }

  function guardDelete(command: string, commandCwd: string) {
    let refusal: string | null = null
    try {
      const found = refusedUserFolderDelete(command, {
        platform: process.platform,
        cwd: commandCwd,
        home: homedir(),
        env: getSystemProcessEnv(),
      })
      refusal = found
        ? userFolderDeleteRefusal(found, { platform: process.platform, projectRoot: cwd })
        : null
    } catch {
      return // The guard failed; the command goes through, as on Desktop.
    }
    if (refusal) throw new Error(refusal)
  }

  async function tool(
    name: string,
    input: Record<string, any>,
    scope: DeviceToolScope,
    signal: AbortSignal,
  ): Promise<unknown> {
    const mode = scope.mode
    switch (name) {
      case 'end_turn':
        return [{ type: 'json', value: { message: 'Turn ended.' } }]
      case 'run_file_change_hooks':
        return [{ type: 'json', value: { message: 'File change hooks are not supported in the CLI' } }]
      case 'read_image':
        return getImageFile({ filePath: String(input.filePath), cwd, fs })
      case 'read_files':
        return getFiles({
          ...input,
          filePaths: input.filePaths,
          cwd,
          fs,
          limitContent: !input.fullContent,
          enforceEnvPolicy: true,
        })
      case 'list_directory':
        return listDirectory({ directoryPath: input.path, projectPath: cwd, fs })
      case 'glob':
        return glob({
          pattern: input.pattern,
          cwd: input.cwd,
          projectPath: cwd,
          maxResults: input.max_results,
          fs,
          useRipgrep: true,
          signal,
        })
      case 'code_search':
        return codeSearch({ ...input, projectPath: cwd, maxResults: input.max_results, signal } as Parameters<typeof codeSearch>[0])
      case 'write_file':
      case 'str_replace':
        if (mode === 'plan') throw new Error(PLAN_MODE_REFUSAL)
        return changeFile({ parameters: input, cwd, fs })
      case 'apply_patch':
        if (mode === 'plan') throw new Error(PLAN_MODE_REFUSAL)
        return applyPatchTool({ parameters: input, cwd, fs })
      case 'run_terminal_command': {
        if (typeof input.command !== 'string') throw new Error('Command is required')
        const commandCwd = resolve(cwd, input.cwd ?? '.')
        guardDelete(input.command, commandCwd)
        const backgrounded = input.process_type === 'BACKGROUND'
        const output = await runTerminalCommand({
          command: input.command,
          cwd: commandCwd,
          process_type: backgrounded ? 'BACKGROUND' : 'SYNC',
          timeout_seconds: Math.min(300, Math.max(0, Number(input.timeout_seconds ?? 30))),
          env: getSystemProcessEnv(),
          // The operation's signal ends with its deadline; a background command outlives it.
          signal: backgrounded ? lifetime.signal : signal,
        })
        const pid = (output[0]?.value as { processId?: unknown } | undefined)?.processId
        if (backgrounded && typeof pid === 'number') {
          const pids = background.get(scope.workspaceId) ?? new Set<number>()
          background.set(scope.workspaceId, pids.add(pid))
        }
        return output
      }
      default:
        throw new Error('Tool is unavailable for this device turn')
    }
  }

  async function answer(op: DeviceOperation, signal: AbortSignal): Promise<DeviceResult> {
    const request = deviceRequest.parse(op.request)
    if (request.method === 'manifest') return { kind: 'value', value: [] }
    if (request.method === 'receipt') {
      const key = journalKey(op.sessionId, op.bindingId, request.operationId)
      const started = await readFile(join(params.journal, key + '.started'), 'utf8').catch(() => null)
      if (!started) return { kind: 'value', value: { state: 'missing' } }
      if (started !== request.digest) throw new Error('Receipt digest mismatch')
      const saved = await readFile(join(params.journal, key + '.json'), 'utf8').then(
        text => deviceResult.parse(JSON.parse(text)),
        () => null,
      )
      const done = settled(request.scope.workspaceId, `${op.sessionId}:${op.bindingId}:${op.id}`)
      return {
        kind: 'value',
        value: saved
          ? { state: 'completed', result: saved, settled: done }
          : { settled: done, state: running.has(`${op.sessionId}:${op.bindingId}:${request.operationId}`) ? 'running' : 'unknown' },
      }
    }
    if (request.method === 'tool' && READ_TOOLS.has(request.name)) {
      try {
        return { kind: 'value', value: await tool(request.name, inputOf(request.input), request.scope, signal) }
      } catch (error) {
        signal.throwIfAborted()
        return toolError(error)
      }
    }
    if (request.method !== 'tool' && request.method !== 'exec') return { kind: 'error', code: 'refused' }
    await prune()
    const current = await stat(cwd)
    if (current.dev !== folder.dev || current.ino !== folder.ino) throw new Error('Device folder was replaced')
    return journaled(op, request, signal)
  }

  async function journaled(
    op: DeviceOperation,
    request: Extract<ReturnType<typeof deviceRequest.parse>, { method: 'tool' | 'exec' }>,
    signal: AbortSignal,
  ): Promise<DeviceResult> {
    const key = journalKey(op.sessionId, op.bindingId, op.id)
    const digest = sha256(JSON.stringify(request))
    const started = join(params.journal, key + '.started')
    const receipt = join(params.journal, key + '.json')
    try {
      const file = await open(started, 'wx', 0o600)
      try {
        await file.writeFile(digest)
        await file.sync()
      } finally {
        await file.close()
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if ((await readFile(started, 'utf8')) !== digest) throw new Error('Operation ID reused')
      // A missing receipt fails closed: the step may have run, so it is never run again.
      return deviceResult.parse(JSON.parse(await readFile(receipt, 'utf8')))
    }
    signal.throwIfAborted()
    let result: DeviceResult
    try {
      result =
        request.method === 'exec'
          ? await execCommand(cwd, request.command, request.outputLimit, signal)
          : { kind: 'value', value: await tool(request.name, inputOf(request.input), request.scope, signal) }
    } catch (error) {
      // Cancellation can interrupt a side effect: leave only the started marker.
      if (signal.aborted || request.method === 'exec') throw error
      result = toolError(error)
    }
    signal.throwIfAborted()
    const encoded = JSON.stringify(result)
    if (Buffer.byteLength(encoded) > DEVICE_EXEC_FRAME_BYTES)
      throw new Error('Device result exceeds transport limit; outcome must be reconciled')
    const file = await open(receipt + '.tmp', 'wx', 0o600)
    try {
      await file.writeFile(encoded)
      await file.sync()
    } finally {
      await file.close()
    }
    await rename(receipt + '.tmp', receipt)
    return result
  }

  return {
    context: {
      platform: process.platform as 'darwin' | 'linux' | 'win32',
      nativeTools: true as const,
      cwd,
      rg: getBundledRgPath(),
    },
    /** One operation; a redelivery of a running one shares its answer. */
    execute(op: DeviceOperation, signal: AbortSignal): Promise<DeviceResult> {
      const key = `${op.sessionId}:${op.bindingId}:${op.id}`
      const digest = sha256(JSON.stringify(op.request))
      const pending = running.get(key)
      if (pending)
        return pending.digest === digest ? pending.result : Promise.reject(new Error('Operation ID reused'))
      if (op.expiresAt <= Date.now()) return Promise.reject(new Error('Device operation expired'))
      const result = answer(op, signal).finally(() => running.delete(key))
      running.set(key, { digest, result, workspaceId: 'scope' in op.request ? op.request.scope.workspaceId : undefined })
      return result
    },
    /** Stops the BACKGROUND commands this executor started. */
    close() {
      lifetime.abort()
    },
  }
}

function journalKey(sessionId: string, bindingId: string, operationId: string) {
  return sha256(`${sessionId}:${bindingId}:${operationId}`)
}

function sha256(text: string) {
  return createHash('sha256').update(text).digest('hex')
}

function inputOf(input: unknown): Record<string, any> {
  return input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, any>) : {}
}

function toolError(error: unknown): DeviceResult {
  return {
    kind: 'tool_error',
    message: (error instanceof Error ? error.message : 'Device tool failed').slice(0, 4000),
  }
}

/** Cloud's own commands (read-only git, attachment writes): bash, output capped, killed on abort. */
function execCommand(cwd: string, command: string, limit: number, signal: AbortSignal): Promise<DeviceResult> {
  signal.throwIfAborted()
  const shell = process.platform === 'win32' ? findWindowsBash(getSystemProcessEnv()) : '/bin/bash'
  if (!shell)
    return Promise.resolve({ kind: 'exec', stdout: '', stderr: 'Git Bash was not found on this computer', statusCode: 127 })
  return new Promise((resolvePromise, reject) => {
    const child = spawn(shell, ['--noprofile', '--norc', '-c', '--', command], {
      cwd,
      env: getSystemProcessEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      // As the terminal tool spawns its shell: no console window flashes up on Windows.
      windowsHide: true,
    })
    // The whole tree: on Windows, killing Git Bash alone left what it started running.
    const kill = () => killProcessGroup(child, 'SIGKILL')
    let size = 0
    let exceeded = false
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    const collect = (target: Buffer[], data: Buffer) => {
      size += data.length
      if (size > limit) {
        exceeded = true
        kill()
        return
      }
      target.push(data)
    }
    signal.addEventListener('abort', kill, { once: true })
    child.stdout!.on('data', data => collect(stdout, data))
    child.stderr!.on('data', data => collect(stderr, data))
    child.on('error', error => {
      signal.removeEventListener('abort', kill)
      // A failed spawn changed nothing; anything later is uncertain.
      if (!signal.aborted && !child.pid)
        resolvePromise({ kind: 'exec', stdout: '', stderr: error.message.slice(0, 4000), statusCode: 127 })
      else reject(error)
    })
    child.on('close', code => {
      signal.removeEventListener('abort', kill)
      if (signal.aborted || exceeded) {
        reject(new Error('Device command interrupted; changes may already have occurred'))
        return
      }
      resolvePromise({
        kind: 'exec',
        stdout: Buffer.concat(stdout).toString('utf8'),
        stderr: Buffer.concat(stderr).toString('utf8'),
        statusCode: code ?? 1,
      })
    })
  })
}
