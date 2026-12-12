import { execFile } from 'child_process'
import { promisify } from 'util'

import { FREEBUFF_CLI_CATALOG_ROOT_AGENT_ID } from '@codebuff/common/constants/free-agents'
import { FREEBUFF_CLIENT_VERSION_HEADER } from '@codebuff/common/constants/freebuff-desktop-sessions'
import {
  getFreebuffServerAccessTier,
  getSubscriptionInfo,
} from '@codebuff/common/types/freebuff-session'
import { compiledFreebuffModelIdOfRow } from '@codebuff/common/util/freebuff-catalog-compiled-model'
import { CodebuffClient } from '@codebuff/sdk'

import { createBase3CliRoot } from '../../../agents/base3'
import { setProjectRoot } from '../project-files'
import { getFreebuffModelDirectory } from '../state/freebuff-catalog-store'
import {
  freebuffDefaultModelForSession,
  getFreebuffReasoningEffortForModel,
  getSelectedFreebuffModel,
  useFreebuffModelStore,
} from '../state/freebuff-model-store'
import { getAuthTokenDetails, loadStoredAuthToken } from '../utils/auth'
import { getCliEnv } from '../utils/env'
import { freebucksOf, freebucksPriceFor, freebucksRowIntent } from '../utils/freebucks'
import { getFreebuffCliAgentIdForSelection } from '../utils/freebuff-agent-selection'
import { freebuffCatalogCompletionHeaders } from '../utils/freebuff-device-key'
import {
  freebuffModelCatalogInitialLoad,
  noteFreebuffCatalogViewer,
  runWithFreebuffCatalogStaleRetry,
  startFreebuffModelCatalog,
} from '../utils/freebuff-model-catalog'
import { callFreebuffSession } from '../utils/freebuff-session-api'
import {
  freebuffSessionMetadata,
  newFreebuffCliInstanceId,
} from '../utils/freebuff-session-identity'

import { createGuardedFileSystem } from './worker-fs'
import { createPathPolicy, isPathAllowed } from './worker-policy'

import type { PathPolicy } from './worker-policy'
import type { FreebuffSessionServerResponse } from '@codebuff/common/types/freebuff-session'
import type { AgentOutput } from '@codebuff/common/types/session-state'
import type {
  AgentDefinition,
  CodebuffClientOptions,
  RunOptions,
  ToolName,
} from '@codebuff/sdk'

const execFileAsync = promisify(execFile)

const MISSING_CREDENTIALS_MESSAGE =
  'No Freebuff credentials found. Run `freebuff login` or set CODEBUFF_API_KEY before starting the MCP worker.'

/** Tools a worker may use. Writes are path-gated separately. */
const WORKER_SAFE_TOOLS: ToolName[] = [
  'read_files',
  'code_search',
  'glob',
  'list_directory',
  'write_file',
  'str_replace',
  'apply_patch',
  'think_deeply',
  'end_turn',
]

/**
 * Refused even when requested: they spawn more agents, ask a question nobody
 * can answer over stdio, or run an unbounded shell that would bypass the
 * target_files gate.
 */
const WORKER_BLOCKED_TOOLS = new Set<string>([
  'spawn_agents',
  'spawn_agent_inline',
  'ask_user',
  'run_terminal_command',
  'browser_logs',
  'generate_image',
  'render_ui',
  'gravity_index',
  'web_search',
  'read_url',
  'read_docs',
  'propose_write_file',
  'propose_str_replace',
  'write_todos',
  'create_plan',
  'cloud_plan_ready',
  'task_completed',
  'set_output',
  'suggest_followups',
  'add_message',
  'add_subgoal',
  'update_subgoal',
])

export type WorkerRequest = {
  task: string
  targetFiles: string[]
  allowedTools?: string[]
  maxSteps?: number
  cwd: string
}

export type WorkerProgressUpdate = {
  message: string
  progress: number
  total?: number
  level?: 'info' | 'warning' | 'error'
}

export type WorkerProgressCallback = (
  update: WorkerProgressUpdate,
) => void | Promise<void>

export type WorkerRunOptions = {
  signal?: AbortSignal
  onProgress?: WorkerProgressCallback
}

export type WorkerResult = {
  status: 'completed' | 'failed'
  message: string
  target_files: string[]
  tools: ToolName[]
  tool_calls: string[]
  ignored_tools: string[]
  policy_violations: string[]
  out_of_scope_changes: string[]
  duration_ms: number
}

const stderrLogger = {
  debug: () => {},
  info: () => {},
  warn: (...args: unknown[]) => console.error('[worker]', ...args),
  error: (...args: unknown[]) => console.error('[worker]', ...args),
}

function summarizeToolCall(
  toolName: string,
  input: Record<string, unknown>,
): string {
  const pathList = Array.isArray(input.paths)
    ? input.paths
    : Array.isArray(input.filePaths)
      ? input.filePaths
      : null
  const detail = pathList
    ? pathList.map(String).join(', ')
    : typeof input.path === 'string'
      ? input.path
      : typeof input.file_path === 'string'
        ? input.file_path
        : typeof input.pattern === 'string'
          ? input.pattern
          : ''
  if (!detail) return toolName
  const trimmed = detail.length > 100 ? `${detail.slice(0, 97)}...` : detail
  return `${toolName}: ${trimmed}`
}

let cachedClient: { cwd: string; apiKey: string; client: CodebuffClient } | null =
  null

function resolveTools(requested: string[] | undefined): {
  tools: ToolName[]
  ignored: string[]
} {
  if (!requested || requested.length === 0) {
    return { tools: [...WORKER_SAFE_TOOLS], ignored: [] }
  }

  const tools: ToolName[] = []
  const ignored: string[] = []
  for (const raw of requested) {
    const name = raw.trim()
    if (!name) continue
    if (WORKER_BLOCKED_TOOLS.has(name)) {
      ignored.push(`${name} (blocked in worker mode)`)
      continue
    }
    if (!WORKER_SAFE_TOOLS.includes(name as ToolName)) {
      ignored.push(`${name} (unknown tool)`)
      continue
    }
    if (!tools.includes(name as ToolName)) tools.push(name as ToolName)
  }
  return { tools, ignored }
}

function buildAgentDefinition(
  tools: ToolName[],
  modelSelection: string,
): { agent: AgentDefinition; resolvedModel?: string } {
  const row = getFreebuffModelDirectory().row(modelSelection)
  const compiledModelId = row
    ? compiledFreebuffModelIdOfRow(row)
    : modelSelection
  const root = row
    ? {
        ...createBase3CliRoot({
          model: row.handle,
          isFreebuff: true,
          noAskUser: true,
          noWeb: true,
          batching: false,
          modelLabel: row.displayName,
          compaction: row.compaction,
          compiledModelId,
        }),
        id: FREEBUFF_CLI_CATALOG_ROOT_AGENT_ID,
      }
    : {
        ...createBase3CliRoot({
          model: modelSelection,
          isFreebuff: true,
          noAskUser: true,
          noWeb: true,
          batching: false,
        }),
        id: getFreebuffCliAgentIdForSelection(modelSelection),
      }

  const instructionsPrompt = [
    root.instructionsPrompt,
    [
      'Do the task. Read only what you need, then edit the target files.',
      'Before major steps or edits, emit a brief one-line status update describing what you are doing.',
      'Do not run terminal commands, do not create files outside the target list,',
      'do not reformat unrelated code, and do not add features nobody asked for.',
      'If the task cannot be done inside the target files, stop and say why.',
    ].join('\n'),
  ]
    .filter(Boolean)
    .join('\n\n')

  return {
    agent: {
      ...(root as AgentDefinition),
      displayName: 'MCP worker',
      toolNames: tools,
      outputMode: 'last_message',
      includeMessageHistory: false,
      spawnableAgents: [],
      systemPrompt: [
        root.systemPrompt,
        '',
        '# MCP worker constraints',
        'You are a worker subagent driven by an orchestrating agent over MCP.',
        'You receive one atomic task and the exact files you may change.',
        'Work only inside the listed target files; other edits are refused and reported.',
        'You cannot ask questions and you cannot spawn other agents.',
        'Finish with a short report: what you changed per file, and anything you could not do.',
      ].join('\n'),
      instructionsPrompt,
    },
    ...(row && compiledModelId ? { resolvedModel: compiledModelId } : {}),
  }
}

function getClient(cwd: string, apiKey: string): CodebuffClient {
  if (cachedClient?.cwd === cwd && cachedClient.apiKey === apiKey) {
    return cachedClient.client
  }

  const version = getCliEnv().CODEBUFF_CLI_VERSION

  const client = new CodebuffClient({
    apiKey,
    cwd,
    includeHomeSkills: false,
    disableAgentRegistry: true,
    logger: stderrLogger,
    requestHeaders: async (request) => ({
      ...(version ? { [FREEBUFF_CLIENT_VERSION_HEADER]: version } : {}),
      ...(await freebuffCatalogCompletionHeaders(apiKey, request)),
    }),
  } satisfies CodebuffClientOptions)

  cachedClient = { cwd, apiKey, client }
  return client
}

function pickWorkerModel(probe: FreebuffSessionServerResponse): string {
  const directory = getFreebuffModelDirectory()
  const selected = getSelectedFreebuffModel()
  const { hasExplicitPick } = useFreebuffModelStore.getState()
  const accessTier = getFreebuffServerAccessTier(probe)
  const freebucks = freebucksOf(probe)
  const hasPaidSubscription = Boolean(getSubscriptionInfo(probe)?.tierId)

  const primary = hasExplicitPick
    ? directory.resolveForAccessTier(selected, accessTier, hasPaidSubscription)
    : probe.status === 'none' || probe.status === 'active'
      ? freebuffDefaultModelForSession(probe)
      : directory.recommendedModelId(accessTier)

  const isAllowed = (id: string) =>
    !directory.planRequired(id, hasPaidSubscription, freebucks, accessTier) &&
    freebucksRowIntent(freebucks, id, undefined).kind === 'allow'

  if (isAllowed(primary)) return primary

  const openAllowed = directory
    .pickerModels(accessTier, hasPaidSubscription)
    .filter((model) => isAllowed(model.id))
  const zeroCost = openAllowed.find(
    (model) => freebucksRowIntent(freebucks, model.id, undefined).price === 0,
  )
  const priced = openAllowed.find(
    (model) => freebucksPriceFor(freebucks, model.id) !== undefined,
  )
  return zeroCost?.id ?? priced?.id ?? openAllowed[0]?.id ?? directory.fallbackModelId
}

function formatSessionFailure(session: FreebuffSessionServerResponse): string {
  switch (session.status) {
    case 'banned':
      return 'Freebuff account is suspended.'
    case 'country_blocked':
      return session.message || `Freebuff is unavailable in ${session.countryCode}.`
    case 'spend_limited':
      return session.message
    case 'model_unavailable':
      return session.availableHours
    case 'rate_limited':
      return 'Freebuff session limit reached for the selected model.'
    case 'ip_capped':
      return 'Too many active Freebuff sessions on this network.'
    case 'model_locked':
      return `Active Freebuff session is locked to ${session.currentModel}.`
    case 'purchase_in_use':
    case 'purchase_capacity':
    case 'premium_slot_taken':
      return `Freebuff concurrent session limit reached (${session.status}).`
    default:
      return `Freebuff session admission failed (status: ${session.status}).`
  }
}

function extractAssistantText(output: AgentOutput): string {
  if (output.type === 'error') return output.message

  const messages: unknown[] = Array.isArray(output.value) ? output.value : []
  const parts: string[] = []

  for (const message of messages) {
    const content = (message as { content?: unknown })?.content
    if (!Array.isArray(content)) continue
    for (const part of content) {
      const text = (part as { type?: string; text?: unknown })?.text
      if ((part as { type?: string })?.type === 'text' && typeof text === 'string') {
        parts.push(text)
      }
    }
  }

  return parts.join('').trim()
}

async function listChangedFiles(cwd: string): Promise<string[]> {
  try {
    const { stdout } = await execFileAsync('git', ['status', '--porcelain', '-z'], {
      cwd,
      maxBuffer: 10 * 1024 * 1024,
    })
    const files: string[] = []
    for (const entry of stdout.split('\0')) {
      if (entry.length < 4) continue
      const status = entry.slice(0, 2)
      if (status === '!!') continue
      files.push(entry.slice(3))
    }
    return files
  } catch {
    // Not a git checkout, or git is unavailable: nothing to reconcile.
    return []
  }
}

/** Local state this host writes itself, never a worker edit. */
const HOST_STATE_PREFIXES = ['.freebuff/', '.git/']

function outOfScopeChanges(policy: PathPolicy, changed: string[]): string[] {
  return changed.filter(
    (file) =>
      !HOST_STATE_PREFIXES.some((prefix) => file.startsWith(prefix)) &&
      !isPathAllowed(policy, file),
  )
}

export async function runWorkerTask(
  request: WorkerRequest,
  options: WorkerRunOptions = {},
): Promise<WorkerResult> {
  const startedAt = Date.now()
  const cwd = request.cwd
  const policy = createPathPolicy({ cwd, targetFiles: request.targetFiles })
  const { tools, ignored } = resolveTools(request.allowedTools)
  const maxSteps = Math.min(Math.max(request.maxSteps ?? 6, 1), 24)

  setProjectRoot(cwd)

  const toolCalls: string[] = []
  const guarded = createGuardedFileSystem({
    fs: await import('fs').then((m) => m.promises),
    policy,
  })

  let updateCount = 0
  let seenViolations = 0
  const emitProgress = (
    rawMessage: string,
    level: 'info' | 'warning' | 'error' = 'info',
  ) => {
    const cleaned = rawMessage.replace(/\s+/g, ' ').trim()
    if (!cleaned) return
    const message =
      cleaned.length > 220 ? `${cleaned.slice(0, 217)}...` : cleaned
    console.error('[worker]', message)
    if (!options.onProgress) return
    void Promise.resolve(
      options.onProgress({ message, progress: ++updateCount, level }),
    ).catch(() => {})
  }

  let status: 'completed' | 'failed' = 'failed'
  let message = ''

  let activeInstanceId: string | null = null
  let apiKey: string | undefined

  try {
    // The TUI loads this at startup; the MCP entry never renders, so without it
    // a keychain-stored token is invisible and every run fails as signed out.
    await loadStoredAuthToken()
    apiKey = getAuthTokenDetails().token
    if (!apiKey) {
      throw new Error(MISSING_CREDENTIALS_MESSAGE)
    }

    emitProgress('Loading Freebuff model catalog and starting session...')
    startFreebuffModelCatalog(apiKey)
    await freebuffModelCatalogInitialLoad(10_000)

    const client = getClient(cwd, apiKey)
    const claimId = newFreebuffCliInstanceId()
    const probe = await callFreebuffSession('GET', apiKey, {
      instanceId: claimId,
      multiSession: true,
      signal: options.signal,
    })
    noteFreebuffCatalogViewer(probe)
    if (probe.status === 'banned' || probe.status === 'country_blocked') {
      throw new Error(formatSessionFailure(probe))
    }

    let model = pickWorkerModel(probe)
    activeInstanceId = claimId
    let session = await callFreebuffSession('POST', apiKey, {
      instanceId: claimId,
      multiSession: true,
      model,
      signal: options.signal,
    })
    if (
      session.status === 'model_unavailable' &&
      !session.updateRequired &&
      !session.purchasesPaused &&
      !session.dailyLimitReached
    ) {
      model = getFreebuffModelDirectory().fallbackModelId
      session = await callFreebuffSession('POST', apiKey, {
        instanceId: claimId,
        multiSession: true,
        model,
        signal: options.signal,
      })
    }
    if (session.status !== 'active') {
      throw new Error(formatSessionFailure(session))
    }
    activeInstanceId = session.instanceId
    const modelLabel =
      getFreebuffModelDirectory().row(session.model)?.displayName ??
      session.model
    emitProgress(`Session active (${modelLabel}, limit ${maxSteps} steps)`)

    const prompt = [
      request.task,
      '',
      'Target files (you may only change these):',
      ...request.targetFiles.map((file) => `- ${file}`),
      '',
      `Hard limit: ${maxSteps} agent steps. Work atomically and report back.`,
    ].join('\n')
    const reasoningEffort = getFreebuffReasoningEffortForModel(session.model)
    const overrideAskUser: NonNullable<CodebuffClientOptions['overrideTools']> = {
      ask_user: async () => [
        {
          type: 'json',
          value: {
            skipped: true,
            reason:
              'This worker runs over MCP and cannot ask the user; proceed without asking.',
            answers: [],
          },
        },
      ],
    }

    let streamBuffer = ''
    const flushStreamLine = () => {
      if (streamBuffer.trim()) emitProgress(streamBuffer)
      streamBuffer = ''
    }

    // Typed against the SDK's real `run()` parameter (`RunOptions &
    // CodebuffClientOptions`, see sdk/src/run.ts). `fsSource` injects the file
    // system the edit tools write through, `rootOnlySpawning` blocks subagents,
    // and `overrideTools.ask_user` auto-skips a question. Annotating the object
    // makes a later SDK change fail `bun run typecheck` instead of drifting.
    const buildRunOptions = (): RunOptions & CodebuffClientOptions => {
      const { agent, resolvedModel } = buildAgentDefinition(tools, session.model)
      return {
        agent,
        prompt,
        cwd,
        costMode: 'free',
        skipSymbolIndex: true,
        maxAgentSteps: maxSteps,
        ...(resolvedModel ? { resolvedModel } : {}),
        extraCodebuffMetadata: {
          ...freebuffSessionMetadata(activeInstanceId!),
          ...(reasoningEffort
            ? { freebuff_reasoning_effort: reasoningEffort }
            : {}),
        },
        fsSource: guarded.fs,
        rootOnlySpawning: true,
        signal: options.signal,
        overrideTools: overrideAskUser,
        handleStreamChunk: (chunk) => {
          if (typeof chunk !== 'string') return
          streamBuffer += chunk
          let newlineAt = streamBuffer.indexOf('\n')
          while (newlineAt !== -1) {
            const line = streamBuffer.slice(0, newlineAt)
            streamBuffer = streamBuffer.slice(newlineAt + 1)
            if (line.trim()) emitProgress(line)
            newlineAt = streamBuffer.indexOf('\n')
          }
        },
        handleEvent: (event) => {
          if (event.type === 'tool_call') {
            flushStreamLine()
            toolCalls.push(event.toolName)
            emitProgress(
              `[${toolCalls.length}/${maxSteps}] ${summarizeToolCall(event.toolName, event.input)}`,
            )
          } else if (event.type === 'tool_result') {
            while (seenViolations < guarded.violations.length) {
              emitProgress(guarded.violations[seenViolations]!, 'warning')
              seenViolations++
            }
          } else if (event.type === 'error') {
            flushStreamLine()
            emitProgress(event.message, 'warning')
          } else if (event.type === 'finish') {
            flushStreamLine()
          }
        },
      }
    }

    const state = await runWithFreebuffCatalogStaleRetry({
      run: () => {
        toolCalls.length = 0
        streamBuffer = ''
        return client.run(buildRunOptions())
      },
      canRetry: () => !options.signal?.aborted && toolCalls.length === 0,
    })

    message = extractAssistantText(state.output)
    status = state.output.type === 'error' ? 'failed' : 'completed'
    if (state.output.type === 'error' && !message) {
      message = 'The run failed without a message.'
    }
    emitProgress(
      `Worker ${status} in ${Date.now() - startedAt}ms`,
      status === 'failed' ? 'error' : 'info',
    )
  } catch (error) {
    status = 'failed'
    message = error instanceof Error ? error.message : String(error)
    emitProgress(`Worker failed: ${message}`, 'error')
  } finally {
    if (apiKey && activeInstanceId) {
      await callFreebuffSession('DELETE', apiKey, {
        instanceId: activeInstanceId,
      }).catch(() => {})
    }
  }

  const changed = await listChangedFiles(cwd)

  return {
    status,
    message,
    target_files: request.targetFiles,
    tools,
    tool_calls: toolCalls,
    ignored_tools: ignored,
    policy_violations: guarded.violations,
    out_of_scope_changes: outOfScopeChanges(policy, changed),
    duration_ms: Date.now() - startedAt,
  }
}
