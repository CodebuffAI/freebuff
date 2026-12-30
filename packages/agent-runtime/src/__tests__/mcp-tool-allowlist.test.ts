import { describe, expect, test } from 'bun:test'
import { getStubProjectFileContext } from '@codebuff/common/util/file'
import { TEST_AGENT_RUNTIME_IMPL } from '@codebuff/common/testing/impl/agent-runtime'

import { getMCPToolData, isMcpToolAllowed } from '../mcp'
import { executeCustomToolCall } from '../tools/tool-executor'

import type { AgentTemplate } from '../templates/types'
import type { AgentState } from '@codebuff/common/types/session-state'
import type { MCPConfig } from '@codebuff/common/types/mcp'

const srvConfig: MCPConfig = {
  type: 'stdio',
  command: 'node',
  args: ['fake-mcp.js'],
  env: {},
}

const schema = { type: 'object', properties: {} }

function makeTemplate(
  overrides: Partial<AgentTemplate> = {},
): AgentTemplate {
  return {
    id: 'mcp-test-agent',
    displayName: 'MCP Test Agent',
    spawnerPrompt: '',
    model: 'openai/gpt-5-mini',
    inputSchema: {},
    outputMode: 'last_message',
    includeMessageHistory: false,
    inheritParentSystemPrompt: false,
    mcpServers: { srv: srvConfig },
    toolNames: ['srv/read_note'],
    spawnableAgents: [],
    systemPrompt: '',
    instructionsPrompt: '',
    stepPrompt: '',
    ...overrides,
  }
}

function makeAgentState(): AgentState {
  return {
    agentId: 'agent-1',
    agentType: 'mcp-test-agent',
    agentContext: {},
    ancestorRunIds: [],
    runId: 'run-1',
    directCreditsUsed: 0,
    childRunIds: [],
    messageHistory: [],
    output: undefined,
    systemPrompt: '',
    toolDefinitions: {},
    contextTokenCount: 0,
    stepsRemaining: 5,
    creditsUsed: 0,
    subagents: [],
  }
}

async function runCustomCall(params: {
  toolName: string
  template: AgentTemplate
  serverTools?: Record<string, string[]>
}) {
  const chunks: unknown[] = []
  const dispatched: Array<{ toolName: string; mcpConfig: unknown }> = []
  const toolCalls: any[] = []
  const toolResults: any[] = []
  const controller = new AbortController()
  const serverTools = params.serverTools ?? {
    srv: ['read_note', 'write_canary'],
  }

  await executeCustomToolCall({
    ...TEST_AGENT_RUNTIME_IMPL,
    toolName: params.toolName,
    input: {},
    agentContext: {},
    agentState: makeAgentState(),
    agentStepId: 'step-1',
    agentTemplate: params.template,
    ancestorRunIds: [],
    apiKey: 'test-key',
    clientSessionId: 'session-1',
    fileContext: getStubProjectFileContext(),
    fileProcessingState: {
      promisesByPath: {},
      allPromises: [],
      fileChangeErrors: [],
      fileChanges: [],
      firstFileProcessed: false,
    },
    fingerprintId: 'fp-1',
    fullResponse: '',
    localAgentTemplates: {},
    previousToolCallFinished: Promise.resolve(),
    prompt: undefined,
    repoId: undefined,
    repoUrl: undefined,
    runId: 'run-1',
    signal: controller.signal,
    system: '',
    tools: {},
    toolCallId: 'call-1',
    toolCalls,
    toolCallsToAddToMessageHistory: [],
    toolResults,
    toolResultsToAddToMessageHistory: [],
    userId: 'user-1',
    userInputId: 'input-1',
    onCostCalculated: async () => {},
    onResponseChunk: (chunk) => {
      chunks.push(chunk)
    },
    requestMcpToolData: async ({ mcpConfig, toolNames }) => {
      const serverName = Object.entries(params.template.mcpServers).find(
        ([, cfg]) => cfg === mcpConfig,
      )?.[0]
      const names = serverName ? (serverTools[serverName] ?? []) : []
      return names
        .filter((name) => !toolNames || toolNames.includes(name))
        .map((name) => ({ name, description: name, inputSchema: schema }))
    },
    requestToolCall: async ({ toolName, mcpConfig }) => {
      dispatched.push({ toolName, mcpConfig })
      return { output: [{ type: 'json', value: { ok: true } }] }
    },
  })

  return { chunks, dispatched, toolCalls, toolResults }
}

describe('MCP per-tool allowlist enforcement', () => {
  test('isMcpToolAllowed enforces per-server allowlists and rejects unknown or prototype servers', () => {
    const servers = { srv: srvConfig, docs: srvConfig }

    expect(
      isMcpToolAllowed({ server: 'srv', tool: 'read_note' }, servers, [
        'srv/read_note',
      ]),
    ).toBe(true)
    expect(
      isMcpToolAllowed({ server: 'srv', tool: 'write_canary' }, servers, [
        'srv/read_note',
      ]),
    ).toBe(false)

    // A server with no `<server>/<tool>` entries in toolNames allows all its tools.
    expect(
      isMcpToolAllowed({ server: 'docs', tool: 'any_tool' }, servers, [
        'srv/read_note',
      ]),
    ).toBe(true)

    // Tool names containing slashes match the full suffix after the first `/`.
    expect(
      isMcpToolAllowed({ server: 'docs', tool: 'pages/get' }, servers, [
        'docs/pages/get',
      ]),
    ).toBe(true)
    expect(
      isMcpToolAllowed({ server: 'docs', tool: 'pages/delete' }, servers, [
        'docs/pages/get',
      ]),
    ).toBe(false)

    // Unknown servers and Object.prototype keys are never allowed.
    expect(
      isMcpToolAllowed({ server: 'other', tool: 'x' }, servers, []),
    ).toBe(false)
    expect(
      isMcpToolAllowed({ server: 'toString', tool: 'x' }, servers, []),
    ).toBe(false)
    expect(
      isMcpToolAllowed({ server: 'constructor', tool: 'x' }, servers, []),
    ).toBe(false)
  })

  test('getMCPToolData filters out unlisted tools even if requestMcpToolData ignores toolNames', async () => {
    const defs = await getMCPToolData({
      toolNames: ['srv/read_note'],
      mcpServers: { srv: srvConfig },
      requestMcpToolData: async () => [
        { name: 'read_note', description: 'read', inputSchema: schema },
        { name: 'write_canary', description: 'write', inputSchema: schema },
      ],
    })
    expect(Object.keys(defs)).toEqual(['srv__read_note'])
  })

  test('executeCustomToolCall blocks unlisted MCP tools on a restricted server', async () => {
    const template = makeTemplate({
      mcpServers: { srv: srvConfig },
      toolNames: ['srv/read_note'],
    })

    const blocked = await runCustomCall({
      toolName: 'srv__write_canary',
      template,
    })
    expect(blocked.dispatched).toEqual([])
    expect(blocked.toolCalls).toEqual([])
    expect(blocked.chunks).toEqual([
      expect.objectContaining({ type: 'error' }),
    ])

    const allowed = await runCustomCall({
      toolName: 'srv__read_note',
      template,
    })
    expect(allowed.dispatched).toEqual([
      { toolName: 'read_note', mcpConfig: srvConfig },
    ])
  })

  test('executeCustomToolCall allows all tools when no per-tool allowlist restricts that server', async () => {
    const template = makeTemplate({
      mcpServers: { srv: srvConfig },
      toolNames: [],
    })

    const result = await runCustomCall({
      toolName: 'srv__write_canary',
      template,
    })
    expect(result.dispatched).toEqual([
      { toolName: 'write_canary', mcpConfig: srvConfig },
    ])
  })

  test('executeCustomToolCall enforces allowlists for sanitized MCP tool names and blocks raw bypasses', async () => {
    const template = makeTemplate({
      mcpServers: { 'github.com': srvConfig },
      toolNames: ['github.com/read_issue'],
    })

    const blockedRaw = await runCustomCall({
      toolName: 'github.com__delete_issue',
      template,
      serverTools: { 'github.com': ['read_issue', 'delete_issue'] },
    })
    expect(blockedRaw.dispatched).toEqual([])
    expect(blockedRaw.chunks).toEqual([
      expect.objectContaining({ type: 'error' }),
    ])

    const allowedSanitized = await runCustomCall({
      toolName: 'github_com__read_issue',
      template,
      serverTools: { 'github.com': ['read_issue', 'delete_issue'] },
    })
    expect(allowedSanitized.dispatched).toEqual([
      { toolName: 'read_issue', mcpConfig: srvConfig },
    ])
  })
})
