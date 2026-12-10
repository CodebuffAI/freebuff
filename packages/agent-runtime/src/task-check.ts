/**
 * The task check: on a random share of user turns, once the turn ends, the
 * agent's own model reads the conversation and answers whether it has
 * delivered what the user asked so far (TASK_CHECK_PROMPT). One request after
 * the same system prompt, tools and history, so the provider serves it from
 * its warm cache. It runs in the background, nothing joins the history, and
 * the server leaves it out of the turn's cost (TASK_CHECK_METADATA_KEY).
 */

import {
  BACKGROUND_WAKE_METADATA_KEY,
  readTaskCheck,
  TASK_CHECK_METADATA_KEY,
  TASK_CHECK_PROMPT,
  TASK_CHECK_SAMPLE_RATE,
  TASK_CHECK_TIMEOUT_MS,
} from '@codebuff/common/constants/agent-turn-kpis'
import { getErrorObject } from '@codebuff/common/util/error'
import { systemMessage, userMessage } from '@codebuff/common/util/messages'

import { withSystemInstructionTags } from './util/messages'

import type { SummaryStream } from './conversation-summary'
import type { TaskCheckAnswer } from '@codebuff/common/constants/agent-turn-kpis'
import type { Logger } from '@codebuff/common/types/contracts/logger'
import type { Message } from '@codebuff/common/types/messages/codebuff-message'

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
}): Promise<TaskCheckAnswer | null> {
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
    for (;;) {
      const next = await stream.next()
      if (next.done) break
      if (next.value.type === 'error') throw new Error(next.value.message)
      if (next.value.type === 'text') text += next.value.text
    }
    const answer = readTaskCheck(text)
    // About two thirds of sampled checks gave no answer on 12-09, and why was
    // logged at debug only. The reply is the model's own (one word asked for).
    if (answer === null)
      params.logger.info(
        {
          metric: 'task_check_unanswered',
          reason: 'unreadable',
          replyChars: text.length,
          reply: text.slice(0, 80),
        },
        'Task check gave no answer: the reply was not one of yes, no, undecided',
      )
    return answer
  } catch (error) {
    params.logger.info(
      {
        metric: 'task_check_unanswered',
        reason: error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'error',
        error: getErrorObject(error),
      },
      'Task check gave no answer: its request failed',
    )
    return null
  }
}
