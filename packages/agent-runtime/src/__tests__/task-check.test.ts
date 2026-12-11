import { describe, expect, test } from 'bun:test'

import {
  BACKGROUND_WAKE_METADATA_KEY,
  TASK_CHECK_SAMPLE_RATE,
  TASK_CHECK_TOOL_NAME,
} from '@codebuff/common/constants/agent-turn-kpis'

import { checkTask, shouldCheckTask } from '../task-check'

import type { SummaryStream } from '../conversation-summary'
import type { Logger } from '@codebuff/common/types/contracts/logger'

describe('shouldCheckTask', () => {
  const drawn = () => 0
  const notDrawn = () => TASK_CHECK_SAMPLE_RATE

  test('a user turn drawn in the sample is checked', () => {
    expect(shouldCheckTask({ turnTallied: true, random: drawn })).toBe(true)
    expect(shouldCheckTask({ turnTallied: true, random: notDrawn })).toBe(false)
  })

  test('a turn that is not a user turn is never checked', () => {
    expect(shouldCheckTask({ turnTallied: false, random: drawn })).toBe(false)
  })

  test('a wake nobody sent is never checked: it is no task the user set', () => {
    expect(
      shouldCheckTask({
        turnTallied: true,
        metadata: { [BACKGROUND_WAKE_METADATA_KEY]: '1' },
        random: drawn,
      }),
    ).toBe(false)
    expect(
      shouldCheckTask({
        turnTallied: true,
        metadata: { freebuff_buffy_run: '1' },
        random: drawn,
      }),
    ).toBe(true)
  })
})

describe('checkTask', () => {
  function recordingLogger() {
    const lines: { data: Record<string, unknown>; msg: string }[] = []
    const log = (data: unknown, msg?: unknown) =>
      lines.push({ data: data as Record<string, unknown>, msg: String(msg) })
    return {
      logger: { debug: log, info: log, warn: log, error: log } as unknown as Logger,
      lines,
    }
  }
  type Chunk =
    | { type: 'text'; text: string }
    | { type: 'error'; message: string }
    | { type: 'tool-call'; toolName: string; toolCallId: string; input: unknown }
  function replying(chunks: Chunk[]): SummaryStream {
    return (() =>
      (async function* () {
        for (const chunk of chunks) yield chunk
      })()) as unknown as SummaryStream
  }
  const history = [] as never[]

  const call = (input: unknown): Chunk => ({
    type: 'tool-call',
    toolName: TASK_CHECK_TOOL_NAME,
    toolCallId: 'c1',
    input,
  })

  test('the tool call is the answer, with its feedback cleaned', async () => {
    const { logger, lines } = recordingLogger()
    const items = [' No tool to open a PR. ', '', 'a', 'b', 'c']
    expect(
      await checkTask({ history, system: 's', logger, stream: replying([call({ delivered: 'no', feedback: items })]) }),
    ).toEqual({ answer: 'no', feedback: ['No tool to open a PR.', 'a', 'b'] })
    expect(lines).toEqual([])
  })

  test('a tool call with input that does not parse is no answer', async () => {
    const { logger, lines } = recordingLogger()
    expect(
      await checkTask({ history, system: 's', logger, stream: replying([call({ delivered: 'maybe' }), { type: 'text', text: 'yes' }]) }),
    ).toBeNull()
    expect(lines).toEqual([
      expect.objectContaining({ data: expect.objectContaining({ metric: 'task_check_unanswered', reason: 'invalid_tool_input' }) }),
    ])
  })

  test('a one-word answer without the tool still counts, with no feedback', async () => {
    const { logger, lines } = recordingLogger()
    expect(await checkTask({ history, system: 's', logger, stream: replying([{ type: 'text', text: 'Yes' }]) })).toEqual({ answer: 'yes', feedback: [] })
    expect(lines).toEqual([])
  })

  test('an unreadable reply is no answer, and says why at info', async () => {
    const { logger, lines } = recordingLogger()
    const reply = 'The user asked for two things and one of them is done.'
    expect(await checkTask({ history, system: 's', logger, stream: replying([{ type: 'text', text: reply }]) })).toBeNull()
    expect(lines).toEqual([
      expect.objectContaining({
        data: expect.objectContaining({ metric: 'task_check_unanswered', reason: 'unreadable', replyChars: reply.length }),
      }),
    ])
  })

  test('a failed request is no answer, and says why at info', async () => {
    const { logger, lines } = recordingLogger()
    expect(
      await checkTask({ history, system: 's', logger, stream: replying([{ type: 'error', message: 'provider down' }]) }),
    ).toBeNull()
    expect(lines).toEqual([
      expect.objectContaining({ data: expect.objectContaining({ metric: 'task_check_unanswered', reason: 'error' }) }),
    ])
  })
})
