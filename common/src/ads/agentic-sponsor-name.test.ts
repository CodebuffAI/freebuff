import { expect, test } from 'bun:test'

import { agenticSponsorName } from './agentic-sponsor-name'

test('the Splain campaign discloses Splain as its sponsor', () => {
  expect(
    agenticSponsorName('b6765b87-46a7-48ff-a810-6cf631b1cff9', 'Scrimba'),
  ).toBe('Splain')
})

test('other campaigns keep their advertiser account name', () => {
  expect(agenticSponsorName('another-scrimba-campaign', 'Scrimba')).toBe(
    'Scrimba',
  )
})
