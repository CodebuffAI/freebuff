/**
 * How far through the day each project KPI's count had got, hour by hour, for
 * today and yesterday (docs/project-kpis.md, "The wall"). The hourly
 * snapshot records today's value so far; the wall projects today as today so
 * far × yesterday's total ÷ yesterday at the same time of day, so a count
 * never dips at midnight. Days and minutes are in the KPI's own zone
 * (`kpiTimeZone`).
 */

/** `days[day][project/kpi]`: `[minute of the KPI's day, value so far]`. */
export type KpiPace = {
  v: 1
  days: Record<string, Record<string, [number, number][]>>
}

/** v2: days and minutes in each KPI's zone (v1's were UTC). */
export const KPI_PACE_KEY = 'kpi-pace:v2'

/** A recorded point this far from the asked time of day still counts: runs
 *  are hourly, so one is always within half an hour on a normal day. */
export const PACE_TOLERANCE_MINUTES = 45

/**
 * A KPI that adds up over the day (people, counts, dollars) and shows today
 * as it fills: its value so far grows toward the day's total, so the wall
 * projects it by pace. A ratio, score, time or average (cost per turn) is not
 * paced: today so far is already the best guess at the whole day.
 */
export function isPaced(kpi: {
  unit: string
  settleDays: number
  daily?: boolean
  average?: boolean
}): boolean {
  return (
    ['users', 'count', 'usd'].includes(kpi.unit) &&
    !kpi.average &&
    kpi.settleDays === 0 &&
    !kpi.daily
  )
}

/** A copy with `value` recorded for `key` on `day` at `minute`, replacing a
 *  point within the same hour, and only `keepDays` kept. */
export function recordPace(
  pace: KpiPace | null,
  point: { day: string; key: string; minute: number; value: number },
  keepDays: readonly string[],
): KpiPace {
  const days: KpiPace['days'] = {}
  for (const day of keepDays) {
    const kept = pace?.days[day]
    if (kept) days[day] = { ...kept }
  }
  if (!keepDays.includes(point.day)) return { v: 1, days }
  const byKey = (days[point.day] ??= {})
  const hour = Math.floor(point.minute / 60)
  byKey[point.key] = [
    ...(byKey[point.key] ?? []).filter(([m]) => Math.floor(m / 60) !== hour),
    [point.minute, point.value] as [number, number],
  ].sort((a, b) => a[0] - b[0])
  return { v: 1, days }
}

/** The value recorded for `key` on `day` nearest `minute`, within
 *  {@link PACE_TOLERANCE_MINUTES}; null when there is none. */
export function paceAt(
  pace: KpiPace | null,
  day: string,
  key: string,
  minute: number,
): number | null {
  let best: [number, number] | null = null
  for (const point of pace?.days[day]?.[key] ?? []) {
    const gap = Math.abs(point[0] - minute)
    if (
      gap <= PACE_TOLERANCE_MINUTES &&
      (!best || gap < Math.abs(best[0] - minute))
    )
      best = point
  }
  return best ? best[1] : null
}
