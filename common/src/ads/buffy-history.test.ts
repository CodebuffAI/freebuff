import { expect, test } from 'bun:test'
import { buffyHistoryAdInputSchema, buffyHistoryAdLinks } from './buffy-history'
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
