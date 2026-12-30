import { isFreebuffLimitedTierPlanOnlyModelId } from '../constants/freebuff-models'
import { isFreebuffSubscriptionProModelId } from '../constants/freebuff-subscriptions'
import type { FreebuffAccessTier } from '../constants/freebuff-models'
import type { FreebuffFreebucksInfo } from '../types/freebuff-session'
import { applyFreebucksPriceChanges } from './freebuff-price-changes'
import { freebucksRowPrice } from './freebuff-price-order'
import { getFreebuffModelMeter } from './freebuff-session-pools'

/**
 * Whether a picker must draw this row LOCKED: a paid-only row
 * (FREEBUFF_SUBSCRIPTION_PRO_MODEL_IDS) and an account without a live plan.
 *
 * Listed, not hidden — the thing standing between the user and the row is a
 * plan we sell, and hiding it gives the upgrade nothing to point at. A locked
 * row shows no Freebucks price (a figure beside a row Freebucks cannot open
 * reads as the way in) and a press opens the plans page instead of starting a
 * session. The server refuses the admission on every surface regardless
 * (`checkProOnlyModel`, `requiresSubscription: true`); this only decides what
 * the picker draws.
 *
 * `hasPaidSubscription` must be the SERVER's verdict — `subscription.tierId`
 * on the session response — never a local belief.
 */
export function freebuffPlanRequired(
  modelId: string,
  hasPaidSubscription: boolean,
  /** The session response's Freebucks block, when the caller has it. Its
   *  `planRequiredModelIds` is the SERVER's per-viewer verdict and wins over
   *  the static list: it also locks the rows a plan unlocks at LIMITED
   *  access (FREEBUFF_LIMITED_TIER_PLAN_ONLY_MODEL_IDS) for a viewer there. */
  freebucks?: Pick<FreebuffFreebucksInfo, 'planRequiredModelIds'> | null,
  /** The access tier the session response resolved to. Only read when the
   *  server sent no verdict (no Freebucks block, a balance that is
   *  unavailable, an older server): at LIMITED access the fallback is then
   *  the same list the server would have sent there,
   *  FREEBUFF_LIMITED_TIER_PLAN_ONLY_MODEL_IDS. Since 2026-09-30 the limited
   *  catalog LISTS those rows to an account without a plan, so falling back
   *  to the full-access paid-only list would draw GPT-6 Luna and MiMo 2.6 Pro
   *  as ordinary, startable rows that admission then refuses. */
  accessTier?: FreebuffAccessTier | null,
): boolean {
  if (hasPaidSubscription) return false
  const serverVerdict = freebucks?.planRequiredModelIds
  if (serverVerdict) return serverVerdict.includes(modelId)
  if (accessTier === 'limited' && isFreebuffLimitedTierPlanOnlyModelId(modelId))
    return true
  return isFreebuffSubscriptionProModelId(modelId)
}

/**
 * Whether a session on `modelId` hides its clock: no time left, countdown or
 * hour-end notice. The SERVER's per-viewer verdict (`untimedModelIds`), never
 * a local reading of tier or price; absent keeps the clock.
 */
export function freebuffSessionUntimed(
  modelId: string | undefined,
  freebucks: Pick<FreebuffFreebucksInfo, 'untimedModelIds'> | null | undefined,
): boolean {
  return (
    modelId !== undefined &&
    freebucks?.untimedModelIds?.includes(modelId) === true
  )
}

/** The locked row's short label, for a badge or a detail line. */
export const FREEBUFF_PLAN_REQUIRED_LABEL = 'Paid plan'

/** The locked row's sentence. Matches the server refusal's `availableHours`. */
export const FREEBUFF_PLAN_REQUIRED_LINE = 'Included with a paid plan.'

export type FreebucksRowIntent =
  | { kind: 'allow'; price: number | undefined; walletSpend: number }
  | { kind: 'paywall'; price: number; walletSpend: 0 }
  | { kind: 'confirm'; price: number; walletSpend: number; claimEarned?: true }
  | { kind: 'confirm'; price: undefined; walletSpend: undefined }

/** Advisory selection and admission policy. The caller supplies only a valid, unexpired session.
 * Null requires spending consent before trying admission; only undefined is legacy. */
export function freebucksRowIntent(
  freebucks: FreebuffFreebucksInfo | null | undefined,
  modelId: string,
  activeModelId: string | undefined,
): FreebucksRowIntent {
  const { budget, canStart } = getFreebuffModelMeter({
    model: modelId,
    freebucks,
  })
  const price = budget?.price
  if (modelId === activeModelId) return { kind: 'allow', price, walletSpend: 0 }
  if (freebucks === null)
    return { kind: 'confirm', price: undefined, walletSpend: undefined }
  if (!freebucks || price === undefined)
    return { kind: 'allow', price, walletSpend: 0 }
  if (!canStart) return { kind: 'paywall', price, walletSpend: 0 }
  // Full access is never asked: no wallet, claim or session-ending question.
  if (freebucks.spendWithoutAsking) return { kind: 'allow', price, walletSpend: 0 }
  if (freebucks.balance < price && freebucks.quotaExempt)
    return { kind: 'allow', price, walletSpend: 0 }
  const walletSpend = Math.max(0, price - freebucks.daily.remaining)
  if (freebucks.balance < price)
    return { kind: 'confirm', price, walletSpend, claimEarned: true }
  return activeModelId !== undefined || walletSpend > 0
    ? { kind: 'confirm', price, walletSpend }
    : { kind: 'allow', price, walletSpend }
}

/**
 * The wallet hours a new session on `modelId` would spend, as the send gate asks about them
 * (freebuff/web `server/workspace/send-gate.ts`). The one copy of the question: admission charges
 * the daily pool first and the wallet after it, and asks nobody, so a send that would reach the
 * wallet is stopped here until the user approves at least `walletSpend`.
 *
 * `price` is what admission charges: the dated and off-peak quote less the solo discount
 * (`freebucksRowPrice`; none on a Powerful `section`). Null for an unpriced row or no snapshot:
 * nothing to ask, and admission still refuses what the account cannot pay for. Zero for an
 * account the server never asks (`spendWithoutAsking`) or that runs past its balance
 * (`quotaExempt`). `affordable` false: the account cannot pay for the hour at all, which
 * admission refuses in its own words, so nothing is asked.
 */
export function freebucksSendWalletSpend(
  freebucks: FreebuffFreebucksInfo | null | undefined,
  modelId: string,
  section?: string,
  now = Date.now(),
): { price: number; walletSpend: number; affordable: boolean } | null {
  if (!freebucks) return null
  const info = applyFreebucksPriceChanges(freebucks, now)
  const { price } = freebucksRowPrice(info, modelId, info.prices[modelId], section)
  if (price === undefined) return null
  // What admission can draw on (`getFreebuffModelMeter`'s `canStart`): never a question about an
  // hour it would refuse after the user said yes.
  const affordable = info.quotaExempt === true || info.balance + (info.claimableGrantFreebucks ?? 0) >= price
  if (info.spendWithoutAsking) return { price, walletSpend: 0, affordable }
  if (info.quotaExempt && info.balance < price) return { price, walletSpend: 0, affordable }
  return { price, walletSpend: Math.max(0, price - Math.max(0, info.daily.remaining)), affordable }
}
