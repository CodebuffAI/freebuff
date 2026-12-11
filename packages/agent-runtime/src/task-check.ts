/**
 * The task check: on a random share of user turns, once the turn ends, the
 * agent's own model reads the conversation and answers, by calling
 * TASK_CHECK_TOOL_NAME, whether it has delivered what the user asked so far,
 * and what would make the product better (TASK_CHECK_PROMPT). One request
 * after the same system prompt, tools and history, so the provider serves it
 * from its warm cache. It runs in the background, nothing joins the history,
 * and the server leaves it out of the turn's cost (TASK_CHECK_METADATA_KEY).
 */

import {
  BACKGROUND_WAKE_METADATA_KEY,
  cleanTaskCheckFeedback,
  isAgentTurnAgent,
  readTaskCheck,
  TASK_CHECK_METADATA_KEY,
  TASK_CHECK_PROMPT,
  TASK_CHECK_SAMPLE_RATE,
  TASK_CHECK_TIMEOUT_MS,
  TASK_CHECK_TOOL_NAME,
} from '@codebuff/common/constants/agent-turn-kpis'
import { toolParams } from '@codebuff/common/tools/list'
import { getErrorObject } from '@codebuff/common/util/error'
import { systemMessage, userMessage } from '@codebuff/common/util/messages'

import { withSystemInstructionTags } from './util/messages'

import type { SummaryStream } from './conversation-summary'
import type { TaskCheckAnswer } from '@codebuff/common/constants/agent-turn-kpis'
import type { Logger } from '@codebuff/common/types/contracts/logger'
import type { Message } from '@codebuff/common/types/messages/codebuff-message'

/** The task check's result: the answer, and the feedback it gave, if any. */
export type TaskCheckResult = {
  answer: TaskCheckAnswer
  feedback: string[]
}

/** Every user turn lists the task check's tool, whether or not it is drawn
 *  for the check, so the tool list is the same on every request. */
export function offersTaskCheckTool(params: {
  isRoot: boolean
  agentId: string
}): boolean {
  return params.isRoot && isAgentTurnAgent(params.agentId)
}

/** The tool call's input as a result, or null when it does not parse. */
export function readTaskCheckToolInput(input: unknown): TaskCheckResult | null {
  const parsed = toolParams[TASK_CHECK_TOOL_NAME].inputSchema.safeParse(input)
  if (!parsed.success) return null
  return {
    answer: parsed.data.delivered,
    feedback: cleanTaskCheckFeedback(parsed.data.feedback ?? []),
  }
}

/** Whether this turn gets a task check: a user turn (`turnTallied`), not a
 *  wake nobody sent (BACKGROUND_WAKE_METADATA_KEY), and drawn in the sample. */
export function shouldCheckTask(params: {
  turnTallied: boolean
  metadata?: Record<string, string>
  random?: () => number
}): boolean {
  if (!params.turnTallied) return false
  if (params.metadata?.[BACKGROUND_WAKE_METADATA_KEY] === '1') return false
  return (params.random ?? Math.random)() < TASK_CHECK_SAMPLE_RATE
}

/** Asks the question. `history` must be what the agent's next request sends. */
export async function checkTask(params: {
  history: Message[]
  system: string
  stream: SummaryStream
  logger: Logger
}): Promise<TaskCheckResult | null> {
  try {
    const stream = params.stream({
      messages: [
        systemMessage(params.system),
        ...params.history,
        // Tagged so the server's prompt classifier skips it as product text.
        userMessage({ content: withSystemInstructionTags(TASK_CHECK_PROMPT) }),
      ],
      signal: AbortSignal.timeout(TASK_CHECK_TIMEOUT_MS),
      extraCodebuffMetadata: { [TASK_CHECK_METADATA_KEY]: '1' },
      onFinishReason: () => {},
      onUsageReceived: () => {},
    })
    let text = ''
    let result: TaskCheckResult | null = null
    let toolCalled = false
    for (;;) {
      const next = await stream.next()
      if (next.done) break
      const chunk = next.value
      if (chunk.type === 'error') throw new Error(chunk.message)
      if (chunk.type === 'text') text += chunk.text
      if (
        chunk.type === 'tool-call' &&
        chunk.toolName === TASK_CHECK_TOOL_NAME &&
        !toolCalled
      ) {
        toolCalled = true
        result = readTaskCheckToolInput(chunk.input)
      }
    }
    // A model that answers in words instead of the tool still counts.
    if (!toolCalled) {
      const answer = readTaskCheck(text)
      if (answer) result = { answer, feedback: [] }
    }
    if (result === null)
      params.logger.info(
        {
          metric: 'task_check_unanswered',
          reason: toolCalled ? 'invalid_tool_input' : 'unreadable',
          replyChars: text.length,
          reply: text.slice(0, 80),
        },
        'Task check gave no answer',
      )
    return result
  } catch (error) {
    params.logger.info(
      {
        metric: 'task_check_unanswered',
        reason:
          error instanceof Error && error.name === 'TimeoutError'
            ? 'timeout'
            : 'error',
        error: getErrorObject(error),
      },
      'Task check gave no answer: its request failed',
    )
    return null
  }
}
