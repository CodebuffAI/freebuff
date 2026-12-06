import { execFile } from 'child_process'
import { promisify } from 'util'

import { FREEBUFF_CLIENT_VERSION_HEADER } from '@codebuff/common/constants/freebuff-desktop-sessions'
import { CodebuffClient } from '@codebuff/sdk'

import { setProjectRoot } from '../project-files'
import { getSelectedFreebuffModel } from '../state/freebuff-model-store'
import { getAuthTokenDetails, loadStoredAuthToken } from '../utils/auth'
import { getCliEnv } from '../utils/env'
import { freebuffCatalogCompletionHeaders } from '../utils/freebuff-device-key'

import { createGuardedFileSystem } from './worker-fs'
import { createPathPolicy, isPathAllowed } from './worker-policy'

import type { PathPolicy } from './worker-policy'
import type {
  AgentDefinition,
  CodebuffClientOptions,
  RunOptions,
  ToolName,
} from '@codebuff/sdk'
import type { AgentOutput } from '@codebuff/common/types/session-state'

const execFileAsync = promisify(execFile)

const WORKER_AGENT_ID = 'mcp-worker'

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
  debug: (...args: unknown[]) => console.error('[worker]', ...args),
  info: (...args: unknown[]) => console.error('[worker]', ...args),
  warn: (...args: unknown[]) => console.error('[worker]', ...args),
  error: (...args: unknown[]) => console.error('[worker]', ...args),
}

let cachedClient: { cwd: string; client: CodebuffClient } | null = null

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

function buildAgentDefinition(tools: ToolName[]): AgentDefinition {
  return {
    id: WORKER_AGENT_ID,
    displayName: 'MCP worker',
    model: getSelectedFreebuffModel() as AgentDefinition['model'],
    toolNames: tools,
    outputMode: 'last_message',
    includeMessageHistory: false,
    spawnableAgents: [],
    systemPrompt: [
      'You are a worker subagent driven by an orchestrating agent over MCP.',
      'You receive one atomic task and the exact files you may change.',
      'Work only inside the listed target files; other edits are refused and reported.',
      'You cannot ask questions and you cannot spawn other agents.',
      'Finish with a short report: what you changed per file, and anything you could not do.',
    ].join('\n'),
    instructionsPrompt: [
      'Do the task. Read only what you need, then edit the target files.',
      'Do not run terminal commands, do not create files outside the target list,',
      'do not reformat unrelated code, and do not add features nobody asked for.',
      'If the task cannot be done inside the target files, stop and say why.',
    ].join('\n'),
  }
}

function getClient(cwd: string): CodebuffClient {
  if (cachedClient?.cwd === cwd) return cachedClient.client

  const { token: apiKey } = getAuthTokenDetails()
  if (!apiKey) {
    throw new Error(
      'No Freebuff credentials found. Run `freebuff login` or set CODEBUFF_API_KEY before starting the MCP worker.',
    )
  }

  const env = getCliEnv()
  const version = env.CODEBUFF_CLI_VERSION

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

  cachedClient = { cwd, client }
  return client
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
  options: { signal?: AbortSignal } = {},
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

  let status: 'completed' | 'failed' = 'failed'
  let message = ''

  try {
    // The TUI loads this at startup; the MCP entry never renders, so without it
    // a keychain-stored token is invisible and every run fails as signed out.
    await loadStoredAuthToken()
    const client = getClient(cwd)
    // Typed against the SDK's real `run()` parameter (`RunOptions &
    // CodebuffClientOptions`, see sdk/src/run.ts). `fsSource` injects the file
    // system the edit tools write through, `rootOnlySpawning` blocks subagents,
    // and `overrideTools.ask_user` auto-skips a question. Annotating the object
    // makes a later SDK change fail `bun run typecheck` instead of drifting.
    const runOptions: RunOptions & CodebuffClientOptions = {
      agent: buildAgentDefinition(tools),
      prompt: [
        request.task,
        '',
        'Target files (you may only change these):',
        ...request.targetFiles.map((file) => `- ${file}`),
        '',
        `Hard limit: ${maxSteps} agent steps. Work atomically and report back.`,
      ].join('\n'),
      cwd,
      maxAgentSteps: maxSteps,
      fsSource: guarded.fs,
      rootOnlySpawning: true,
      signal: options.signal,
      overrideTools: {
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
      },
      handleEvent: (event) => {
        if (event.type === 'tool_call') {
          toolCalls.push(event.toolName)
        }
      },
    }
    const state = await client.run(runOptions)

    message = extractAssistantText(state.output)
    status = state.output.type === 'error' ? 'failed' : 'completed'
    if (state.output.type === 'error' && !message) {
      message = 'The run failed without a message.'
    }
  } catch (error) {
    status = 'failed'
    message = error instanceof Error ? error.message : String(error)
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
