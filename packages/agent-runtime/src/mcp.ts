import { createHash } from 'crypto'

import { getErrorObject } from '@codebuff/common/util/error'

import { MCP_TOOL_SEPARATOR } from './mcp-constants'

import type { AgentTemplate } from './templates/types'
import type { RequestMcpToolDataFn } from '@codebuff/common/types/contracts/client'
import type { Logger } from '@codebuff/common/types/contracts/logger'
import type { OptionalFields } from '@codebuff/common/types/function-params'
import type {
  CustomToolDefinitions,
  ProjectFileContext,
} from '@codebuff/common/util/file'

/** What every provider accepts; OpenAI-compatible APIs also cap it at 64. */
const VALID_TOOL_NAME = /^[a-zA-Z0-9_-]{1,64}$/
/** Names already valid up to this length are left byte-identical. */
const LEGACY_VALID_TOOL_NAME = /^[a-zA-Z0-9_-]{1,128}$/

/**
 * The tool name the model sees for one MCP tool.
 *
 * `server__tool` exactly as before whenever that is already a legal name, so
 * nothing changes for the common case (no prompt-cache churn). A server key or
 * tool name carrying anything else (`.`, a space, `/`, `:`) used to produce a
 * name every provider rejects — "Invalid 'tools[89].name': string does not
 * match pattern" — failing the whole turn, every turn, for that user. Those are
 * sanitized, truncated with a stable hash when too long, and the caller records
 * the original server/tool on the definition (`mcpOrigin`) for execution.
 */
export function mcpExposedToolName(server: string, tool: string): string {
  const raw = server + MCP_TOOL_SEPARATOR + tool
  if (LEGACY_VALID_TOOL_NAME.test(raw)) return raw
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_')
  if (VALID_TOOL_NAME.test(cleaned)) return cleaned
  const hash = createHash('sha256').update(raw).digest('hex').slice(0, 8)
  return `${cleaned.slice(0, 55)}_${hash}`
}

const USER_INPUT_SEPARATOR = '/'

/**
 * Parses `<mcpServer>/<toolName>` entries from `agentTemplate.toolNames`.
 *
 * A server with at least one `<server>/<tool>` entry is restricted to that
 * explicit allowlist; a server absent from the returned map allows all tools
 * exposed by that server.
 */
export function requestedMcpToolsByServer(
  toolNames: AgentTemplate['toolNames'],
): Map<string, string[]> {
  const requested = new Map<string, string[]>()
  for (const t of toolNames) {
    if (!t.includes(USER_INPUT_SEPARATOR)) {
      continue
    }
    const [mcpName, ...remaining] = t.split(USER_INPUT_SEPARATOR)
    const toolName = remaining.join(USER_INPUT_SEPARATOR)
    let list = requested.get(mcpName)
    if (!list) {
      list = []
      requested.set(mcpName, list)
    }
    list.push(toolName)
  }
  return requested
}

/**
 * Call-time authorization check for an MCP tool target against the agent's
 * configured `mcpServers` and any per-server `<server>/<tool>` allowlist in
 * `toolNames`.
 */
export function isMcpToolAllowed(
  target: { server: string; tool: string } | undefined,
  mcpServers: AgentTemplate['mcpServers'],
  toolNames: AgentTemplate['toolNames'],
): boolean {
  if (!target) return false
  if (!Object.prototype.hasOwnProperty.call(mcpServers, target.server)) {
    return false
  }
  const allowed = requestedMcpToolsByServer(toolNames).get(target.server)
  return allowed === undefined || allowed.includes(target.tool)
}

export async function getMCPToolData(
  params: OptionalFields<
    {
      toolNames: AgentTemplate['toolNames']
      mcpServers: AgentTemplate['mcpServers']
      writeTo: ProjectFileContext['customToolDefinitions']
      requestMcpToolData: RequestMcpToolDataFn
      logger?: Logger
    },
    'writeTo'
  >,
): Promise<CustomToolDefinitions> {
  const withDefaults = { writeTo: {}, ...params }
  const { toolNames, mcpServers, writeTo, requestMcpToolData, logger } =
    withDefaults

  // User-facing toolNames use '/' as separator (e.g., 'supabase/list_tables')
  // but internally we use MCP_TOOL_SEPARATOR ('__') for LLM API compatibility
  const requestedToolsByMcp = requestedMcpToolsByServer(toolNames)

  // Fetch concurrently, then register in configuration order. Response timing
  // must not decide which original receives a colliding exposed name.
  const catalogs = await Promise.all(
    Object.entries(mcpServers).map(async ([mcpName, mcpConfig]) => {
      try {
        const allowedTools = requestedToolsByMcp.get(mcpName)
        const mcpData = await requestMcpToolData({
          mcpConfig,
          toolNames: allowedTools ?? null,
        })
        return {
          mcpName,
          mcpData: allowedTools
            ? mcpData.filter(({ name }) => allowedTools.includes(name))
            : mcpData,
        }
      } catch (error) {
        // A failed MCP server (e.g. a stdio server that can't be spawned)
        // should disable just its own tools, not abort the whole turn. The
        // error from the client carries the actionable detail (command +
        // captured stderr).
        logger?.warn(
          { error: getErrorObject(error), mcpServer: mcpName },
          `Failed to load tools from MCP server "${mcpName}"; its tools will be unavailable for this step.`,
        )
        return { mcpName, mcpData: [] }
      }
    }),
  )

  // Reserve legal names before sanitizing any others, so a cleaned alias cannot
  // steal a legal name that a later server (or tool) is about to register.
  const reservedNames = new Set(Object.keys(writeTo))
  for (const { mcpName, mcpData } of catalogs) {
    for (const { name } of mcpData) {
      const raw = mcpName + MCP_TOOL_SEPARATOR + name
      if (mcpExposedToolName(mcpName, name) === raw) reservedNames.add(raw)
    }
  }

  for (const { mcpName, mcpData } of catalogs) {
    for (const { name, description, inputSchema } of mcpData) {
      const raw = mcpName + MCP_TOOL_SEPARATOR + name
      const base = mcpExposedToolName(mcpName, name)
      let exposed = base
      if (exposed !== raw) {
        let attempt = 0
        while (reservedNames.has(exposed) || exposed in writeTo) {
          const hash = createHash('sha256')
            .update(attempt === 0 ? raw : `${raw}:${attempt}`)
            .digest('hex')
          exposed = `${base.slice(0, 55)}_${hash.slice(0, 8)}`
          attempt++
        }
      }
      // Store the raw JSON Schema from the server, NOT the converted Zod
      // schema. Tool definitions are persisted in run state / session
      // state and must stay JSON-serializable; Zod instances are cyclic
      // and make any JSON.stringify over that state detonate. Consumers
      // convert at point of use (ensureZodSchema / toTokenCountInputSchema).
      writeTo[exposed] = {
        inputSchema: inputSchema as {},
        endsAgentStep: true,
        description,
        ...(exposed !== raw && {
          mcpOrigin: { server: mcpName, tool: name },
        }),
      }
    }
  }

  return writeTo
}
