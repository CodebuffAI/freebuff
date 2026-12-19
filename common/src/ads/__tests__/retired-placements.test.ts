import { describe, expect, test } from 'bun:test'

import {
  isRetiredAdPlacement,
  isRetiredSponsorBreakPlacement,
  RETIRED_AD_PLACEMENT_IDS,
  RETIRED_DISPLAY_PLACEMENT_IDS,
  RETIRED_SPONSOR_BREAK_PLACEMENT_IDS,
} from '../retired-placements'
import { PLACEMENT_SLOTS } from '../../constants/freebuff-placements'

describe('retired ad placements', () => {
  test('the November breaks are unregistered; the December formats are registered but unavailable', () => {
    expect([...RETIRED_SPONSOR_BREAK_PLACEMENT_IDS].sort()).toEqual([
      'Desktop-Intermission',
      'Desktop-Intermission:web',
      'Desktop-Spotlight',
      'Desktop-Spotlight:web',
    ])
    for (const id of RETIRED_SPONSOR_BREAK_PLACEMENT_IDS)
      expect(PLACEMENT_SLOTS.some((slot) => slot.id === id)).toBe(false)
    for (const id of RETIRED_DISPLAY_PLACEMENT_IDS) {
      const slot = PLACEMENT_SLOTS.find((candidate) => candidate.id === id)
      expect(slot?.available).toBe(false)
      expect(isRetiredSponsorBreakPlacement(id)).toBe(false)
    }
    for (const id of RETIRED_AD_PLACEMENT_IDS)
      expect(isRetiredAdPlacement(id)).toBe(true)
  })

  test('every available slot is live', () => {
    for (const slot of PLACEMENT_SLOTS.filter((candidate) => candidate.available))
      expect(isRetiredAdPlacement(slot.id)).toBe(false)
    expect(isRetiredAdPlacement(undefined)).toBe(false)
    expect(isRetiredAdPlacement('')).toBe(false)
  })
})
