import { describe, expect, test } from 'bun:test'

import {
  COST_LADDER_THRESHOLDS,
  costLadderClamp,
  costLadderNewTabStop,
  costLadderPopoverText,
  costLadderTopOpen,
} from '../freebuff-cost-ladder'

describe('costLadderTopOpen', () => {
  const limited = COST_LADDER_THRESHOLDS.limited
  const tier3 = COST_LADDER_THRESHOLDS.tier3

  test('a day starts on High and closes High, then Efficient, at the thresholds', () => {
    expect(costLadderTopOpen(0, limited)).toBe('high')
    expect(costLadderTopOpen(0.0499, limited)).toBe('high')
    expect(costLadderTopOpen(0.05, limited)).toBe('efficient')
    expect(costLadderTopOpen(0.0999, limited)).toBe('efficient')
    expect(costLadderTopOpen(0.1, limited)).toBe('low')
    expect(costLadderTopOpen(4, limited)).toBe('low')
  })

  test('tier 3 gets twice the room', () => {
    expect(costLadderTopOpen(0.05, tier3)).toBe('high')
    expect(costLadderTopOpen(0.1, tier3)).toBe('efficient')
    expect(costLadderTopOpen(0.2, tier3)).toBe('low')
  })
})

test('a new tab starts on Efficient while it is open', () => {
  expect(costLadderNewTabStop('high')).toBe('efficient')
  expect(costLadderNewTabStop('efficient')).toBe('efficient')
  expect(costLadderNewTabStop('low')).toBe('low')
})

test('a request never runs above the top open stop', () => {
  expect(costLadderClamp('ultra', 'high')).toBe('high')
  expect(costLadderClamp('high', 'efficient')).toBe('efficient')
  expect(costLadderClamp('efficient', 'low')).toBe('low')
  expect(costLadderClamp('low', 'high')).toBe('low')
})

test('the popover names the stop and why', () => {
  expect(costLadderPopoverText('high', 'closed')).toBe(
    'High limit hit for today to prevent excessive spend & model abuse. Upgrade to unlock more reasoning, speed, & more.',
  )
  expect(costLadderPopoverText('efficient', 'closed')).toBe(
    'Efficient limit hit for today to prevent excessive spend & model abuse. Upgrade to unlock more reasoning, speed, & more.',
  )
  expect(costLadderPopoverText('max', 'paid')).toBe('Max needs a paid plan.')
})
