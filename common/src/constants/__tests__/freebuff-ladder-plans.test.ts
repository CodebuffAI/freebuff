import { describe, expect, test } from 'bun:test'

import {
  FREEBUFF_LADDER_PLAN_COPY,
  FREEBUFF_LADDER_PLAN_PERKS,
  FREEBUFF_LADDER_SUBSCRIPTION_TIERS,
  FREEBUFF_SUBSCRIPTION_TIERS,
  FREEBUFF_ULTRA_PRO_PLAN,
  freebuffEarlyUserPlan,
  freebuffPlanInLineup,
  freebuffPlanOpensUltra,
  freebuffSubscriptionLineup,
  freebuffSubscriptionMrrUsd,
  freebuffSubscriptionPoolTierId,
  freebuffSubscriptionTier,
  freebuffSubscriptionTierRank,
  isFreebuffLadderSubscriptionTier,
  nextFreebuffSubscriptionTier,
  nextFreebuffSubscriptionTierInLineup,
} from '../freebuff-subscriptions'

describe("the cost ladder's plans", () => {
  test('Premium is $15 and Ultra $25 a month, first month $8 and $16', () => {
    expect(FREEBUFF_LADDER_SUBSCRIPTION_TIERS.map((t) => [t.id, t.priceUsd, t.introPriceUsd])).toEqual([
      ['premium', 15, 8],
      ['ultra', 25, 16],
    ])
  })

  test('they are found by id, but the classic lineup is unchanged', () => {
    expect(freebuffSubscriptionTier('premium')?.displayName).toBe('Premium')
    expect(freebuffSubscriptionTier('ultra')?.displayName).toBe('Ultra')
    expect(FREEBUFF_SUBSCRIPTION_TIERS.map((t) => t.id)).toEqual(['starter', 'plus', 'pro'])
    expect(freebuffSubscriptionLineup(false)).toBe(FREEBUFF_SUBSCRIPTION_TIERS)
    expect(freebuffSubscriptionLineup(true).map((t) => t.id)).toEqual(['premium', 'ultra'])
  })

  test("Premium grants Starter's pools and Ultra Plus's", () => {
    const pools = (id: string) => {
      const t = freebuffSubscriptionTier(id)!
      return [t.dailySessions, t.fiveDaySessions, t.monthlySessions, t.dailyPremiumSessions]
    }
    expect(pools('premium')).toEqual(pools('starter'))
    expect(pools('ultra')).toEqual(pools('plus'))
    expect(freebuffSubscriptionPoolTierId('premium')).toBe('starter')
    expect(freebuffSubscriptionPoolTierId('ultra')).toBe('plus')
    expect(freebuffSubscriptionPoolTierId('pro')).toBe('pro')
    // Freebucks pricing through the pool tier: freebuff-freebucks.test.ts
    // (export-excluded, like the module).
  })

  test('ranks and the next plan stay inside a lineup', () => {
    expect(freebuffSubscriptionTierRank('premium')).toBeLessThan(freebuffSubscriptionTierRank('ultra'))
    expect(nextFreebuffSubscriptionTier('premium')?.id).toBe('ultra')
    expect(nextFreebuffSubscriptionTier('ultra')).toBeUndefined()
    expect(nextFreebuffSubscriptionTier('starter')?.id).toBe('plus')
    expect(nextFreebuffSubscriptionTierInLineup(null, true)?.id).toBe('premium')
    expect(nextFreebuffSubscriptionTierInLineup(null, false)?.id).toBe('starter')
    // A classic holder sold the ladder is offered only a larger plan on it.
    expect(nextFreebuffSubscriptionTierInLineup('starter', true)?.id).toBe('ultra')
    expect(nextFreebuffSubscriptionTierInLineup('plus', true)).toBeUndefined()
    expect(nextFreebuffSubscriptionTierInLineup('pro', true)).toBeUndefined()
  })

  test('only a lineup\'s own plans may be bought on it', () => {
    for (const id of ['premium', 'ultra']) {
      expect(freebuffPlanInLineup(id, true)).toBe(true)
      expect(freebuffPlanInLineup(id, false)).toBe(false)
    }
    for (const id of ['starter', 'plus', 'pro']) {
      expect(freebuffPlanInLineup(id, true)).toBe(false)
      expect(freebuffPlanInLineup(id, false)).toBe(true)
    }
  })

  test("a Starter or Plus holder is never sold the plan it already is; Pro keeps both", () => {
    expect(freebuffPlanInLineup('premium', true, 'starter')).toBe(false)
    expect(freebuffPlanInLineup('ultra', true, 'starter')).toBe(true)
    expect(freebuffPlanInLineup('ultra', true, 'plus')).toBe(false)
    expect(freebuffPlanInLineup('premium', true, 'plus')).toBe(true)
    expect(freebuffPlanInLineup('premium', true, 'pro')).toBe(true)
    expect(freebuffPlanInLineup('ultra', true, 'pro')).toBe(true)
    // The classic control keeps its own upgrades.
    expect(freebuffPlanInLineup('plus', false, 'starter')).toBe(true)
  })

  test('Ultra Pro is secret: in no lineup, no tier, so never priced or sold', () => {
    expect(freebuffPlanInLineup(FREEBUFF_ULTRA_PRO_PLAN.id, true)).toBe(false)
    expect(freebuffPlanInLineup(FREEBUFF_ULTRA_PRO_PLAN.id, false)).toBe(false)
    // The Stripe price map and checkout both drop an id with no tier.
    expect(freebuffSubscriptionTier(FREEBUFF_ULTRA_PRO_PLAN.id)).toBeUndefined()
    // "More usage than Ultra" is Pro's pools against Ultra's.
    const pro = freebuffSubscriptionTier('pro')!
    const ultra = freebuffSubscriptionTier('ultra')!
    expect(pro.dailySessions).toBeGreaterThan(ultra.dailySessions)
    expect(pro.monthlySessions).toBeGreaterThan(ultra.monthlySessions)
  })

  test('a classic plan is an early-user plan at the price it pays', () => {
    const plan = (id: string, interval: 'monthly' | 'yearly') => {
      const p = freebuffEarlyUserPlan(id, interval)
      return p && [p.equivalentId, p.priceUsd, p.kind]
    }
    expect(plan('starter', 'monthly')).toEqual(['premium', 8, 'discount'])
    expect(plan('plus', 'monthly')).toEqual(['ultra', 25, 'exclusive'])
    expect(plan('plus', 'yearly')).toEqual(['ultra', 235, 'discount'])
    expect(plan('pro', 'monthly')).toEqual(['ultra_pro', 60, 'secret'])
    expect(freebuffEarlyUserPlan('premium', 'monthly')).toBeNull()
    expect(freebuffEarlyUserPlan(null, 'monthly')).toBeNull()
  })

  test('only Ultra opens Ultra reasoning', () => {
    expect(freebuffPlanOpensUltra('ultra')).toBe(true)
    for (const id of ['premium', 'starter', 'plus', 'pro', null]) expect(freebuffPlanOpensUltra(id)).toBe(false)
    expect(isFreebuffLadderSubscriptionTier('premium')).toBe(true)
    expect(isFreebuffLadderSubscriptionTier('starter')).toBe(false)
  })

  test('MRR counts a ladder plan at its own price', () => {
    expect(freebuffSubscriptionMrrUsd({ tier: 'premium', billingInterval: 'monthly', source: 'stripe' })).toBe(15)
    expect(freebuffSubscriptionMrrUsd({ tier: 'ultra', billingInterval: 'monthly', source: 'stripe' })).toBe(25)
  })

  test('each plan has its pitch and three features, with no hours', () => {
    for (const tier of FREEBUFF_LADDER_SUBSCRIPTION_TIERS) {
      const copy = FREEBUFF_LADDER_PLAN_COPY[tier.id as 'premium' | 'ultra']
      expect(copy.features).toHaveLength(3)
      expect(`${copy.pitch} ${copy.features.join(' ')}`).not.toMatch(/hour/i)
    }
    expect(FREEBUFF_LADDER_PLAN_PERKS).toHaveLength(3)
    expect(FREEBUFF_LADDER_PLAN_PERKS.join(' ')).not.toMatch(/hour/i)
    expect(FREEBUFF_LADDER_PLAN_COPY.premium.pitch).toBe('Premium parallel usage all day long')
    expect(FREEBUFF_LADDER_PLAN_COPY.ultra.pitch).toBe('Parallel ultra agents running all day and night')
  })
})
