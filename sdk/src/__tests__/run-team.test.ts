import { describe, expect, test } from 'bun:test'

import { runTeam } from '../run-team'

import type { CodebuffClient } from '../client'
import type { RunState } from '../run-state'

function fakeClient(run: CodebuffClient['run']): CodebuffClient {
  return { run } as unknown as CodebuffClient
}

describe('runTeam', () => {
  test('runs tasks at once and returns results in input order', async () => {
    let running = 0
    let peak = 0
    const client = fakeClient(async (options) => {
      peak = Math.max(peak, ++running)
      await new Promise((resolve) => setTimeout(resolve, 5))
      running -= 1
      return {
        output: { type: 'structuredOutput', value: { prompt: options.prompt } },
      } as unknown as RunState
    })
    const results = await runTeam(client, [
      { id: 'a', run: { agent: 'base', prompt: 'one' } },
      { id: 'b', run: { agent: 'base', prompt: 'two' } },
    ])
    expect(peak).toBe(2)
    expect(results.map((result) => result.id)).toEqual(['a', 'b'])
    expect(results[0]).toMatchObject({
      ok: true,
      runState: { output: { value: { prompt: 'one' } } },
    })
  })

  test('keeps one failed task from cancelling the others', async () => {
    const client = fakeClient(async (options) => {
      if (options.prompt === 'bad') throw new Error('boom')
      return {
        output: { type: 'structuredOutput', value: {} },
      } as unknown as RunState
    })
    const results = await runTeam(client, [
      { id: 'bad', run: { agent: 'base', prompt: 'bad' } },
      { id: 'good', run: { agent: 'base', prompt: 'good' } },
    ])
    expect(results[0]).toMatchObject({ id: 'bad', ok: false })
    expect(results[1]).toMatchObject({ id: 'good', ok: true })
  })
})
