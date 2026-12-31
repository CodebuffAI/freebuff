import { afterEach, expect, jest, spyOn, test } from 'bun:test'

import { onFakeRetryClock } from '../../../test/fake-retry-clock'
import { startAgentRun } from '../database'

import type { Logger } from '@codebuff/common/types/contracts/logger'

afterEach(() => jest.useRealTimers())

test('releases discarded retry bodies and still returns the successful run', async () => {
  const events: string[] = []
  const success = Response.json({ runId: 'retried-run' })
  let requests = 0
  const fetchImpl = Object.assign(
    async () => {
      const attempt = ++requests
      events.push(`request ${attempt}`)
      if (attempt === 3) return success
      return new Response(
        new ReadableStream({
          cancel() {
            events.push(`cancel ${attempt}`)
            if (attempt === 1) throw new Error('cleanup failed')
          },
        }),
        { status: 503 },
      )
    },
    { preconnect: globalThis.fetch.preconnect },
  )
  const fetchSpy = spyOn(globalThis, 'fetch').mockImplementation(fetchImpl)
  const logger = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  } as Logger

  try {
    const runId = await onFakeRetryClock(() =>
      startAgentRun({
        apiKey: 'fixture',
        agentId: 'fixture',
        ancestorRunIds: [],
        logger,
      }),
    )
    expect(runId).toBe('retried-run')
    expect(events).toEqual([
      'request 1',
      'cancel 1',
      'request 2',
      'cancel 2',
      'request 3',
    ])
    expect(success.bodyUsed).toBe(true)
  } finally {
    fetchSpy.mockRestore()
  }
})
