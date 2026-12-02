/**
 * Agent Client Protocol (ACP) support for the Freebuff CLI.
 *
 * `freebuff --acp` serves ACP v1 over stdio (JSON-RPC, newline-delimited), so
 * editors and other ACP clients (Zed, and anything speaking the protocol —
 * agentclientprotocol.com) can drive this CLI as an agent subprocess. This is
 * the in-tree answer to issue #319; it reuses the exact run path the TUI
 * uses — `getCodebuffClient()` — so free mode's session admission, metadata
 * and device signing stay identical, and the server's client allowlist still
 * sees an official Freebuff CLI.
 *
 * The mapping is PrintModeEvent (the SDK's `handleEvent` stream) -> ACP
 * `session/update`:
 *   text            -> agent_message_chunk
 *   reasoning_delta -> agent_thought_chunk
 *   tool_call       -> tool_call (pending)
 *   tool_result     -> tool_call_update (completed, with output content)
 *   error           -> agent_message_chunk (the readable reason; `notice` is
 *                      capability-gated, so not every host renders it)
 *   finish          -> the `session/prompt` response resolves (end_turn)
 *
 * Free-mode session admission is headless here (no TUI poll hook): before each
 * turn `defaultRunTurn` claims an hour through `acpFreebuffSession.ensure`,
 * then attaches `freebuff_instance_id` on the SDK run. Sessions and
 * previousRun state stay in-memory per ACP connection. ACP session modes
 * expose the Freebuff model picker for hosts like T3 Code.
 */
import { RequestError, methods } from '@agentclientprotocol/sdk'
import { fileURLToPath } from 'node:url'
import {
  DEFAULT_FREEBUFF_MODEL_ID,
  FREEBUFF_DEEPSEEK_V4_FLASH_MODEL_ID,
  FREEBUFF_GLM_V53_FLASH_MODEL_ID,
  FREEBUFF_MIMO_V25_MODEL_ID,
} from '@codebuff/common/constants/freebuff-models'

import { logger } from '../utils/logger'
import { getCodebuffClient } from '../utils/codebuff-client'
import { loadAgentDefinitions } from '../utils/local-agent-registry'
import {
  AGENT_MODE_TO_COST_MODE,
  AGENT_MODE_TO_ID,
  AGENT_MODES,
  IS_FREEBUFF,
} from '../utils/constants'
import { getAgentIdForMode } from '../utils/freebuff-agent-selection'
import {
  clientDescriptorMetadata,
  freebuffSessionMetadata,
} from '../utils/freebuff-session-identity'
import {
  getSelectedFreebuffModel,
  useFreebuffModelStore,
} from '../state/freebuff-model-store'
import { AcpSessionError, acpFreebuffSession } from './freebuff-session'

import type { AgentMode } from '../utils/constants'

import type { AgentContext } from '@agentclientprotocol/sdk'
import type { Logger } from '@codebuff/common/types/contracts/logger'
import type {
  PrintModeEvent,
  PrintModeToolResult,
} from '@codebuff/common/types/print-mode'
import type {
  RunState,
  ToolApprovalDecision,
  ToolApprovalHandler,
  ToolApprovalRequest,
} from '@codebuff/sdk'
import type { ContentBlock, ToolKind } from '@agentclientprotocol/sdk'

/** Coarse ACP tool kind per Freebuff tool name. Unknown tools stay `other`. */
const TOOL_KINDS: Record<string, ToolKind> = {
  read_files: 'read',
  write_file: 'edit',
  str_replace: 'edit',
  apply_patch: 'edit',
  find_files: 'search',
  code_search: 'search',
  web_search: 'search',
  run_terminal_command: 'execute',
  update_todo_list: 'think',
}

/**
 * Tools whose effects leave the session (a shell command, a file change). The
 * host is asked before these run; reads, searches, web fetches and todos never
 * interrupt the turn.
 */
const APPROVAL_REQUIRED_TOOLS = new Set([
  'run_terminal_command',
  'write_file',
  'str_replace',
  'apply_patch',
])

/** The ACP update a PrintModeEvent maps to. */
export type AcpUpdate =
  | { sessionUpdate: 'agent_message_chunk'; content: ContentBlock }
  | { sessionUpdate: 'agent_thought_chunk'; content: ContentBlock }
  | {
      sessionUpdate: 'tool_call'
      toolCallId: string
      title: string
      name: string
      kind: ToolKind
      status: 'pending'
      rawInput?: unknown
    }
  | {
      sessionUpdate: 'tool_call_update'
      toolCallId: string
      status: 'completed' | 'failed'
      content?: Array<{ type: 'content'; content: ContentBlock }>
    }
  | { sessionUpdate: 'current_mode_update'; currentModeId: string }

/** What one turn needs from the SDK run. Injected so the protocol surface can
 *  be tested without a backend, and so the run path stays swappable. */
export type AcpTurnRequest = {
  prompt: string
  cwd: string
  /** LITE by default: the only mode a free account can buy. */
  mode: AgentMode
  previousRun: RunState | null
  signal: AbortSignal
  onEvent: (event: PrintModeEvent) => void | Promise<void>
  /** Ask the editor before a side-effecting tool runs. Omitted: run it. */
  requestPermission?: ToolApprovalHandler
}

export type AcpTurnResult = {
  previousRun: RunState | null
}

type AcpSession = {
  cwd: string
  mode: AgentMode
  /** Freebuff compiled model id selected via ACP session modes. */
  modelId: string
  /**
   * What the ACP host picker shows as current: last `session/set_mode` id
   * (model or agent mode). Distinct from `mode`/`modelId`, which both stay
   * applied for the next turn.
   */
  pickerModeId: string
  previousRun: RunState | null
  /** The in-flight turn's abort, so `session/cancel` reaches the SDK run. */
  pendingPrompt: AbortController | null
  /** Tool calls opened this turn that never reached a terminal status. */
  openToolCalls: Set<string>
  /** Tools the host answered `allow_always` for, for this session. */
  approvedTools: Set<string>
}

/** Compiled free models offered as ACP session modes (T3 model picker). */
export const FREEBUFF_ACP_MODEL_MODES = [
  {
    id: FREEBUFF_DEEPSEEK_V4_FLASH_MODEL_ID,
    name: 'DeepSeek V4 Flash',
    description: 'Freebuff free — DeepSeek V4 Flash',
  },
  {
    id: FREEBUFF_MIMO_V25_MODEL_ID,
    name: 'MiMo V2.5',
    description: 'Freebuff free — MiMo V2.5 (default when available)',
  },
  {
    id: FREEBUFF_GLM_V53_FLASH_MODEL_ID,
    name: 'GLM 5.3 Flash',
    description: 'Freebuff free — GLM 5.3 Flash',
  },
] as const

/** Agent modes offered alongside Freebuff models so hosts can switch cost mode. */
const ACP_AGENT_MODE_ENTRIES = AGENT_MODES.map((id) => ({
  id,
  name: id,
  description: `Agent mode ${id} → ${AGENT_MODE_TO_ID[id]} / ${AGENT_MODE_TO_COST_MODE[id]}`,
}))

/** The refusal classes Freebuff reports, as an ACP host should present them. */
export type FreebuffRefusalKind =
  | 'third_party'
  | 'prompt_policy'
  | 'rate_limit'
  | 'waiting_room'

/**
 * Classify a Freebuff gate / allowlist message, or null for an ordinary
 * failure. One list, so the readable host message and the turn's stopReason
 * cannot disagree about what counts as a refusal.
 */
export function freebuffRefusalKind(
  message: string,
): FreebuffRefusalKind | null {
  const lower = message.toLowerCase()
  if (
    lower.includes('third_party_client') ||
    lower.includes('third-party client')
  ) {
    return 'third_party'
  }
  if (
    lower.includes('prompt_policy') ||
    lower.includes('scripted or automated')
  ) {
    return 'prompt_policy'
  }
  if (lower.includes('rate_limited') || lower.includes('session limit')) {
    return 'rate_limit'
  }
  if (lower.includes('waiting_room') || lower.includes('start a session')) {
    return 'waiting_room'
  }
  return null
}

/** Make Freebuff gate / allowlist refusals readable in T3. */
export function formatFreebuffAcpError(message: string): string {
  switch (freebuffRefusalKind(message)) {
    case 'third_party':
      return (
        'Freebuff refused this request: free mode only works through the official ' +
        'Freebuff CLI, Freebuff Desktop, or freebuff.com — not a third-party host. ' +
        'T3 Local ACP needs an allowlisted Freebuff build with --acp. ' +
        'Original: ' +
        message
      )
    case 'prompt_policy':
      return (
        'Freebuff refused this prompt under its usage policy (scripted/automated or ' +
        'repeated messages). Wait for the daily strike reset, or send a different prompt. ' +
        'Original: ' +
        message
      )
    case 'rate_limit':
      return `Freebuff session limit: ${message}`
    case 'waiting_room':
      return `Freebuff session required: ${message}`
    default:
      return message
  }
}

function defaultModelId(): string {
  // Prefer DeepSeek for ACP: MiMo is often model_unavailable under headless
  // admission, which forces a fallback and can race the completion model.
  const selected = getSelectedFreebuffModel()
  if (selected && !selected.startsWith('m-')) return selected
  return FREEBUFF_DEEPSEEK_V4_FLASH_MODEL_ID || DEFAULT_FREEBUFF_MODEL_ID
}

function isAgentMode(value: string): value is AgentMode {
  return (AGENT_MODES as readonly string[]).includes(value)
}

/**
 * A resource_link's URI as a path Freebuff's own tools can open.
 *
 * Editors send file mentions as `file://` URIs, but `read_files`, `glob` and
 * `list_directory` take filesystem paths: a URI reaches the model as
 * `file:///tmp/x.ts` and the model's `read_files` call fails on it. Decode it
 * here, on the platform the agent runs on, and leave any other scheme alone.
 */
function resourceLinkPath(uri: string): string {
  if (!uri.startsWith('file:')) return uri
  try {
    return fileURLToPath(uri)
  } catch {
    // Not a file URL this platform can decode: keep what the editor sent.
    return uri
  }
}

/**
 * The text a prompt turn sends to the model.
 *
 * Baseline ACP requires agents to accept `text` and `resource_link` content
 * blocks. An editor's file mention arrives as a `resource_link`; dropping it
 * (the old mapping kept text only) left a link-only prompt empty and the turn
 * failed as "Prompt contained no text content". Freebuff reads files with its
 * own tools, so the link becomes a path the model can open.
 */
export function promptText(blocks: ContentBlock[]): string {
  const lines: string[] = []
  for (const block of blocks) {
    if (block.type === 'text') {
      if (block.text) lines.push(block.text)
    } else if (block.type === 'resource_link') {
      const label = block.title || block.name || block.uri
      lines.push(`${label}: ${resourceLinkPath(block.uri)}`)
    }
  }
  return lines.join('\n').trim()
}

/**
 * Whether a tool result reports failure.
 *
 * `errorMessage` is the SDK's failure shape: a denied permission, a refused
 * BYOK tool, a tool that threw. `run_terminal_command` additionally carries
 * `command` plus an exit code, where a non-zero exit is a failure — except
 * exit 1 with no output at all, which is POSIX `false`, how grep says "no
 * match" and how `test` answers. Output on either stream means the command
 * had something to report (eslint findings, a failing test), so it failed. A
 * background process the runtime marked `error` is failed too. Anything else
 * stays `completed`, because no other tool's payload states success. This is
 * also what makes a denied tool paint red in T3 instead of green.
 */
function toolResultFailed(output: PrintModeToolResult['output']): boolean {
  for (const part of output) {
    if (part.type !== 'json') continue
    const value = part.value
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue
    const result = value as {
      command?: unknown
      exitCode?: unknown
      stdout?: unknown
      stderr?: unknown
      errorMessage?: unknown
      backgroundProcessStatus?: unknown
    }
    if (typeof result.errorMessage === 'string' && result.errorMessage) {
      return true
    }
    if (result.backgroundProcessStatus === 'error') return true
    if (typeof result.command !== 'string') continue
    if (typeof result.exitCode !== 'number' || result.exitCode === 0) continue
    if (result.exitCode === 1 && !result.stdout && !result.stderr) continue
    return true
  }
  return false
}

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = 'name' in error ? String(error.name) : ''
  const message = 'message' in error ? String(error.message) : ''
  return (
    name === 'AbortError' ||
    message === 'Cancelled' ||
    /operation was aborted|aborted/i.test(message)
  )
}

export class FreebuffAcpAgent {
  private readonly sessions = new Map<string, AcpSession>()
  private readonly logger: Logger
  /** Runs one turn. Replaced in tests; the default is the SDK run. */
  private readonly runTurn: (request: AcpTurnRequest) => Promise<AcpTurnResult>
  /** Mode new sessions start in. ACP can override it per session later. */
  private readonly defaultMode: AgentMode

  constructor(options: {
    logger?: Logger
    runTurn?: (request: AcpTurnRequest) => Promise<AcpTurnResult>
    mode?: AgentMode
  } = {}) {
    this.logger = options.logger ?? logger
    this.runTurn = options.runTurn ?? defaultRunTurn
    this.defaultMode = options.mode ?? 'LITE'
  }

  newSession(cwd: string, mode: AgentMode = this.defaultMode): string {
    const sessionId = crypto.randomUUID()
    const modelId = defaultModelId()
    useFreebuffModelStore.getState().setSelectedModel(modelId)
    this.sessions.set(sessionId, {
      cwd,
      mode,
      modelId,
      pickerModeId: modelId,
      previousRun: null,
      pendingPrompt: null,
      openToolCalls: new Set(),
      approvedTools: new Set(),
    })
    return sessionId
  }

  /** ACP session modes: Freebuff models (picker) plus agent/cost modes. */
  sessionModes(sessionId: string): {
    currentModeId: string
    availableModes: Array<{ id: string; name: string; description?: string }>
  } {
    const session = this.sessions.get(sessionId)
    const currentModeId = session?.pickerModeId || session?.modelId || defaultModelId()
    const availableModes = [
      ...FREEBUFF_ACP_MODEL_MODES.map((m) => ({
        id: m.id,
        name: m.name,
        description: m.description,
      })),
      ...ACP_AGENT_MODE_ENTRIES,
    ]
    return { currentModeId, availableModes }
  }

  setSessionMode(sessionId: string, modeId: string): void {
    const session = this.sessions.get(sessionId)
    if (!session) throw RequestError.sessionNotFound(sessionId)

    if (isAgentMode(modeId)) {
      session.mode = modeId
      session.pickerModeId = modeId
      return
    }

    const knownModel = FREEBUFF_ACP_MODEL_MODES.some((m) => m.id === modeId)
    if (!knownModel) {
      throw RequestError.invalidParams(
        {},
        `Unknown Freebuff model mode: ${modeId}`,
      )
    }

    session.modelId = modeId
    session.pickerModeId = modeId
    useFreebuffModelStore.getState().setSelectedModel(modeId)
    // Next turn must re-admit on the new model.
    void acpFreebuffSession.release('mode-switch')
  }

  hasSession(sessionId: string): boolean {
    return this.sessions.has(sessionId)
  }

  /**
   * Ask the host before a tool whose effects leave the session runs.
   *
   * `APPROVAL_REQUIRED_TOOLS` and every MCP tool ask; the runtime has already
   * emitted the `tool_call` update, so the host has a card to attach the
   * decision to. The request carries ACP's cancellation signal, so
   * `session/cancel` settles it instead of leaving the turn waiting on a
   * dialog nobody will answer. `allow_always` is remembered per session. If
   * the permission RPC itself fails (an older or minimal client), the tool
   * runs, preserving the pre-approval behaviour; a malformed reply denies.
   */
  private async askToolPermission(params: {
    session: AcpSession
    sessionId: string
    cx: AgentContext
    signal: AbortSignal
    request: ToolApprovalRequest
  }): Promise<ToolApprovalDecision> {
    const { session, sessionId, cx, signal, request } = params
    // A named side-effecting tool, or any MCP tool: an MCP server's effects
    // are not knowable from its tool name, so it must not be auto-approved.
    if (!APPROVAL_REQUIRED_TOOLS.has(request.toolName) && !request.mcp) {
      return 'allow'
    }
    if (session.approvedTools.has(request.toolName)) return 'allow'
    if (signal.aborted) return 'deny'

    const input =
      request.input &&
      typeof request.input === 'object' &&
      !Array.isArray(request.input)
        ? (request.input as Record<string, unknown>)
        : {}
    let response:
      | { outcome?: { outcome?: string; optionId?: string } | null }
      | undefined
    try {
      response = await cx.request(
        methods.client.session.requestPermission,
        {
          sessionId,
          toolCall: {
            toolCallId: request.toolCallId ?? crypto.randomUUID(),
            title: this.toolTitle(request.toolName, input),
            name: request.toolName,
            kind: TOOL_KINDS[request.toolName] ?? 'other',
            status: 'pending',
            rawInput: request.input,
          },
          options: [
            { optionId: 'allow_once', name: 'Allow', kind: 'allow_once' },
            {
              optionId: 'allow_always',
              name: 'Always allow',
              kind: 'allow_always',
            },
            { optionId: 'reject_once', name: 'Reject', kind: 'reject_once' },
          ],
        },
        // A cancel settles this request (`cancelled` outcome) instead of
        // leaving the turn blocked on the host's answer.
        { cancellationSignal: signal, stopWaitingOnCancel: true },
      )
    } catch (error) {
      // Only the RPC itself may fall open, for an older client that does not
      // implement the method. A malformed reply is handled below and denies.
      if (signal.aborted) return 'deny'
      this.logger.warn(
        { error, toolName: request.toolName },
        '[acp] permission request failed; running the tool',
      )
      return 'allow'
    }
    if (signal.aborted) return 'deny'
    // Only an explicit, well-formed selection approves. Reading the outcome
    // outside the try/catch is what keeps a malformed reply from falling into
    // the RPC-failure fallback and running the tool without consent.
    const outcome = response?.outcome
    if (!outcome || outcome.outcome !== 'selected') return 'deny'
    if (outcome.optionId === 'allow_always') {
      session.approvedTools.add(request.toolName)
      return 'allow'
    }
    return outcome.optionId === 'allow_once' ? 'allow' : 'deny'
  }

  /** Human title for a tool call, from its input. Kept deliberately small:
   *  ACP clients render `rawInput` themselves when they want detail. */
  toolTitle(toolName: string, input: Record<string, unknown>): string {
    const path = (input as { path?: unknown }).path
    const command = (input as { command?: unknown }).command
    if (typeof path === 'string') return `${toolName}: ${path}`
    if (typeof command === 'string') return `${toolName}: ${command.slice(0, 80)}`
    return toolName
  }

  /** PrintModeEvent -> ACP update, or null when the event carries nothing a
   *  client can show. Pure: no I/O, so it is directly unit-testable. */
  eventToUpdate(
    _sessionId: string,
    event: PrintModeEvent,
  ): { update: AcpUpdate } | { error: string } | null {
    switch (event.type) {
      case 'text':
        if (!event.text) return null
        return {
          update: {
            sessionUpdate: 'agent_message_chunk',
            content: { type: 'text', text: event.text },
          },
        }
      case 'reasoning_delta':
        if (!event.text) return null
        return {
          update: {
            sessionUpdate: 'agent_thought_chunk',
            content: { type: 'text', text: event.text },
          },
        }
      case 'tool_call': {
        return {
          update: {
            sessionUpdate: 'tool_call',
            toolCallId: event.toolCallId,
            title: this.toolTitle(event.toolName, event.input),
            name: event.toolName,
            kind: TOOL_KINDS[event.toolName] ?? 'other',
            status: 'pending',
            rawInput: event.input,
          },
        }
      }
      case 'tool_result': {
        const content: ContentBlock[] = []
        for (const part of event.output) {
          if (part.type === 'json') {
            content.push({
              type: 'text',
              text:
                typeof part.value === 'string'
                  ? part.value
                  : JSON.stringify(part.value),
            })
          } else if (part.type === 'media') {
            content.push({
              type: 'text',
              text: `[${part.mediaType} attachment, ${part.data.length} base64 chars]`,
            })
          }
        }
        return {
          update: {
            sessionUpdate: 'tool_call_update',
            toolCallId: event.toolCallId,
            // A failed `pnpm test` or a denied tool must not paint green in T3.
            status: toolResultFailed(event.output) ? 'failed' : 'completed',
            content: content.map((c) => ({
              type: 'content' as const,
              content: c,
            })),
          },
        }
      }
      case 'error':
        return { error: event.message }
      default:
        // start, finish, subagent_start/finish, download carry nothing an ACP
        // client renders as an update.
        return null
    }
  }

  /**
   * Run one prompt turn: stream the run's updates to the host, ask before
   * side-effecting tools, and resolve the ACP stopReason. A refused admission
   * or a gate refusal ends the turn as `refusal` with one readable message.
   */
  async prompt(
    sessionId: string,
    promptBlocks: ContentBlock[],
    cx: AgentContext,
  ): Promise<'end_turn' | 'cancelled' | 'refusal'> {
    const session = this.sessions.get(sessionId)
    if (!session) throw RequestError.sessionNotFound(sessionId)
    // Two concurrent turns would interleave their updates and race
    // `previousRun`; ACP clients are expected to cancel first.
    if (session.pendingPrompt) {
      throw RequestError.invalidParams(
        {},
        'This session is already running a turn. Cancel it before sending another.',
      )
    }

    const prompt = promptText(promptBlocks)
    if (!prompt) {
      throw RequestError.invalidParams(
        {},
        'Prompt contained no text content',
      )
    }

    const abort = new AbortController()
    session.pendingPrompt = abort
    session.openToolCalls.clear()

    const requestPermission: ToolApprovalHandler = (request) =>
      this.askToolPermission({
        session,
        sessionId,
        cx,
        signal: abort.signal,
        request,
      })

    const notify = async (update: AcpUpdate) => {
      await cx.notify('session/update', { sessionId, update })
    }

    // Whether this turn already streamed assistant text. A reason appended to
    // it must start a new paragraph, or it reads as the model's last sentence.
    let streamedText = false
    // The SDK can report the same run failure twice: once as a `handleEvent`
    // error and again in `result.output`. The caller must see it once.
    let lastReason: string | null = null
    const notifyReason = async (message: string) => {
      if (lastReason === message) return
      lastReason = message
      const reason = formatFreebuffAcpError(message)
      await notify({
        sessionUpdate: 'agent_message_chunk',
        content: {
          type: 'text',
          text: streamedText ? `\n\n${reason}` : reason,
        },
      })
      streamedText = true
    }

    // Every tool call this turn opens must reach a terminal status, on every
    // way out of the turn. A client showing a pending call with no way to
    // finish is the one tool-call bug users notice.
    const closeOpenToolCalls = async (status: 'completed' | 'failed') => {
      for (const toolCallId of session.openToolCalls) {
        await notify({ sessionUpdate: 'tool_call_update', toolCallId, status })
      }
      session.openToolCalls.clear()
    }

    try {
      // Pin the session's chosen model before admission/run. Admission may
      // fall back to another model; defaultRunTurn re-syncs the store to the
      // admitted model before client.run so agent id and hour stay matched.
      useFreebuffModelStore.getState().setSelectedModel(session.modelId)

      const result = await this.runTurn({
        prompt,
        cwd: session.cwd,
        mode: session.mode,
        previousRun: session.previousRun,
        signal: abort.signal,
        requestPermission,
        onEvent: async (event: PrintModeEvent) => {
          if (abort.signal.aborted) return
          // Track the calls this turn leaves open so they can be closed at the
          // end; the mapping itself stays pure.
          if (event.type === 'tool_call') {
            session.openToolCalls.add(event.toolCallId)
          } else if (event.type === 'tool_result') {
            session.openToolCalls.delete(event.toolCallId)
          }
          const mapped = this.eventToUpdate(sessionId, event)
          if (!mapped) return
          if ('error' in mapped) {
            await notifyReason(mapped.error)
            return
          }
          if (mapped.update.sessionUpdate === 'agent_message_chunk') {
            streamedText = true
          }
          await notify(mapped.update)
        },
      })

      // Close any tool call left open so clients never show a spinner forever.
      await closeOpenToolCalls(abort.signal.aborted ? 'failed' : 'completed')

      session.previousRun = result.previousRun
      return abort.signal.aborted ? 'cancelled' : 'end_turn'
    } catch (error) {
      // Whatever ends the turn — cancel, a refusal, or a real failure — no
      // tool call may be left without a terminal status. This used to happen
      // only on cancel, so a thrown error left the client spinning forever.
      try {
        await closeOpenToolCalls('failed')
      } catch {
        // The stream is already failing; report the turn error, not the write.
      }
      // Cancel must resolve as stopReason cancelled — never as a JSON-RPC
      // Internal error (ACP clients surface those to the user).
      if (abort.signal.aborted || isAbortError(error)) {
        return 'cancelled'
      }
      // A refused admission is not a protocol failure: the editor should keep
      // the session and show why, so the user can fix the account state and
      // send again instead of reconnecting the agent. Report exactly once —
      // agent message + refusal stopReason, never also throw.
      if (error instanceof AcpSessionError) {
        await notifyReason(error.message)
        return 'refusal'
      }
      // A gate refusal can also arrive as a run-level throw rather than
      // admission; present it the same way, not as a JSON-RPC Internal error.
      if (error instanceof Error && freebuffRefusalKind(error.message)) {
        await notifyReason(error.message)
        return 'refusal'
      }
      throw error
    } finally {
      session.pendingPrompt = null
    }
  }

  cancel(sessionId: string): void {
    this.sessions.get(sessionId)?.pendingPrompt?.abort()
  }
}

/** The production turn: one SDK `run` on the shared CLI client, the same path
 *  the TUI's send-message flow takes. */
const defaultRunTurn = async (request: AcpTurnRequest): Promise<AcpTurnResult> => {
  const client = await getCodebuffClient()
  if (!client) {
    // A refusal the editor can show, not -32000 authRequired: `initialize`
    // advertises no auth methods, so a JSON-RPC auth error leaves T3/Zed with
    // nothing to act on. This resolves the turn with a readable instruction and
    // keeps the session usable after `freebuff login`.
    throw new AcpSessionError(
      'Not signed in. Run `freebuff login` on this machine, then send the prompt again.',
    )
  }

  const agentDefinitions = loadAgentDefinitions()

  // No renderer means no `useFreebuffSession`: nothing has admitted the hour
  // the TUI would have claimed, and the backend refuses an unadmitted free
  // completion. Claim it here and keep it for the life of the process.
  const admission = IS_FREEBUFF
    ? await acpFreebuffSession.ensure(request.signal)
    : null

  // Freebuff LITE must resolve the root agent for the *selected* model via
  // getAgentIdForMode (not the static AGENT_MODE_TO_ID.LITE → base2-free map
  // entry alone), or completions use a different model than the admitted hour.
  if (admission) {
    useFreebuffModelStore.getState().setSelectedModel(admission.model)
  }

  const result = (await client.run({
    agent: getAgentIdForMode(request.mode),
    prompt: request.prompt,
    agentDefinitions,
    previousRun: request.previousRun ?? undefined,
    cwd: request.cwd,
    signal: request.signal,
    toolApproval: request.requestPermission,
    costMode: AGENT_MODE_TO_COST_MODE[request.mode],
    ...(admission
      ? {
          extraCodebuffMetadata: {
            ...freebuffSessionMetadata(admission.instanceId),
            ...clientDescriptorMetadata(request.prompt),
          },
        }
      : {}),
    handleEvent: request.onEvent,
  }))

  if (result.output?.type === 'error' && !request.signal.aborted) {
    // A gate refusal is a turn-level refusal, not assistant text: throw it
    // through the same refusal path as a refused admission, so the host gets
    // stopReason "refusal" as well as the readable reason.
    if (freebuffRefusalKind(result.output.message)) {
      throw new AcpSessionError(result.output.message)
    }
    // Any other failed run still resolves the turn. Surface it, or the client
    // shows a successful turn that produced nothing.
    logger.warn(
      { error: result.output.message },
      '[acp] turn ended with an error',
    )
    await request.onEvent({ type: 'error', message: result.output.message })
  }
  return { previousRun: result }
}
