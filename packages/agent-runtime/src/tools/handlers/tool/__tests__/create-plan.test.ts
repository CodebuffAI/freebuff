import { describe, expect, it } from 'bun:test'

import { handleCreatePlan } from '../create-plan'

import type { FileProcessingState } from '../write-file'
import type { Logger } from '@codebuff/common/types/contracts/logger'

const logger: Logger = {
  debug: () => {},
  error: () => {},
  info: () => {},
  warn: () => {},
}

function freshFileProcessingState(): FileProcessingState {
  return {
    promisesByPath: {},
    allPromises: [],
    fileChangeErrors: [],
    fileChanges: [],
    firstFileProcessed: false,
  }
}

describe('handleCreatePlan', () => {
  it('creates a plan file on a path that has no earlier file edit', async () => {
    const fileProcessingState = freshFileProcessingState()
    const clientCalls: unknown[] = []

    const result = await handleCreatePlan({
      previousToolCallFinished: Promise.resolve(),
      toolCall: {
        toolCallId: 'create-plan-1',
        toolName: 'create_plan',
        input: { path: 'feature-plan.md', plan: '# Plan\n\n1. Do the thing.' },
      } as any,
      fileProcessingState,
      logger,
      requestClientToolCall: async (toolCall: any) => {
        clientCalls.push(toolCall)
        return [{ type: 'json', value: { message: 'Plan created' } }] as any
      },
      writeToClient: () => {},
    })

    expect(fileProcessingState.promisesByPath['feature-plan.md']).toHaveLength(1)
    expect(fileProcessingState.allPromises).toHaveLength(1)
    expect(clientCalls).toHaveLength(1)
    expect(clientCalls[0]).toMatchObject({
      toolName: 'create_plan',
      input: {
        type: 'file',
        path: 'feature-plan.md',
        content: '# Plan\n\n1. Do the thing.',
      },
    })
    expect(result.output).toEqual([
      { type: 'json', value: { message: 'Plan created' } },
    ])
  })
})
