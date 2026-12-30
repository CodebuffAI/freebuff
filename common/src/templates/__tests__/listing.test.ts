import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, test } from 'bun:test'

import { templateCatalogEntrySchema } from '../catalog'
import { TEMPLATE_DESCRIPTION_MAX, templateListingProblems, type TemplateListing } from '../listing'

const listing = (overrides: Partial<TemplateListing> = {}): TemplateListing => ({
  id: 'orbit',
  name: 'Orbit',
  description: 'A starter.',
  integrations: [],
  tags: ['category:game', 'game'],
  ...overrides,
})

describe('template listing limits', () => {
  test('a listing within the limits has no problems', () => {
    expect(templateListingProblems(listing())).toEqual([])
    expect(
      templateListingProblems(listing({ description: 'x'.repeat(TEMPLATE_DESCRIPTION_MAX) })),
    ).toEqual([])
  })

  test('names each field over its limit, and an empty one', () => {
    expect(
      templateListingProblems(
        listing({
          name: '',
          description: 'x'.repeat(354),
          integrations: ['auth', 'database', 'storage', 'auth'],
          tags: [...Array.from({ length: 12 }, (_, at) => `tag-${at}`), 'y'.repeat(41)],
        }),
      ),
    ).toEqual([
      'orbit: name is empty',
      'orbit: description is 354 characters, over 300',
      'orbit: 4 integrations, over 3',
      'orbit: 13 tags, over 12',
      `orbit: tag "${'y'.repeat(41)}" is 41 characters, over 40`,
    ])
  })

  test('agrees with the published catalogue schema', () => {
    const published = (fields: TemplateListing) =>
      templateCatalogEntrySchema.safeParse({
        ...fields,
        kind: 'app',
        preview: 'https://example.com/orbit.jpg',
        archive: { url: 'https://example.com/orbit.tgz', sha256: 'a'.repeat(64), bytes: 1, files: 1 },
        version: 'abc',
      }).success
    const fits = listing({ description: 'x'.repeat(TEMPLATE_DESCRIPTION_MAX) })
    const over = listing({ description: 'x'.repeat(TEMPLATE_DESCRIPTION_MAX + 1) })
    expect([templateListingProblems(fits).length === 0, published(fits)]).toEqual([true, true])
    expect([templateListingProblems(over).length === 0, published(over)]).toEqual([false, false])
  })

  test('every starter in templates/templates.json fits', () => {
    const { templates } = JSON.parse(
      readFileSync(join(import.meta.dir, '../../../../templates/templates.json'), 'utf8'),
    ) as { templates: TemplateListing[] }
    expect(templates.flatMap(templateListingProblems)).toEqual([])
  })
})
