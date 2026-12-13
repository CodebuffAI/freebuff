import {
  PLACEMENT_SLOTS,
  SPONSOR_BREAK_CREATIVE_LIMITS,
} from '../constants/freebuff-placements'
import { BUFFY_AD_TEXT_MAX_LENGTH, isBuffyPlacement } from './buffy-placements'
import { canonicalPlacementId } from './placement-aliases'
import { placementSupportsSurfaces } from './placement-surfaces'

export type PlacementDescriptionContext = {
  placementIds: readonly string[]
  placementSurfaces?: readonly string[] | null
  title?: string | null
  cta?: string | null
  url?: string | null
}

export type PlacementDescriptionInput = PlacementDescriptionContext & {
  body: string
}

function textPlacements(input: PlacementDescriptionContext): string[] {
  return input.placementIds.map(canonicalPlacementId).filter((id) => {
    const slot = PLACEMENT_SLOTS.find((entry) => entry.id === id)
    return (
      slot &&
      (slot.format === 'inline' || slot.format === 'showcase') &&
      !id.startsWith('Inline-Link-') &&
      placementSupportsSurfaces(input.placementSurfaces, id)
    )
  })
}

/**
 * One short description across text placements. The renderers wrap the full
 * copy and grow with it, including on narrow terminals; the CTA and domain no
 * longer reduce the description's character allowance.
 */
export function placementDescriptionLimit(
  input: PlacementDescriptionContext,
): number {
  const placements = textPlacements(input)
  // Image units, partner chrome and Buffy messages keep their existing schema
  // limits. They do not render this compact display-ad description.
  if (placements.length === 0) return 500
  // A Buffy campaign's ad is one of Buffy's messages, drawn whole up to this.
  if (placements.every(isBuffyPlacement)) return BUFFY_AD_TEXT_MAX_LENGTH
  return SPONSOR_BREAK_CREATIVE_LIMITS.bodyMaxLength
}

/**
 * Existing copy survives unrelated edits. Selecting a text format for a
 * creative that previously had a larger allowance revalidates that copy.
 * New/edited copy is always held to the current limit, without silently cutting it.
 */
export function placementDescriptionIssue(
  input: PlacementDescriptionInput,
  previous?: PlacementDescriptionInput | null,
): string | null {
  if (textPlacements(input).length === 0) return null
  const body = input.body.trim()
  const limit = placementDescriptionLimit(input)
  if (
    previous &&
    body === previous.body.trim() &&
    limit >= placementDescriptionLimit(previous)
  )
    return null
  if (/[\r\n\u2028\u2029]/.test(body))
    return 'Keep the description in one paragraph, without line breaks.'
  if (body.length > limit)
    return `Keep the description to ${limit} characters for the selected placements.`
  return null
}
