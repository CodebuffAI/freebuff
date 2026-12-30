import { describe, expect, test } from 'bun:test'

import { isBuffyCampaign } from '../buffy-placements'

describe('isBuffyCampaign', () => {
  test('is a campaign on Buffy ids and nothing else', () => {
    expect(
      isBuffyCampaign(['Inline-After-Buffy-Web', 'Inline-After-Buffy-iOS']),
    ).toBe(true)
  })

  test('is not a campaign with any other live target', () => {
    expect(
      isBuffyCampaign(['Inline-After-Buffy-Web', 'Inline-After-Agent-Web']),
    ).toBe(false)
    expect(isBuffyCampaign(['Inline-After-Agent-Web'])).toBe(false)
  })

  test('ignores a stored retired target, such as an old sidebar billboard', () => {
    expect(
      isBuffyCampaign(['Inline-After-Buffy-Web', 'Desktop-Billboard-Sidebar']),
    ).toBe(true)
    expect(isBuffyCampaign(['Desktop-Billboard-Sidebar'])).toBe(false)
  })

  test('is not a campaign with no targets', () => {
    expect(isBuffyCampaign([])).toBe(false)
  })
})
