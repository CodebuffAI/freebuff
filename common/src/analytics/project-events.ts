import { AnalyticsEvent } from '../constants/analytics-events'
import { isProjectId, type ProjectId } from '../kpis/projects'

import type { Logger } from '../types/contracts/logger'

/**
 * The standard project KPI event (docs/project-kpis.md). Every project tracks
 * through this one event, `project_event`, with `project` and `action`, so the
 * KPI templates in packages/internal/src/kpis can count any project the same
 * way and nobody adds an analytics enum entry per feature.
 *
 * Track a USER INTENT or an outcome (created, opened, deploy_finished), never a
 * render or a poll. Properties stay bounded: enums, booleans, small numbers.
 * Never ids, paths, emails or prompt text.
 */

export type ProjectEventSurface =
  'web' | 'desktop' | 'mobile' | 'cli' | 'server'

export type ProjectEventProperties = {
  /** success | failure, for an action that can fail (successRate reads it). */
  result?: 'success' | 'failure'
  /** Milliseconds the action took, for latency KPIs. */
  duration_ms?: number
} & Record<string, string | number | boolean | null | undefined>

const ACTION = /^[a-z][a-z0-9_]{0,47}$/
const KEY = /^[a-z][a-z0-9_]{0,47}$/
const RESERVED = new Set(['project', 'action', 'surface'])
const MAX_STRING = 64
const MAX_PROPERTIES = 12

/**
 * The properties a `project_event` carries, or an error naming what is wrong.
 * Both helpers (server and browser) send exactly this, so the KPI queries can
 * rely on its shape.
 */
export function buildProjectEvent(
  project: ProjectId,
  action: string,
  surface: ProjectEventSurface,
  properties: ProjectEventProperties = {},
):
  | { ok: true; properties: Record<string, string | number | boolean | null> }
  | { ok: false; error: string } {
  if (!isProjectId(project))
    return { ok: false, error: `unknown project "${project}"` }
  if (!ACTION.test(action))
    return { ok: false, error: `action "${action}" is not snake_case` }
  const out: Record<string, string | number | boolean | null> = {}
  let count = 0
  for (const [key, value] of Object.entries(properties)) {
    if (value === undefined) continue
    if (!KEY.test(key) || RESERVED.has(key))
      return { ok: false, error: `property "${key}" is not allowed` }
    if (typeof value === 'string' && value.length > MAX_STRING)
      return {
        ok: false,
        error: `property "${key}" is longer than ${MAX_STRING}`,
      }
    if (typeof value === 'number' && !Number.isFinite(value))
      return { ok: false, error: `property "${key}" is not a finite number` }
    if (++count > MAX_PROPERTIES)
      return { ok: false, error: `more than ${MAX_PROPERTIES} properties` }
    out[key] = value
  }
  return { ok: true, properties: { ...out, project, action, surface } }
}

/**
 * Server-side `project_event` (web, freebuff/web and jobs servers; Desktop's
 * server sends the same properties through its own `analytics.track`). The
 * user is the canonical user id, as for every server event. A bad call is
 * logged and dropped, never thrown: tracking must not break the feature.
 */
export async function trackProjectEvent(params: {
  project: ProjectId
  action: string
  userId: string
  properties?: ProjectEventProperties
  surface?: ProjectEventSurface
  logger: Logger
}): Promise<void> {
  const built = buildProjectEvent(
    params.project,
    params.action,
    params.surface ?? 'server',
    params.properties,
  )
  if (!built.ok) {
    params.logger.warn(
      { project: params.project, action: params.action, error: built.error },
      'project_event dropped',
    )
    return
  }
  // Loaded lazily: the browser helper imports this module for
  // `buildProjectEvent`, and the server analytics client must stay out of it.
  const { trackEvent } = await import('../analytics')
  trackEvent({
    event: AnalyticsEvent.PROJECT_EVENT,
    userId: params.userId,
    properties: built.properties,
    logger: params.logger,
  })
}
