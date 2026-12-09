import stringWidth from 'string-width'

import {
  PLACEMENT_PREVIEW_WIDTHS,
  PLACEMENT_SLOTS,
  SPONSOR_BREAK_CREATIVE_LIMITS,
} from '../constants/freebuff-placements'
import { sanitizeTerminalText } from '../util/terminal-safe-text'
import { stripAccentSpan } from './accent-span'
import { getDockAdLayout, getInlineAdLayout } from './inline-ad-layout'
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
 * One short description across the selected placements. The CLI contract is
 * the existing narrowest console preview (48 columns), not every possible
 * terminal width: the renderer also supports narrower terminals.
 *
 * Use the shipped layout helpers for the CTA/domain-dependent budgets. The
 * description must fit both their UTF-16 truncation budget and terminal cells;
 * a CJK character can occupy two cells while String.length counts only one.
 */
export function placementDescriptionLimit(
  input: PlacementDescriptionContext,
): number {
  const placements = textPlacements(input)
  // Image units, partner chrome and Buffy messages keep their existing schema
  // limits. They do not render this compact display-ad description.
  if (placements.length === 0) return 500
  let limit: number = SPONSOR_BREAK_CREATIVE_LIMITS.bodyMaxLength
  const width = PLACEMENT_PREVIEW_WIDTHS[0]
  const ad = {
    title: stripAccentSpan(sanitizeTerminalText(input.title ?? 'Sponsored')),
    cta: sanitizeTerminalText(input.cta ?? ''),
    url: sanitizeTerminalText(input.url ?? ''),
    // An over-budget probe returns the inline renderer's exact column count,
    // including the cell occupied by its ellipsis, without duplicating its math.
    adText: 'x'.repeat(limit + 1),
  }
  for (const id of placements) {
    if (id === 'Above-Input-CLI') {
      const layout = getDockAdLayout(ad, width)
      if (layout.mode === 'dock')
        limit = Math.min(limit, layout.copyWidth * layout.descriptionLines)
    } else if (id === 'Inline-After-Agent-CLI') {
      limit = Math.min(limit, getInlineAdLayout(ad, width).description.length)
    } else if (/^Waiting-Room-\d-CLI$/.test(id)) {
      // cli/components/ad-banner.tsx getCardAdLayout: the fixed card reserves
      // eight columns and gives a creative with a headline one description row.
      limit = Math.min(limit, width - 8)
    }
  }
  return limit
}

/**
 * Existing copy survives unrelated edits. A changed destination, CTA or
 * placement selection only revalidates that copy when its budget gets smaller.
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
  if (
    limit < SPONSOR_BREAK_CREATIVE_LIMITS.bodyMaxLength &&
    stringWidth(sanitizeTerminalText(body)) > limit
  )
    return `Shorten the description to fit the selected CLI placements; wide characters use more space.`
  return null
}
