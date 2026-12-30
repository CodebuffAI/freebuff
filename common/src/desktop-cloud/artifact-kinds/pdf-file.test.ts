import { expect, test } from 'bun:test'
import { z } from 'zod/v4'

import { mergeArtifactBodies } from '../artifact-merge'
import { parsePdfFileBody, pdfV1OriginalAssetId } from './pdf-file'

const assetId = '00000000-0000-0000-0000-000000000001'
const v2 = { version: 2, pages: [{ id: 'p1', width: 612, height: 792 }] }
const v1 = {
  version: 1,
  sources: [{ assetId, pageCount: 1, byteSize: 10, pageDimensions: [{ width: 612, height: 792 }] }],
  pages: [{ id: 'page-1', sourceAssetId: assetId, sourcePageIndex: 0, rotation: 0 }],
  marks: [],
  fields: {},
  flatten: false,
}

const shippedV1Schema = z.strictObject({
  version: z.literal(1),
  sources: z
    .array(
      z.strictObject({
        assetId: z.string(),
        pageCount: z.number().int().positive().max(500),
        byteSize: z.number().int().positive(),
        pageDimensions: z.array(z.strictObject({ width: z.number().positive(), height: z.number().positive() })).min(1).max(500),
      }),
    )
    .max(4),
  pages: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(128),
        sourceAssetId: z.string(),
        sourcePageIndex: z.number().int().nonnegative().max(499),
        rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
      }),
    )
    .max(500),
  marks: z.array(z.looseObject({ id: z.string(), pageId: z.string(), kind: z.string() })).max(2_000),
  fields: z.record(z.string(), z.union([z.string(), z.boolean()])),
  flatten: z.boolean(),
})

test('a v2 body fails the shipped v1 schema, and a v1 body the v2 one', () => {
  expect(shippedV1Schema.safeParse(v1).success).toBe(true)
  expect(shippedV1Schema.safeParse(v2).success).toBe(false)
  expect(shippedV1Schema.safeParse({ ...v2, pages: [] }).success).toBe(false)
  expect(parsePdfFileBody(JSON.stringify(v1))).toBeNull()
  expect(parsePdfFileBody(JSON.stringify(v2))).toEqual(v2 as never)
})

test('a v2 body takes nothing beyond page ids and sizes', () => {
  for (const body of [
    { ...v2, steps: [] },
    { ...v2, pages: [{ ...v2.pages[0], text: 'secret' }] },
    { ...v2, pages: [v2.pages[0], v2.pages[0]] },
  ])
    expect(parsePdfFileBody(JSON.stringify(body))).toBeNull()
  expect(parsePdfFileBody('not json')).toBeNull()
})

test('only a v1 body with exactly one source names its original', () => {
  expect(pdfV1OriginalAssetId(JSON.stringify(v1))).toBe(assetId)
  expect(pdfV1OriginalAssetId(JSON.stringify({ ...v1, sources: [...v1.sources, ...v1.sources] }))).toBeNull()
  expect(pdfV1OriginalAssetId(JSON.stringify({ ...v1, sources: [] }))).toBeNull()
  expect(pdfV1OriginalAssetId(JSON.stringify(v2))).toBeNull()
  expect(pdfV1OriginalAssetId('not json')).toBeNull()
})

test('two different PDF bodies never merge into one', () => {
  const body = (...ids: string[]) => JSON.stringify({ version: 2, pages: ids.map((id) => ({ id, width: 612, height: 792 })) })
  expect(mergeArtifactBodies('pdf', body('a', 'b'), body('a'), body('b')).ok).toBe(false)
  expect(mergeArtifactBodies('pdf', body('a'), body('a'), body('b'))).toEqual({ ok: true, body: body('b') })
})
