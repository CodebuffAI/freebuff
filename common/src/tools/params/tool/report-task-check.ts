import z from 'zod/v4'

import { textToolResultSchema } from '../utils'
import {
  TASK_CHECK_ANSWERS,
  TASK_CHECK_MAX_FEEDBACK,
  TASK_CHECK_TOOL_NAME,
} from '../../../constants/agent-turn-kpis'

import type { $ToolParams } from '../../constants'

const toolName = TASK_CHECK_TOOL_NAME
const endsAgentStep = true
const inputSchema = z
  .object({
    delivered: z.enum(TASK_CHECK_ANSWERS),
    // Not capped in the schema: an extra item must not lose the answer. The
    // runtime keeps the first TASK_CHECK_MAX_FEEDBACK (cleanTaskCheckFeedback).
    feedback: z
      .array(z.string())
      .optional()
      .describe(
        `What would have helped you do this work better. Up to ${TASK_CHECK_MAX_FEEDBACK} items, one short sentence each. Leave it empty if nothing.`,
      ),
  })
  .describe('Answer the task check.')
const description = `
Internal tool. Call it only when a message explicitly asks you for the task check. Never call it otherwise, and never mention it to the user.
`.trim()

export const reportTaskCheckParams = {
  toolName,
  endsAgentStep,
  description,
  inputSchema,
  outputSchema: textToolResultSchema(),
} satisfies $ToolParams
