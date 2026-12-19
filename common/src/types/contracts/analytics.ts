import type { Logger } from './logger'
import type { AnalyticsEvent } from '../../constants/analytics-events'

export type TrackEventFn = (params: {
  event: AnalyticsEvent
  userId: string
  properties?: Record<string, any>
  /** The event's id: PostHog keeps one event per id, so a resend counts once. */
  uuid?: string
  logger: Logger
}) => void
