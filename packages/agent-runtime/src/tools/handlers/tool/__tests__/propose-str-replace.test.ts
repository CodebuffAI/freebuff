import { afterEach, describe, expect, it } from 'bun:test'

import { clearAllProposedContent } from '../proposed-content-store'
import { handleProposeStrReplace } from '../propose-str-replace'
import { handleProposeWriteFile } from '../propose-write-file'

import type { Logger } from '@codebuff/common/types/contracts/logger'

const logger: Logger = {
  debug: () => {},
  error: () => {},
  info: () => {},
  warn: () => {},
}

const diskFile = 'export function add(a: number, b: number) {\n  return a + b\n}\n'

function makeParams(runId: string, file: string | null = diskFile) {
  return {
    previousToolCallFinished: Promise.resolve(),
    logger,
    agentState: {} as any,
    runId,
    requestOptionalFile: async () => file,
  }
}

describe('propose_str_replace and propose_write_file after a failed proposal', () => {
  afterEach(() => {
    clearAllProposedContent()
  })

  it('later proposals still see the file after a failed propose_str_replace', async () => {
    const params = makeParams('run-failed-first')

    const failed = (await handleProposeStrReplace({
      ...params,
      toolCall: {
        toolCallId: '1',
        toolName: 'propose_str_replace',
        input: {
          path: 'src/math.ts',
          replacements: [
            { oldString: 'not in the file', newString: 'x', allowMultiple: false },
          ],
        },
      } as any,
    })) as any
    expect(failed.output[0].value.errorMessage).toContain('not found')

    const replaced = (await handleProposeStrReplace({
      ...params,
      toolCall: {
        toolCallId: '2',
        toolName: 'propose_str_replace',
        input: {
          path: 'src/math.ts',
          replacements: [
            { oldString: 'return a + b', newString: 'return a + b + 0', allowMultiple: false },
          ],
        },
      } as any,
    })) as any
    expect(replaced.output[0].value.errorMessage).toBeUndefined()
    expect(replaced.output[0].value.unifiedDiff).toContain('return a + b + 0')

    const written = (await handleProposeWriteFile({
      ...params,
      toolCall: {
        toolCallId: '3',
        toolName: 'propose_write_file',
        input: { path: 'src/math.ts', content: `${diskFile}export const two = 2\n` },
      },
    })) as any
    expect(written.output[0].value.message).toBe('Proposed changes to src/math.ts')
    expect(written.output[0].value.unifiedDiff).toContain(' return a + b')
  })

  it('a failed replacement keeps an earlier successful proposal', async () => {
    const params = makeParams('run-keep-earlier')

    const first = (await handleProposeStrReplace({
      ...params,
      toolCall: {
        toolCallId: '1',
        toolName: 'propose_str_replace',
        input: {
          path: 'src/math.ts',
          replacements: [
            { oldString: 'return a + b', newString: 'return a + b + 0', allowMultiple: false },
          ],
        },
      } as any,
    })) as any
    expect(first.output[0].value.unifiedDiff).toContain('return a + b + 0')

    const failed = (await handleProposeStrReplace({
      ...params,
      toolCall: {
        toolCallId: '2',
        toolName: 'propose_str_replace',
        input: {
          path: 'src/math.ts',
          replacements: [
            { oldString: 'still not in the file', newString: 'x', allowMultiple: false },
          ],
        },
      } as any,
    })) as any
    expect(failed.output[0].value.errorMessage).toContain('not found')

    const second = (await handleProposeStrReplace({
      ...params,
      toolCall: {
        toolCallId: '3',
        toolName: 'propose_str_replace',
        input: {
          path: 'src/math.ts',
          replacements: [
            { oldString: 'return a + b + 0', newString: 'return a + b + 1', allowMultiple: false },
          ],
        },
      } as any,
    })) as any
    expect(second.output[0].value.errorMessage).toBeUndefined()
    expect(second.output[0].value.unifiedDiff).toContain('return a + b + 1')
  })
})
