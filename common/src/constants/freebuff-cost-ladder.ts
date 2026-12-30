/**
 * THE COST LADDER (product, 2026-12-04, Victor): one slider instead of a
 * model picker and Daily hours, for new free accounts in two A/Bs
 * (`cost_ladder_2026_12`'s ladder arm at limited access and full access in
 * country tier 3; web/src/server/free-session/cost-ladder.ts). Tiers 1 and 2
 * are on Daily hours since 2026-12-19 (product, James); only an admin's or
 * tester's view puts them on it. The slider's label is the
 * model. There are no hours: the account's raw provider cost today decides
 * which stops are open.
 *
 *   Low        the free models (Beam first), endless
 *   Efficient  DeepSeek V4.1 Flash Slow, low reasoning
 *   High       DeepSeek V4.1 Flash Slow, more reasoning
 *   Max        DeepSeek V4.1 Flash, max reasoning: a plan's, except in
 *              country tiers 1 and 2 until their first threshold
 *   Ultra      the same, with subagents: as Max
 *
 * A chat starts on Efficient while it is open (product, 2026-12-06, Victor:
 * not High), and High is the person's to choose. High closes at the group's
 * first threshold and Efficient at its second, until the day resets. Each
 * close is a rate-limit popover over the slider with the way to a plan.
 *
 * Shared by the server (which enforces it) and the clients (which only draw
 * what the catalog's `costLadder` block says).
 */

import {
  FREEBUFF_DEEPSEEK_V4_FLASH_FAST_MODEL_ID,
  FREEBUFF_DEEPSEEK_V4_FLASH_MODEL_ID,
} from './freebuff-model-ids'

export const COST_LADDER_STOPS = [
  'low',
  'instant',
  'efficient',
  'high',
  'max',
  'ultra',
] as const
export type CostLadderStop = (typeof COST_LADDER_STOPS)[number]

/** Stops every free account can open. Max and Ultra are a plan's, except
 *  that free accounts in country tiers 1 and 2 have them until their first
 *  threshold (web's `COST_LADDER_THRESHOLDS`' `premiumUsd`). */
export const COST_LADDER_FREE_STOPS = ['low', 'efficient', 'high'] as const
export type CostLadderFreeStop = (typeof COST_LADDER_FREE_STOPS)[number]

export const COST_LADDER_STOP_COPY: Record<
  CostLadderStop,
  { label: string; tooltip: string }
> = {
  low: { label: 'Low', tooltip: 'Low model with endless usage' },
  // The unified slider's alone (`UNIFIED_LADDER_STOP_COPY`).
  instant: { label: 'Instant', tooltip: 'Answers right away, without thinking' },
  efficient: { label: 'Efficient', tooltip: 'Balanced model' },
  high: { label: 'High', tooltip: 'Slower model that thinks more' },
  max: { label: 'Max', tooltip: 'Powerful model with maximum reasoning' },
  ultra: { label: 'Ultra', tooltip: 'Ultra model with subagents and speed' },
}

/**
 * THE UNIFIED SLIDER (product, 2026-12-21, Victor: "a unified model slider
 * that will replace and be the central model slider logic for everyone"): one
 * set of stops, labels and rules for every account, with no hours. Behind an
 * admin's or tester's `unified` view until its rollout.
 *
 *   Low        the free models, endless. Limited access and tier 3 only
 *   Instant    DeepSeek V4.1 Flash, thinking off. Tiers 1 and 2 only
 *   Efficient  DeepSeek V4.1 Flash Slow, low reasoning
 *   High       DeepSeek V4.1 Flash, high reasoning
 *   Max        DeepSeek V4.1 Flash, max reasoning
 *   Ultra      DeepSeek V4.1 Flash, max reasoning, with subagents
 *
 * A stop keeps one effort name on the wire (Max sends `max`, Ultra `ultra`),
 * which names the stop; the completions route turns it into what the stop
 * runs (web's unified-ladder.ts), so a stop can change with no client release.
 */
export const UNIFIED_LADDER_STOP_COPY: Record<
  CostLadderStop,
  { label: string; tooltip: string }
> = {
  low: { label: 'Low', tooltip: 'Free models with endless usage' },
  instant: { label: 'Instant', tooltip: 'Answers right away, without thinking' },
  efficient: { label: 'Efficient', tooltip: 'Balanced model' },
  high: { label: 'High', tooltip: 'Thinks more, at full speed' },
  max: { label: 'Max', tooltip: 'Deepest thinking' },
  ultra: { label: 'Ultra', tooltip: 'Deepest thinking, with subagents' },
}

/** The stops an account's slider draws, by its group. */
export function unifiedLadderStops(
  group: CostLadderGroup,
): readonly CostLadderStop[] {
  return group === 'tier1' || group === 'tier2'
    ? ['instant', 'efficient', 'high', 'max', 'ultra']
    : ['low', 'efficient', 'high', 'max', 'ultra']
}

/** The highest stop an account's plan opens. In tiers 1 and 2 any plan opens
 *  Ultra (product, 2026-12-21, Victor); elsewhere Premium opens Max and Ultra
 *  opens Ultra. An early-user plan opens what the plan it matches does
 *  (Starter as Premium, Plus and Pro as Ultra). With no plan, tiers 1 and 2
 *  have Max until half the day's usage, everyone else ends at High. */
export function unifiedLadderPlanTop(
  group: CostLadderGroup,
  planTierId: string | null | undefined,
): 'high' | 'max' | 'ultra' {
  const tier12 = group === 'tier1' || group === 'tier2'
  if (!planTierId) return tier12 ? 'max' : 'high'
  if (tier12) return 'ultra'
  return planTierId === 'premium' || planTierId === 'starter' ? 'max' : 'ultra'
}

/** The plans that open a stop past the free ones. */
export const COST_LADDER_STOP_PLANS = ['premium', 'ultra'] as const
export type CostLadderStopPlan = (typeof COST_LADDER_STOP_PLANS)[number]

/** The paywall when another chat would run past the account's limit on chats
 *  at a time. "limit hit for today" and "chats at a time" are what the
 *  reliability classifier reads (freebuff/web's `reliability/queries.ts`). */
export function unifiedLadderParallelText(
  limit: number,
  /** A larger plan is on sale to the account. */
  upgrade = true,
): string {
  const more = upgrade ? ', or upgrade to run more' : ''
  return limit === 1
    ? `Rate limit hit for today. Run one chat at a time${more}.`
    : `Low runs ${limit} chats at a time. Wait for one to finish${more}.`
}

/** The free chain behind Low. An account on the ladder is told "Low", never
 *  which free model answers (product, 2026-12-22, Victor). */
export const COST_LADDER_FREE_MODEL_IDS = [
  'fbc/muse-ember-1.1-free',
  'fbc/beam-free',
  'fbc/nemotron-3.5-lightning',
  'fbc/glyph-cluster',
] as const

/** The ladder's own rows, by every id they answer to: Flash Slow (Efficient
 *  and High; `fbc/mimo-slow` is its legacy id) and the free chain (Low).
 *  They cost a ladder account no Freebucks. */
export const COST_LADDER_PRICED_FREE: ReadonlySet<string> = new Set([
  'fbc/deepseek-flash-slow',
  'fbc/mimo-slow',
  ...COST_LADDER_FREE_MODEL_IDS,
])

/** Max and Ultra's model, DeepSeek V4.1 Flash, by the ids a request names it
 *  with. It costs a ladder account no Freebucks either: the server runs it
 *  only inside the account's group's window for it (country tiers 1 and 2)
 *  and refuses it, or moves it to Efficient, everywhere else. */
export const COST_LADDER_PREMIUM_PRICED_FREE: ReadonlySet<string> = new Set([
  FREEBUFF_DEEPSEEK_V4_FLASH_MODEL_ID,
  FREEBUFF_DEEPSEEK_V4_FLASH_FAST_MODEL_ID,
  'fbc/deepseek-flash',
])

/** Whose thresholds apply: limited access, or full access by country tier. */
export const COST_LADDER_GROUPS = ['limited', 'tier1', 'tier2', 'tier3'] as const
export type CostLadderGroup = (typeof COST_LADDER_GROUPS)[number]

export function isCostLadderGroup(value: unknown): value is CostLadderGroup {
  return (COST_LADDER_GROUPS as readonly unknown[]).includes(value)
}

export function costLadderRank(stop: CostLadderStop): number {
  return COST_LADDER_STOPS.indexOf(stop)
}

/** Where a chat starts: Efficient while it is open, else Low. */
export function costLadderNewTabStop(
  top: CostLadderStop,
): CostLadderFreeStop {
  return top === 'low' ? 'low' : 'efficient'
}

/** The stop a send asking for `requested` runs on: never above `top`. */
export function costLadderClamp(
  requested: CostLadderStop,
  top: CostLadderStop,
): CostLadderStop {
  const rank = Math.min(costLadderRank(requested), costLadderRank(top))
  return COST_LADDER_STOPS[Math.max(0, rank)] ?? 'low'
}

/** The popover over the slider when a stop closes, or on a press on a
 *  closed or paid stop, beside its Upgrade button (product copy, 2026-12-06,
 *  Victor; shortened 2026-12-16: "the limit being hit for today / come back
 *  tomorrow or upgrade"; 2026-12-17, Victor: "to prevent model abuse"
 *  dropped, and "rate limit" for "limit"). "limit hit for today" is what the
 *  reliability classifier reads (freebuff/web's `reliability/queries.ts`). */
export function costLadderPopoverText(
  stop: CostLadderStop,
  reason: 'closed' | 'paid',
  /** The plan that opens it, on the unified slider. */
  plan?: CostLadderStopPlan,
  /** A larger plan is on sale to the account. */
  upgrade = true,
): string {
  const label = COST_LADDER_STOP_COPY[stop].label
  if (reason === 'paid' && plan)
    return `${label} needs the ${plan === 'ultra' ? 'Ultra' : 'Premium'} plan.`
  return reason === 'paid'
    ? `${label} needs a paid plan.`
    : `${label} rate limit hit for today. Come back tomorrow${upgrade ? ' or upgrade' : ''}.`
}

/**
 * An admin testing the ladder on its own account (Settings → Admin on
 * Freebuff Web; `freebuff_admin_cost_ladder_view`). The server serves the
 * account by it wherever the ladder is resolved, so it is the real thing,
 * enforcement included, not a picture.
 *
 *  - `arm`: `experiment` follows the account's own arm, `control` keeps it on
 *    the original picker, and `unified` puts it on the unified slider
 *    (`UNIFIED_LADDER_STOP_COPY`). Neither forced arm records an exposure.
 *  - `group`: the ladder's thresholds, whatever the account's access tier,
 *    country or plan; null keeps its own, and an account with none gets
 *    limited's.
 *  - `startUsd`: null is the live counter. A number is where today's cost
 *    starts, and the account's real use from then adds to it, so a stop can
 *    be left one turn from closing and closed for real.
 *  - `usageShare` (`unified` only): how much of today's limit is used, as a
 *    share of it (0.5 is half), in place of `startUsd`: no client knows the
 *    limits in dollars.
 *  - `activeThreads` (`unified` only): chats counted as running beside the
 *    real ones, so the limit on chats at a time can be met with one chat.
 *  - `dayEndsAt`: the day ends then instead of at Pacific midnight; after it,
 *    a new day starts at 0 and real use adds to it.
 */
export const COST_LADDER_ADMIN_ARMS = [
  'experiment',
  'unified',
  'control',
] as const
export type CostLadderAdminArm = (typeof COST_LADDER_ADMIN_ARMS)[number]

/** Whether an admin's view puts its account on the ladder. */
export function costLadderAdminArmOnLadder(
  arm: CostLadderAdminArm | null | undefined,
): boolean {
  return arm === 'unified'
}

/** A stored view's arm, or null for one this build does not know. The old
 *  ladder and its triple limits left testing on 2026-12-22 (product, Victor:
 *  "only test out this new system"), so a view saved on either is on the
 *  unified slider for the rest of its month. */
export function asCostLadderAdminArm(value: unknown): CostLadderAdminArm | null {
  if (value === 'ladder' || value === 'triple') return 'unified'
  return (COST_LADDER_ADMIN_ARMS as readonly unknown[]).includes(value)
    ? (value as CostLadderAdminArm)
    : null
}

/**
 * The plan an admin's view shows the paywall as held (`plan`): `none`, a
 * classic plan (an early-user plan once the new lineup shows), or Premium or
 * Ultra. Null keeps the account's own. The plans page and Billing read it
 * (web's subscriptions route), and buying is off while it stands, since
 * checkout acts on the real account. On the `unified` slider it also decides
 * which stops and which of a plan's own models are open; anywhere else it
 * grants nothing. `premium_held` and `ultra_held` are the two bought before
 * the slider, which keep their models.
 */
export const COST_LADDER_ADMIN_PLANS = [
  'none',
  'starter',
  'plus',
  'pro',
  'premium',
  'ultra',
  'premium_held',
  'ultra_held',
] as const
export type CostLadderAdminPlan = (typeof COST_LADDER_ADMIN_PLANS)[number]

export function isCostLadderAdminPlan(value: unknown): value is CostLadderAdminPlan {
  return (COST_LADDER_ADMIN_PLANS as readonly unknown[]).includes(value)
}

/** The plan a test plan shows as held (null: none), and whether it came from
 *  before the slider, so it keeps the models it was sold with. */
export function costLadderAdminHeldPlan(plan: CostLadderAdminPlan): {
  tierId: 'starter' | 'plus' | 'pro' | 'premium' | 'ultra' | null
  keepsModels: boolean
} {
  switch (plan) {
    case 'none':
      return { tierId: null, keepsModels: false }
    case 'premium':
    case 'ultra':
      return { tierId: plan, keepsModels: false }
    case 'premium_held':
      return { tierId: 'premium', keepsModels: true }
    case 'ultra_held':
      return { tierId: 'ultra', keepsModels: true }
    default:
      return { tierId: plan, keepsModels: true }
  }
}

export interface CostLadderAdminView {
  arm: CostLadderAdminArm
  group: CostLadderGroup | null
  plan: CostLadderAdminPlan | null
  startUsd: number | null
  usageShare?: number | null
  activeThreads?: number
  dayEndsAt: string | null
  setAt: string
  expiresAt: string
}

/** How long a view stands before it lapses by itself: Settings → Admin is a
 *  toggle the admin switches back, so a month, not a day. */
export const COST_LADDER_ADMIN_VIEW_HOURS = 24 * 30
