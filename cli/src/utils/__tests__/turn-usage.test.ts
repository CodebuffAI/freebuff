import { describe, expect, test } from 'bun:test'

import { createTurnUsageAccumulator } from '../turn-usage'

import type { AgentUsageData } from '@codebuff/common/types/contracts/llm'

const receipt = (usage: Partial<AgentUsageData>): AgentUsageData => ({
  inputTokens: 0,
  outputTokens: 0,
  cachedInputTokens: 0,
  totalTokens: 0,
  isRoot: true,
  ...usage,
})

describe('createTurnUsageAccumulator', () => {
  test('is empty before the first receipt', () => {
    expect(createTurnUsageAccumulator().get()).toBeUndefined()
  })

  test('sums a turn’s receipts and records cache reads as cacheReadInputTokens', () => {
    const usage = createTurnUsageAccumulator()
    usage.add(
      receipt({
        inputTokens: 1200,
        outputTokens: 80,
        cachedInputTokens: 1000,
        totalTokens: 1280,
      }),
    )
    usage.add(
      receipt({
        inputTokens: 30,
        outputTokens: 20,
        totalTokens: 50,
      }),
    )

    expect(usage.get()).toEqual({
      inputTokens: 1230,
      outputTokens: 100,
      cacheReadInputTokens: 1000,
      totalTokens: 1330,
    })
  })

  test('records reasoning tokens only when every receipt reported them', () => {
    const full = createTurnUsageAccumulator()
    full.add(receipt({ outputTokens: 10, totalTokens: 10, reasoningOutputTokens: 4 }))
    full.add(receipt({ outputTokens: 5, totalTokens: 5, reasoningOutputTokens: 2 }))
    expect(full.get()?.reasoningOutputTokens).toBe(6)

    const partial = createTurnUsageAccumulator()
    partial.add(receipt({ outputTokens: 10, totalTokens: 10, reasoningOutputTokens: 4 }))
    partial.add(receipt({ outputTokens: 5, totalTokens: 5 }))
    expect(partial.get()).not.toHaveProperty('reasoningOutputTokens')
  })
})
