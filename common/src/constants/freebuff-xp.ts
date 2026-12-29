/**
 * How XP is earned (the Rewards page's XP system). One definition for the page
 * (`freebuff/web/src/lib/xp-rewards.ts`) and the server that counts it
 * (`packages/auth/src/xp.ts`).
 */

/** A friend you invited who counts (`countingReferralFriendsSql`). */
export const XP_PER_FRIEND = 1_000

/** Signing up through a friend's invite, once. */
export const XP_INVITED_BONUS = 1_000

/** The XP that unlocks custom themes, like a friend or a subscription does. */
export const XP_THEMES_UNLOCK = 1_000

/**
 * Automated XP claims (docs/freebuff-xp.md, "Automated claims"). While false
 * nothing of it runs: claims wait for a person, the admin queue and Rewards
 * page read as before, and the store ignores reward links.
 */
export const XP_AUTO_CLAIMS_ENABLED = false

/**
 * The one-time gift cards for claims still waiting on the retired 3,000 and
 * 5,000 XP levels (docs/freebuff-xp.md, "Legacy gift cards"). While false
 * those claims wait for a person, as before. It needs automated claims on.
 */
export const XP_LEGACY_GIFT_CARDS_ENABLED = false

/**
 * One-time XP, each awarded once per account. `desktop` and `mobile` are the
 * first sign-in to the Desktop app and to either phone app (iOS or Android).
 */
export const XP_ONE_TIME = {
  discord: 500,
  site: 500,
  github: 500,
  /** Proving a work address with an emailed code. */
  work_email: 500,
  desktop: 1_000,
  mobile: 1_000,
} as const
export type XpOneTimeKey = keyof typeof XP_ONE_TIME

/** Whether the "Verify work email" quest is offered: `false` hides its row and unregisters its two calls. */
export const WORK_EMAIL_QUEST = true

/** A post about Freebuff, once per platform (`xp_social_post`). */
export const XP_SOCIAL_POST = 1_000

/**
 * The retired Product Hunt quest's XP, still counted for accounts that earned
 * it (docs/freebuff-xp.md, "Product Hunt").
 */
export const XP_PRODUCT_HUNT = 2_000

/** What it counts at limited access, not the usual fortieth (50). */
export const XP_PRODUCT_HUNT_LIMITED = 100

/** The XP an earned Product Hunt quest counts at a tier. */
export function productHuntXpAtTier(
  tier: 'full' | 'limited' | null | undefined,
): number {
  return tier === 'limited' ? XP_PRODUCT_HUNT_LIMITED : XP_PRODUCT_HUNT
}

/** Where a post about Freebuff earns XP. */
export const SOCIAL_POST_PLATFORMS = [
  'tiktok',
  'x',
  'instagram',
  'facebook',
] as const
export type SocialPostPlatform = (typeof SOCIAL_POST_PLATFORMS)[number]

/**
 * When every new GitHub connection began writing its own award
 * (`awardGitHubXp`, #12041). A legacy `github_connection` made before it
 * earns on read instead, so it also holds its GitHub account's award.
 */
export const GITHUB_XP_WRITER_LIVE = '2026-11-26T02:00:00Z'

/**
 * The XP one day of a streak earns, for the `streakDay`th day (1-based):
 * 5 a day in week 1, 5 more each week after, 25 a day from week 5 on.
 * A broken streak starts again at day 1.
 */
export function dailyStreakXp(streakDay: number): number {
  if (streakDay < 1) return 0
  const week = Math.ceil(streakDay / 7)
  return Math.min(week * 5, 25)
}

/**
 * Limited access earns a fortieth of every XP amount here, rounded to the
 * nearest 5 and never under 1 (an invite is 25, a streak day 1); each level
 * needs the same XP at either tier. Applied to each amount as it is earned,
 * never to a sum, and at the tier of the request that reads it.
 */
export function xpAtTier(
  xp: number,
  tier: 'full' | 'limited' | null | undefined,
): number {
  if (tier !== 'limited' || xp <= 0) return xp
  return Math.max(1, Math.round(xp / 200) * 5)
}

/** One-time XP for reaching a streak of `days`. */
export const XP_STREAK_MILESTONES = [
  { days: 7, xp: 250 },
  { days: 30, xp: 1_000 },
  { days: 100, xp: 3_000 },
  { days: 365, xp: 10_000 },
] as const

export type XpStreakMilestone = (typeof XP_STREAK_MILESTONES)[number]
