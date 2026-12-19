import { canonicalPlacementId } from './placement-aliases'

/**
 * Placement ids no client is served any more, but that an older client may
 * still ask for: the November sponsor breaks and the December display
 * formats below.
 *
 * The Spotlight and Intermission sponsor breaks were removed on 2026-11-12
 * (their experiment arms had been at 0% since the cadence holdout launched).
 * Published Desktop builds and stale browser tabs can still name them, so both
 * ad rails take these ids out of a request BEFORE any cap, book or network is
 * asked and answer what is left -- an empty `200` no-fill with
 * `no_fill_reason: placement_retired` when nothing is -- never a 4xx/5xx.
 * Without this a native `Desktop-Spotlight` request would resolve as an
 * unknown `inline` slot and could be filled with a text ad.
 *
 * The November ids are no longer registered anywhere else (`PLACEMENT_SLOTS`,
 * the Web copy table), so historical rows that carry them are plain strings:
 * nothing looks them up on a serve path.
 *
 * `Desktop-Spotlight:web` had already been retired on its own on 11-12
 * (Gravity never filled it).
 */
/**
 * The sponsor breaks removed on 2026-11-12. A campaign that stored one of
 * these targets bought a break, so it is still held to the break's copy
 * limits (`placementCampaignWriteIssue`).
 */
export const RETIRED_SPONSOR_BREAK_PLACEMENT_IDS: ReadonlySet<string> = new Set([
  'Desktop-Spotlight',
  'Desktop-Spotlight:web',
  'Desktop-Intermission',
  'Desktop-Intermission:web',
])

/**
 * RETIRED 2026-12-10: Desktop's two billboards (the sidebar card and the
 * right panel) and the Showcase sponsor break. NOT SOLD, NOT SERVED.
 *
 * - The sidebar billboard served until 2026-12-08, but no current client drew
 *   it (`WEB_SIDEBAR_AD_LIVE = false`). Its generated-artwork sweep is off.
 * - The right panel billboard last served on 2026-10-27, Showcase on
 *   2026-10-30 (`FREEBUFF_SHOWCASE_EXPERIMENT` is `off`).
 *
 * Unlike the November ids these are STILL REGISTERED (`PLACEMENT_SLOTS`,
 * `BILLBOARD_*`, `SPONSOR_BREAK_*`), only so historical delivery rows keep
 * their labels and old review receipts still verify. Every serve rail strips
 * them at ingress like the November ids, a campaign save drops them, and the
 * ads console neither offers nor lists them. Do not wire any of it back up:
 * delete the leftover code instead (docs/ads/README.md, "Retired formats").
 */
export const RETIRED_DISPLAY_PLACEMENT_IDS: ReadonlySet<string> = new Set([
  'Desktop-Billboard-Sidebar',
  'Desktop-Billboard-Sidebar:web',
  'Desktop-Billboard-Panel',
  'Desktop-Billboard-Panel:web',
  'Desktop-Showcase',
  'Desktop-Showcase:web',
])

export const RETIRED_AD_PLACEMENT_IDS: ReadonlySet<string> = new Set([
  ...RETIRED_SPONSOR_BREAK_PLACEMENT_IDS,
  ...RETIRED_DISPLAY_PLACEMENT_IDS,
])

export function isRetiredSponsorBreakPlacement(
  id: string | null | undefined,
): boolean {
  if (typeof id !== 'string' || id === '') return false
  return RETIRED_SPONSOR_BREAK_PLACEMENT_IDS.has(canonicalPlacementId(id))
}

export function isRetiredAdPlacement(id: string | null | undefined): boolean {
  if (typeof id !== 'string' || id === '') return false
  return RETIRED_AD_PLACEMENT_IDS.has(canonicalPlacementId(id))
}
