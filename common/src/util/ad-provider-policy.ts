/** Active ad providers: credentials and routing overrides cannot enable other networks. */
export function isAdProviderEnabled(provider: string): boolean {
  return (
    provider === 'gravity' || provider === 'first_party' || provider === 'house'
  )
}

/**
 * Wire semantics for Gravity no-fill responses:
 * - A release: HTTP 202 with `{ ad: null, release: true, release_reason }`
 *   (`isGravityReleaseEnvelope`) or a bodyless 205. Paid first-party or
 *   in-house ads may fill the slot.
 * - 204, an empty list, or any other non-released no-fill: only in-house ads
 *   may fill the slot.
 */
export const GRAVITY_RELEASED_NO_FILL_STATUS = 205

/** Gravity's release body; see `GRAVITY_RELEASED_NO_FILL_STATUS`. An envelope
 *  that carries an ad is not a release. */
export function isGravityReleaseEnvelope(payload: unknown): boolean {
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload))
    return false
  const envelope = payload as Record<string, unknown>
  return (
    envelope.release === true &&
    (envelope.ad === null || envelope.ad === undefined)
  )
}
