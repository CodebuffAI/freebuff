import { describe, expect, test } from 'bun:test'

import {
  BACKGROUND_WAKE_METADATA_KEY,
  TASK_CHECK_SAMPLE_RATE,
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
  function replying(chunks: Array<{ type: 'text'; text: string } | { type: 'error'; message: string }>): SummaryStream {
    return (() =>
      (async function* () {
        for (const chunk of chunks) yield chunk
      })()) as unknown as SummaryStream
  }
  const history = [] as never[]

  test('a one-word answer is read and logs nothing', async () => {
    const { logger, lines } = recordingLogger()
    expect(await checkTask({ history, system: 's', logger, stream: replying([{ type: 'text', text: 'Yes' }]) })).toBe('yes')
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
