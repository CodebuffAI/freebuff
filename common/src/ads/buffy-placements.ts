/**
 * Buffy's inline ad (docs/freebuff-buffy-mode.md, "Ads"): the reply's ad drawn as one more of
 * Buffy's bubbles. Each app has its own id, so delivery, Gravity and reporting tell Buffy apart
 * from Chat/Code. Gravity only, for now: no first-party or house campaign targets these ids, and
 * none inherits the Chat/Code source's campaigns (an empty target reaches nothing). Opening them
 * to our own ads is a product call (advertisers bought a coding chat, not Buffy); the source below
 * is what they would inherit from.
 *
 * One id per app, not a card and a link: the bubble is the only format Buffy draws.
 */
export const BUFFY_PLACEMENT_SOURCES = {
  'Inline-After-Buffy-Web': 'Inline-After-Agent-Web',
  'Inline-After-Buffy-iOS': 'Inline-After-Agent-iOS',
  'Inline-After-Buffy-Android': 'Inline-After-Agent-Android',
} as const

export type BuffyPlacementId = keyof typeof BUFFY_PLACEMENT_SOURCES

export const BUFFY_WEB_PLACEMENT_ID = 'Inline-After-Buffy-Web' satisfies BuffyPlacementId

export function isBuffyPlacement(
  id: string | null | undefined,
): id is BuffyPlacementId {
  return !!id && Object.hasOwn(BUFFY_PLACEMENT_SOURCES, id)
}
