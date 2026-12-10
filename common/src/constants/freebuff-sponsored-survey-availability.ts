/** Sponsored surveys are paused. One shared flag gates their UI and API entry points.
 * Keep the stored campaigns and implementation so the format can be revisited.
 * Profile surveys are a separate feature and do not use this flag.
 */
export const SPONSORED_SURVEYS_ENABLED: boolean = false
