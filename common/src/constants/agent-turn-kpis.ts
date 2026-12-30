/**
 * The agent harness KPIs (docs/agent-harness-kpis.md): one `agent_turn` row
 * per user turn, written by the web API when the turn's root run finishes.
 * The runtime measures what only it sees (time, tool calls, the task check)
 * and sends it with the FINISH; the server adds what only it sees (cost,
 * tokens, requests, the surface).
 */

import { parseAgentId } from '../util/agent-id-parsing'
import {
  FREEBUFF_DESKTOP_AUTORUN_AGENT_ID,
  FREEBUFF_PROJECT_UNDERSTANDING_AGENT_ID,
  isFreebuffRootAgent,
} from './free-agents'

/**
 * A root run of one of these is a user turn: a Freebuff root agent, but not
 * the Desktop auto-run decider or the project-understanding agent, which run
 * beside a turn rather than as one.
 */
export function isAgentTurnAgent(fullAgentId: string): boolean {
  if (!isFreebuffRootAgent(fullAgentId)) return false
  const { agentId } = parseAgentId(fullAgentId)
  return (
    agentId !== FREEBUFF_DESKTOP_AUTORUN_AGENT_ID &&
    agentId !== FREEBUFF_PROJECT_UNDERSTANDING_AGENT_ID
  )
}

/** Where a turn ran, as the KPI wall splits it. */
export const AGENT_TURN_SURFACES = ['cli', 'desktop', 'web', 'mobile'] as const
export type AgentTurnSurface = (typeof AGENT_TURN_SURFACES)[number]

export const TASK_CHECK_ANSWERS = ['yes', 'no', 'undecided'] as const
export type TaskCheckAnswer = (typeof TASK_CHECK_ANSWERS)[number]

/** What the runtime sends with a user turn's FINISH. */
export type TurnKpis = {
  /** From the turn's start to its end, before any background work. */
  durationMs: number
  /** From the turn's start to the first streamed token; null if none came. */
  ttftMs: number | null
  /** Tool calls the model made, sub-agents included. */
  toolCalls: number
  /** Of those, the ones refused before running: an unknown or unavailable
   *  tool, or input that did not match the tool's schema. */
  badToolCalls: number
  /** The task check's answer, on the turns it ran on and answered. */
  taskCheck?: TaskCheckAnswer
  /** The task check's feedback on the product, when it gave any
   *  (TASK_CHECK_MAX_FEEDBACK items, each at most TASK_CHECK_FEEDBACK_CHARS). */
  taskCheckFeedback?: string[]
}

/** The share of user turns the task check runs on, chosen at random. */
export const TASK_CHECK_SAMPLE_RATE = 0.1

/** `codebuff_metadata` key that marks a task-check request: the server leaves
 *  it out of the turn's cost, tokens and requests. */
export const TASK_CHECK_METADATA_KEY = 'task_check'

/**
 * '1' on a run nobody sent (a Buffy watcher's or a computer's wake; the Cloud
 * worker's `backgroundWake`). Its turn is no task the user set, so the task
 * check skips it: on 12-09, wakes were 37.5% of Web's answered checks, 11%
 * yes and 70% not decided, and moved Web's tasks solved by ~5 points.
 */
export const BACKGROUND_WAKE_METADATA_KEY = 'freebuff_background_wake'

export const TASK_CHECK_TIMEOUT_MS = 5 * 60_000

/** The internal tool the task check is answered with. It is in every user
 *  turn's tool list, so the check's request matches the turn's cached prefix,
 *  and refuses when the agent calls it on its own. */
export const TASK_CHECK_TOOL_NAME = 'report_task_check'

/** At most this many feedback items are kept, each cut to this length. */
export const TASK_CHECK_MAX_FEEDBACK = 3
export const TASK_CHECK_FEEDBACK_CHARS = 500

/**
 * Asked of the agent's own model after the turn, with the turn's full history
 * in front of it, answered by calling TASK_CHECK_TOOL_NAME. Only what the user
 * has asked counts, not what they might ask later or what they never asked
 * for. The feedback is what would make the product better, for us to read.
 */
export const TASK_CHECK_PROMPT = `Stop working. Call ${TASK_CHECK_TOOL_NAME} once and do nothing else.

delivered: based only on what the user has asked so far, has the agent delivered it?
- yes: everything the user asked for so far is done.
- no: the user asked for something the agent has not delivered.
- undecided: there is no task yet, the work is still in progress, or the conversation does not show whether it was delivered.
Judge only on what the user asked. Do not count things the user never asked for.

feedback: what would have helped you do this user's work better, or made the product better for them? For example: a tool or capability you were missing, a tool that failed or gave bad results, instructions that were unclear or wrong, or something the user wanted or complained about that the product can't do. Up to ${TASK_CHECK_MAX_FEEDBACK} items, one short sentence each, specific enough for an engineer to act on. Leave out the user's code, keys and personal details. Leave it empty if nothing.`

/** What the tool answers when the agent calls it without being asked. */
export const TASK_CHECK_TOOL_REFUSAL =
  "This tool only works when a message asks you for the task check. Do not call it again. Carry on with the user's request."

/** The feedback as kept: trimmed, empty items dropped, at most
 *  TASK_CHECK_MAX_FEEDBACK items of at most TASK_CHECK_FEEDBACK_CHARS. */
export function cleanTaskCheckFeedback(items: readonly string[]): string[] {
  return items
    .map((item) => item.trim().slice(0, TASK_CHECK_FEEDBACK_CHARS))
    .filter((item) => item.length > 0)
    .slice(0, TASK_CHECK_MAX_FEEDBACK)
}

/** The answer in a task-check reply, or null when it is not one. */
export function readTaskCheck(reply: string): TaskCheckAnswer | null {
  const words = reply
    .toLowerCase()
    .replace(/<think>[\s\S]*?<\/think>/g, ' ')
    .match(/[a-z]+/g)
  // One word was asked for; a few around it are tolerated ("Answer: yes").
  if (!words?.length || words.length > 5) return null
  const found = new Set(
    words.filter((word): word is TaskCheckAnswer =>
      (TASK_CHECK_ANSWERS as readonly string[]).includes(word),
    ),
  )
  return found.size === 1 ? [...found][0] : null
}
