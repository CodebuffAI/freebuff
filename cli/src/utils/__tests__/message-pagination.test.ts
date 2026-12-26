import { describe, expect, test } from 'bun:test'

import {
  getMessagePaginationWindow,
  loadPreviousMessageWindow,
} from '../message-pagination'

describe('message pagination', () => {
  test('new messages do not hide messages revealed by Load previous', () => {
    // 12 top-level messages: the newest 6 are visible, 6 are hidden.
    expect(getMessagePaginationWindow(12, null)).toEqual({
      hiddenCount: 6,
      visibleCount: 6,
    })

    // Load previous reveals the older 6.
    const hiddenAfterLoad = loadPreviousMessageWindow(12, null)
    expect(hiddenAfterLoad).toBe(0)
    expect(getMessagePaginationWindow(12, hiddenAfterLoad)).toEqual({
      hiddenCount: 0,
      visibleCount: 12,
    })

    // A new message arrives. The revealed messages must stay visible.
    expect(getMessagePaginationWindow(13, hiddenAfterLoad)).toEqual({
      hiddenCount: 0,
      visibleCount: 13,
    })
  })

  test('loading previous hides one batch at a time and stops at zero', () => {
    expect(loadPreviousMessageWindow(20, null)).toBe(8)
    expect(loadPreviousMessageWindow(20, 8)).toBe(2)
    expect(loadPreviousMessageWindow(20, 2)).toBe(0)
  })
})
