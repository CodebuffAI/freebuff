import {
  getUtcForZonedTime,
  getZonedParts,
  getZonedYmd,
} from '../util/zoned-time'

/**
 * The zone of the KPI wall's days (docs/project-kpis.md, "Days are
 * Pacific"): midnight to midnight in Los Angeles, as on the live wall. A KPI
 * over a source kept only per UTC day (a spend rollup's exact people count, a
 * vendor bill, the ads engine) sets `timeZone: 'UTC'` instead.
 */
export const KPI_TIME_ZONE = 'America/Los_Angeles'

/** A KPI's zone: its own `timeZone`, else {@link KPI_TIME_ZONE}. */
export function kpiTimeZone(kpi: { timeZone?: string }): string {
  return kpi.timeZone ?? KPI_TIME_ZONE
}

/** The `YYYY-MM-DD` day `at` falls on in `timeZone`. */
export function dayIn(at: Date, timeZone: string): string {
  return getZonedYmd(at, timeZone)
}

/** The hour of the day (0-23) `at` falls in, in `timeZone`. */
export function hourIn(at: Date, timeZone: string): number {
  return getZonedParts(at, timeZone).hour
}

/** Minutes since midnight in `timeZone` (a DST day has 23 or 25 hours, so
 *  the same minute on two days is the same wall-clock time, not the same
 *  share of the day). */
export function minuteOfDayIn(at: Date, timeZone: string): number {
  const { hour, minute } = getZonedParts(at, timeZone)
  return hour * 60 + minute
}

/** The instant `day` (`YYYY-MM-DD`) starts in `timeZone`. */
export function dayStartIn(day: string, timeZone: string): Date {
  const [year, month, date] = day.split('-').map(Number)
  return getUtcForZonedTime(
    { year: year!, month: month!, day: date! },
    timeZone,
    0,
    0,
  )
}

/** Whether a day a KPI has no row for is a real zero: a people or event count
 *  with nothing that day. A ratio, time, score or dollar figure, or an
 *  `average` over nothing (steps per turn, a daily measurement not taken
 *  yet), stays missing. */
export function zeroOnQuietDays(kpi: {
  unit: string
  average?: boolean
}): boolean {
  return (kpi.unit === 'users' || kpi.unit === 'count') && !kpi.average
}
