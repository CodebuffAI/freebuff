import { describe, expect, test } from 'bun:test'

import { hasSignificantDeepChanges } from '../object'

describe('hasSignificantDeepChanges', () => {
  test('detects numeric changes beyond epsilon only', () => {
    expect(
      hasSignificantDeepChanges({ a: { b: 1 } }, { a: { b: 1.05 } }, 0.1),
    ).toBe(false)
    expect(
      hasSignificantDeepChanges({ a: { b: 1 } }, { a: { b: 1.5 } }, 0.1),
    ).toBe(true)
  })

  test('treats null equal to null', () => {
    expect(hasSignificantDeepChanges({ a: null }, { a: null }, 0.1)).toBe(false)
  })

  test('reports a change from null to an object without throwing', () => {
    type Shape = { a: { b: number } | null }
    const current: Shape = { a: null }
    expect(hasSignificantDeepChanges(current, { a: { b: 1 } }, 0.1)).toBe(true)
  })

  test('reports a change from an object to null', () => {
    type Shape = { a: { b: number } | null }
    const current: Shape = { a: { b: 1 } }
    expect(hasSignificantDeepChanges(current, { a: null }, 0.1)).toBe(true)
  })

  test('handles null inside nested objects', () => {
    type Shape = { a: { b: { c: number } | null } }
    const current: Shape = { a: { b: null } }
    expect(
      hasSignificantDeepChanges(current, { a: { b: { c: 1 } } }, 0.1),
    ).toBe(true)
    expect(
      hasSignificantDeepChanges({ a: { b: null } }, { a: { b: null } }, 0.1),
    ).toBe(false)
  })
})
