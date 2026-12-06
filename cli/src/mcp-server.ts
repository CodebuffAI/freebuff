#!/usr/bin/env bun
/**
 * Headless MCP worker server.
 *
 * Exposes one tool to an orchestrating agent: run an atomic coding task inside
 * a fixed set of files. Started by `freebuff --mcp` over stdio; stdout carries
 * only the MCP protocol, so every log line goes to stderr.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js'

import { runWorkerTask } from './mcp/worker-agent'

import type { WorkerResult } from './mcp/worker-agent'

const TOOL_NAME = 'run_worker_task'

const TOOL_DEFINITION = {
  name: TOOL_NAME,
  description: [
    'Run one atomic coding task in a worker subagent, restricted to the given files.',
    'The worker cannot ask questions, spawn agents, or run terminal commands,',
    'and writes outside target_files are refused and reported.',
    'Returns the worker report plus tool calls, policy violations and any',
    'out-of-scope changes found in git status.',
  ].join(' '),
  inputSchema: {
    type: 'object' as const,
    properties: {
      task: {
        type: 'string',
        description:
          'The exact task or code change, specific enough to finish in a few steps.',
      },
      target_files: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Files the worker may write, relative to the project root. A trailing "/" allows a whole directory.',
        minItems: 1,
      },
      allowed_tools: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Optional tool subset. Defaults to read_files, code_search, glob, list_directory, write_file, str_replace, apply_patch, think_deeply, end_turn.',
      },
      max_steps: {
        type: 'integer',
        minimum: 1,
        maximum: 24,
        description: 'Agent step cap. Default 6. This is a safety cap, not a budget.',
      },
      cwd: {
        type: 'string',
        description:
          'Project root for the task. Defaults to the directory the server was started in.',
      },
    },
    required: ['task', 'target_files'],
  },
}

function fail(text: string) {
  return { content: [{ type: 'text' as const, text }], isError: true }
}

export function formatResult(result: WorkerResult): string {
  const lines = [
    `${result.status.toUpperCase()}: ${result.message || '(no message)'}`,
    '',
    `tools: ${result.tools.join(', ')}`,
    `tool calls: ${result.tool_calls.length ? result.tool_calls.join(' -> ') : 'none'}`,
    `duration: ${result.duration_ms}ms`,
  ]

  if (result.ignored_tools.length > 0) {
    lines.push(`ignored tools: ${result.ignored_tools.join(', ')}`)
  }
  if (result.policy_violations.length > 0) {
    lines.push('', 'policy violations (refused writes):')
    lines.push(...result.policy_violations.map((v) => `- ${v}`))
  }
  if (result.out_of_scope_changes.length > 0) {
    lines.push('', 'WARNING: changed files outside target_files:')
    lines.push(...result.out_of_scope_changes.map((f) => `- ${f}`))
  }

  return lines.join('\n')
}

function readStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null
  const out = value.map((item) => (typeof item === 'string' ? item : ''))
  return out.some((item) => !item.trim()) ? null : out
}

export async function handleCallTool(
  name: string,
  rawArgs: Record<string, unknown> = {},
  runTask: typeof runWorkerTask = runWorkerTask,
) {
  if (name !== TOOL_NAME) {
    return fail(`Unknown tool: ${name}`)
  }

  const task = typeof rawArgs.task === 'string' ? rawArgs.task.trim() : ''
  if (!task) return fail('task must be a non-empty string')

  const targetFiles = readStringArray(rawArgs.target_files)
  if (!targetFiles || targetFiles.length === 0) {
    return fail('target_files must be a non-empty array of paths')
  }

  const allowedTools =
    rawArgs.allowed_tools === undefined ? undefined : readStringArray(rawArgs.allowed_tools)
  if (rawArgs.allowed_tools !== undefined && !allowedTools) {
    return fail('allowed_tools must be an array of tool names')
  }

  const maxSteps =
    typeof rawArgs.max_steps === 'number' && Number.isFinite(rawArgs.max_steps)
      ? Math.trunc(rawArgs.max_steps)
      : undefined
  const cwd = typeof rawArgs.cwd === 'string' && rawArgs.cwd ? rawArgs.cwd : process.cwd()

  try {
    const result = await runTask({
      task,
      targetFiles,
      allowedTools: allowedTools ?? undefined,
      maxSteps,
      cwd,
    })
    return {
      content: [{ type: 'text' as const, text: formatResult(result) }],
      isError: result.status === 'failed',
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[worker] task failed:', message)
    return fail(message)
  }
}

export async function main() {
  // stdout is the protocol channel: keep stray console output off it.
  console.log = (...args: unknown[]) => console.error(...args)
  console.info = (...args: unknown[]) => console.error(...args)
  console.debug = (...args: unknown[]) => console.error(...args)

  const server = new Server(
    { name: 'freebuff-worker', version: '1.0.0' },
    { capabilities: { tools: {} } },
  )

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [TOOL_DEFINITION],
  }))

  server.setRequestHandler(CallToolRequestSchema, async (request) =>
    handleCallTool(
      request.params.name,
      (request.params.arguments ?? {}) as Record<string, unknown>,
    ),
  )

  const transport = new StdioServerTransport()
  await server.connect(transport)
  console.error('[worker] MCP worker server ready on stdio')

  const shutdown = () => {
    void server.close().finally(() => process.exit(0))
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

if (import.meta.main) {
  await main()
}
