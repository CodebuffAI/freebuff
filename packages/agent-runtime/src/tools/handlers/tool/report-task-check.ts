import { TASK_CHECK_TOOL_REFUSAL } from '@codebuff/common/constants/agent-turn-kpis'

import { countTurnBadToolCall } from '../../../turn-kpis'

import type { CodebuffToolHandlerFunction } from '../handler-function-type'
import type {
  CodebuffToolCall,
  CodebuffToolOutput,
} from '@codebuff/common/tools/list'
import type { AgentState } from '@codebuff/common/types/session-state'

/**
 * The task check is read from its own request (task-check.ts), never run as
 * a tool. Called during a turn, it refuses, and counts as a bad tool call so
 * a description that confuses the model shows on the KPI.
 */
export const handleReportTaskCheck = (async (params: {
  previousToolCallFinished: Promise<any>
  toolCall: CodebuffToolCall<'report_task_check'>
  agentState: AgentState
}): Promise<{ output: CodebuffToolOutput<'report_task_check'> }> => {
  await params.previousToolCallFinished
  countTurnBadToolCall(params.agentState)
  return {
    output: [{ type: 'json', value: { message: TASK_CHECK_TOOL_REFUSAL } }],
  }
}) satisfies CodebuffToolHandlerFunction<'report_task_check'>
