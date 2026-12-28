import { expect, test } from 'bun:test'
import {
  buffyHistoryAdInputSchema,
  buffyHistoryAdLinks,
  buffyHistoryAdSchema,
} from './buffy-history'
import { BUFFY_BUBBLE_WEB_PLACEMENTS } from './buffy-bubble'

const ad = {
  provider: 'first_party' as const,
  placementId: BUFFY_BUBBLE_WEB_PLACEMENTS.carousel,
  title: 'Original ad',
  adText: 'Keep these words.',
  cta: 'Visit',
  url: 'https://advertiser.test',
  clickUrl: '/api/ads/first-party/click/token',
  impUrl: '/api/ads/first-party/impression/token',
  savedAt: 1000,
  cards: [
    {
      position: 1,
      title: 'A card',
      url: 'https://advertiser.test/product',
      clickUrl: '/api/ads/first-party/click/token?card=1',
      imageUrl: 'https://advertiser.test/image.webp',
    },
  ],
}

test('history preserves an old creative and its cards while expired click links use their destinations', () => {
  expect(buffyHistoryAdLinks(ad, 2000)).toEqual(ad)
  const old = buffyHistoryAdLinks(ad, 1000 + 365 * 24 * 60 * 60_000)
  expect(old).toEqual({
    ...ad,
    clickUrl: ad.url,
    cards: [{ ...ad.cards[0], clickUrl: ad.cards[0]!.url }],
  })
  expect(ad.clickUrl).toBe('/api/ads/first-party/click/token')
})

test('web replay opens native first-party destinations without spending the phone’s click token', () => {
  for (const placementId of [
    'Inline-After-Buffy-iOS',
    'Inline-After-Buffy-Android',
  ]) {
    const phone = buffyHistoryAdSchema.parse({ ...ad, placementId })
    const replay = buffyHistoryAdLinks(phone, phone.savedAt + 1)
    expect(replay.clickUrl).toBe(phone.url)
    expect(replay.cards?.[0]?.clickUrl).toBe(phone.cards![0]!.url)
    expect(phone.clickUrl).toBe(ad.clickUrl)

    const gravity = {
      ...phone,
      provider: 'gravity' as const,
      clickUrl: 'https://freebuff.com/api/gravity/click/token',
      cards: undefined,
    }
    expect(buffyHistoryAdLinks(gravity, phone.savedAt + 1).clickUrl).toBe(
      gravity.clickUrl,
    )
    expect(
      buffyHistoryAdLinks(gravity, phone.savedAt + 86_400_000).clickUrl,
    ).toBe(gravity.url)
  }
})

test('first-party images survive a history write and replay, only in image fields', () => {
  const image =
    '/api/ads/first-party/creative-image/123e4567-e89b-42d3-a456-426614174000'
  const creative = {
    ...ad,
    favicon: image,
    heroImageUrl: image,
    cards: [{ ...ad.cards[0]!, imageUrl: image }],
  }
  const input = buffyHistoryAdInputSchema.parse(creative)
  expect(buffyHistoryAdSchema.parse({ ...input, savedAt: ad.savedAt })).toEqual(
    creative,
  )
  for (const invalid of [
    { provider: 'gravity', favicon: image },
    { provider: 'house', heroImageUrl: image },
    { provider: 'gravity', cards: creative.cards },
    { url: image },
    { clickUrl: image },
    { impUrl: image },
    { cards: [{ ...ad.cards[0]!, url: image }] },
    { favicon: '/' + image },
    { favicon: image + '?other=1' },
    { favicon: image + '/..' },
    { favicon: image.slice(0, -1) },
    { heroImageUrl: ad.impUrl },
    { cards: [{ ...ad.cards[0]!, imageUrl: '/api/account' }] },
  ])
    expect(
      buffyHistoryAdInputSchema.safeParse({ ...ad, ...invalid }).success,
    ).toBe(false)
})

test('only bounded Buffy creative fields cross the history boundary', () => {
  const parsed = buffyHistoryAdInputSchema.parse({
    ...ad,
    render: '<iframe>',
    savedAt: 0,
  })
  expect(parsed).not.toHaveProperty('savedAt')
  expect(parsed).not.toHaveProperty('render')
  expect(parsed.cards).toEqual(ad.cards)
  for (const invalid of [
    { placementId: 'Inline-After-Agent-Web' },
    { url: 'javascript:alert(1)' },
    { clickUrl: '//evil.test' },
    { heroImageUrl: 'data:text/html,hi' },
    { adText: 'x'.repeat(4001) },
    { cards: Array(6).fill(ad.cards[0]) },
  ])
    expect(
      buffyHistoryAdInputSchema.safeParse({ ...ad, ...invalid }).success,
    ).toBe(false)
})
