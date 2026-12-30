import { describe, expect, it } from 'bun:test'

import { withoutUnicodePropertyPatterns } from '../json-schema-unicode-patterns'

describe('withoutUnicodePropertyPatterns', () => {
  it('drops a Unicode property pattern and keeps a portable one', () => {
    const schema = {
      type: 'object',
      properties: {
        reason: {
          type: 'string',
          maxLength: 300,
          pattern: '^[^\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]+$',
        },
        glob: { type: 'string', pattern: '^[a-z*./]+$' },
      },
    }
    expect(withoutUnicodePropertyPatterns(schema)).toEqual({
      type: 'object',
      properties: {
        reason: { type: 'string', maxLength: 300 },
        glob: { type: 'string', pattern: '^[a-z*./]+$' },
      },
    })
  })

  it('keeps a property named pattern and pattern values inside data keywords', () => {
    const schema = {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'a grep pattern' },
        opts: {
          type: 'object',
          default: { pattern: '\\p{L}+' },
          anyOf: [{ type: 'string', pattern: '\\P{Lu}' }],
        },
      },
    }
    expect(withoutUnicodePropertyPatterns(schema)).toEqual({
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'a grep pattern' },
        opts: {
          type: 'object',
          default: { pattern: '\\p{L}+' },
          anyOf: [{ type: 'string' }],
        },
      },
    })
  })

  it('returns the same object when nothing changes', () => {
    const schema = { type: 'object', properties: { a: { pattern: '^x$' } } }
    expect(withoutUnicodePropertyPatterns(schema)).toBe(schema)
  })

  it('walks a subtree shared by many parents once, and drops its pattern at every site', () => {
    // 40 levels, each pointing at the next from two keys: 2^40 paths, 40 objects.
    let node: Record<string, unknown> = { type: 'string', pattern: '^\\p{L}+$' }
    const leaf = node
    for (let i = 0; i < 40; i++) node = { type: 'object', properties: { a: node, b: node } }
    const start = performance.now()
    const out = withoutUnicodePropertyPatterns(node) as {
      properties: { a: unknown; b: unknown }
    }
    expect(performance.now() - start).toBeLessThan(1000)
    expect(out.properties.a).toBe(out.properties.b)
    let walk: unknown = out
    for (let i = 0; i < 40; i++) walk = (walk as { properties: { a: unknown } }).properties.a
    expect(walk).toEqual({ type: 'string' })
    expect(leaf.pattern).toBe('^\\p{L}+$')
  })
})

