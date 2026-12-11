import { AnalyticsEvent } from '../constants/analytics-events'

/**
 * Which analytics events get mirrored into the Axiom logs dataset.
 *
 * Axiom is the SQL-queryable copy for debugging/ops, where a handful of
 * extremely high-volume, low-query-value browser auto-events would otherwise
 * dominate ingest cost and bury the events we actually query (named product
 * events, signups, logins, errors).
 *
 * `$snapshot` (session replay) alone is the bulk of ingest. Autocapture,
 * heatmaps and web-vitals are similar noise in APL. Everything else —
 * `$pageview`, `$identify`, `$exception`, `$rageclick`, and all non-`$` named
 * events — is kept.
 */
export const AXIOM_MIRROR_DENYLIST: ReadonlySet<string> = new Set([
  '$snapshot',
  '$autocapture',
  '$heatmap',
  '$$heatmap',
  '$web_vitals',
  '$pageleave',
  // Engaged-time heartbeat: one event per user per minute across every surface.
  // High volume, low debug value, and PostHog is the system of record for the
  // metric — keep it out of the Axiom mirror to control ingest cost.
  'product_active_minute',
])

/** True if this analytics event should be copied into the Axiom logs dataset. */
export function shouldMirrorAnalyticsEvent(
  eventName: string | null | undefined,
): boolean {
  if (!eventName) return true
  return !AXIOM_MIRROR_DENYLIST.has(eventName)
}

/**
 * Analytics events never sent to PostHog. Each producer still mirrors them to
 * Axiom where it already did, so the alerts and APL readers keep working.
 *
 * PostHog bills per event and nothing there reads these: no saved insight, KPI
 * or dashboard script (checked 2026-12-11). The first group is read only from
 * Axiom; the second is read nowhere. Before adding a PostHog insight on one of
 * them, take it off this list.
 */
export const POSTHOG_DENYLIST: ReadonlySet<string> = new Set<string>([
  // Read from Axiom only (reliability page, ads dashboards, alert jobs).
  AnalyticsEvent.ADS_IMPRESSION_RECORDED,
  AnalyticsEvent.CLI_HELPER_PROCESS_FLOOD,
  AnalyticsEvent.DESKTOP_HELPER_PROCESS_FLOOD,
  AnalyticsEvent.DESKTOP_EVENT_LOOP_HEALTH,
  'desktop.shell_gone',
  AnalyticsEvent.DESKTOP_AD_SHOWN,
  AnalyticsEvent.DESKTOP_AD_DENSITY,
  'cloud_chat_stream_stage', // CLOUD_CHAT_STREAM_STAGE_EVENT (freebuff/web)
  // Read nowhere.
  'desktop.shell_lifetime_recovered',
  'desktop.auth_storage',
  'desktop.orchestrator_restart',
  'hook.ran',
  AnalyticsEvent.FREEBUFF_CHAT_ADS_AD_SHOWN,
  AnalyticsEvent.FREEBUFF_CHAT_TITLE_GENERATED,
  AnalyticsEvent.FREEBUFF_COMPANION,
  AnalyticsEvent.FREEBUFF_NOTIFICATION_INBOX,
  AnalyticsEvent.FREEBUFF_ATTRIBUTED,
  AnalyticsEvent.FREEBUFF_REDDIT_FUNNEL_LOGIN,
  AnalyticsEvent.FREEBUFF_REDDIT_FUNNEL_SIGN_UP,
  AnalyticsEvent.FREEBUFF_REDDIT_FUNNEL_FIRST_PROMPT,
  AnalyticsEvent.FREEBUFF_REDDIT_FUNNEL_RETENTION_1D,
  AnalyticsEvent.FREEBUFF_REDDIT_FUNNEL_RETENTION_7D,
  AnalyticsEvent.FREEBUFF_REDDIT_FUNNEL_RETENTION_24D,
  AnalyticsEvent.FREEBUFF_REDDIT_FUNNEL_GRAVITY_AD_CLICK,
  AnalyticsEvent.FINGERPRINT_GENERATED,
  AnalyticsEvent.CHAT_COMPLETIONS_AUTH_ERROR,
  AnalyticsEvent.CHAT_COMPLETIONS_VALIDATION_ERROR,
  AnalyticsEvent.LOGS_INGEST_AUTH_ERROR,
  AnalyticsEvent.LOGS_INGEST_VALIDATION_ERROR,
  AnalyticsEvent.USAGE_API_AUTH_ERROR,
  AnalyticsEvent.ADS_API_AUTH_ERROR,
  AnalyticsEvent.WEB_SEARCH_RATE_LIMITED,
  AnalyticsEvent.WEB_FETCH_RATE_LIMITED,
  AnalyticsEvent.WEB_FETCH_ERROR,
  AnalyticsEvent.GRAVITY_INDEX_REQUEST,
])

/** True if this analytics event should be sent to PostHog. */
export function shouldSendToPostHog(
  eventName: string | null | undefined,
): boolean {
  return !eventName || !POSTHOG_DENYLIST.has(eventName)
}
