import { z } from 'zod'
import { BUFFY_PLACEMENT_SOURCES } from './buffy-placements'
import { BUFFY_BUBBLE_WEB_PLACEMENTS } from './buffy-bubble'

/** A bounded creative snapshot, never a provider iframe or executable render specification. */
const url = z
  .string()
  .max(4096)
  .url()
  .refine((value) => {
    if (!URL.canParse(value)) return false
    const parsed = new URL(value)
    return parsed.protocol === 'https:' && !parsed.username && !parsed.password
  })
const trackingUrl = z.union([
  url,
  z
    .string()
    .max(8192)
    .regex(
      /^\/api\/(?:ads\/first-party\/(?:click|impression)|gravity\/(?:click|impression))\/[A-Za-z0-9._~%!()*'/-]+(?:\?card=[0-4])?$/,
    ),
  z.literal(''),
])
const placements = new Set<string>([
  ...Object.keys(BUFFY_PLACEMENT_SOURCES),
  ...Object.values(BUFFY_BUBBLE_WEB_PLACEMENTS),
])
export const BUFFY_AD_BODY_MAX = 48 * 1024
export const buffyHistoryAdInputSchema = z.object({
  placementId: z.string().refine((id) => placements.has(id)),
  provider: z.enum(['gravity', 'first_party', 'house']),
  title: z.string().max(300).default(''),
  adText: z.string().max(4000),
  cta: z.string().max(120).default(''),
  brandName: z.string().max(200).optional(),
  sponsorName: z.string().max(200).optional(),
  url,
  clickUrl: trackingUrl.optional(),
  impUrl: trackingUrl.optional(),
  favicon: url.optional(),
  heroImageUrl: url.optional(),
  cards: z
    .array(
      z.object({
        position: z.number().int().min(0).max(4),
        title: z.string().max(300),
        url,
        clickUrl: trackingUrl.optional(),
        imageUrl: url,
      }),
    )
    .max(5)
    .optional(),
})
export type BuffyHistoryAdInput = z.infer<typeof buffyHistoryAdInputSchema>
export const buffyHistoryAdSchema = buffyHistoryAdInputSchema.extend({
  savedAt: z.number().finite(),
})
export type BuffyHistoryAd = z.infer<typeof buffyHistoryAdSchema>
export type SavedBuffyAd = { ad: BuffyHistoryAd; created: boolean }

/** The message never expires. Only its temporary tracking capability does. */
export function buffyHistoryAdLinks(
  ad: BuffyHistoryAd,
  now = Date.now(),
): BuffyHistoryAd {
  const trackingMs = (ad.provider === 'first_party' ? 72 : 24) * 60 * 60_000
  if (now - ad.savedAt < trackingMs) return ad
  return {
    ...ad,
    clickUrl: ad.url,
    cards: ad.cards?.map((card) => ({ ...card, clickUrl: card.url })),
  }
}
