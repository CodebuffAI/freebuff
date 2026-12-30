/**
 * How big a starter's listing in templates/templates.json may be. The
 * published catalogue's schema (catalog.ts) holds every entry to these, and
 * one entry over them fails the whole publish, after every template has been
 * built and screenshotted. Five descriptions grew past 300 characters
 * unnoticed between 2026-12-04 and 2026-12-09, so no catalogue could be
 * published; the Starter templates workflow (scripts/templates/check-categories.ts)
 * now checks them on every templates PR.
 *
 * Imports nothing, so the CI check runs without installing the repo.
 */
export const TEMPLATE_NAME_MAX = 80
export const TEMPLATE_DESCRIPTION_MAX = 300
export const TEMPLATE_INTEGRATIONS_MAX = 3
export const TEMPLATE_TAGS_MAX = 12
export const TEMPLATE_TAG_MAX = 40

export type TemplateListing = {
  id: string
  name: string
  description: string
  integrations: readonly string[]
  tags: readonly string[]
}

/** Each way the listing breaks the catalogue's limits, one line each; empty when it fits. */
export function templateListingProblems(template: TemplateListing): string[] {
  const problems: string[] = []
  const text = (field: string, value: string, max: number) => {
    if (value.length === 0) problems.push(`${template.id}: ${field} is empty`)
    else if (value.length > max)
      problems.push(`${template.id}: ${field} is ${value.length} characters, over ${max}`)
  }
  text('name', template.name, TEMPLATE_NAME_MAX)
  text('description', template.description, TEMPLATE_DESCRIPTION_MAX)
  if (template.integrations.length > TEMPLATE_INTEGRATIONS_MAX)
    problems.push(
      `${template.id}: ${template.integrations.length} integrations, over ${TEMPLATE_INTEGRATIONS_MAX}`,
    )
  if (template.tags.length > TEMPLATE_TAGS_MAX)
    problems.push(`${template.id}: ${template.tags.length} tags, over ${TEMPLATE_TAGS_MAX}`)
  for (const tag of template.tags) text(`tag "${tag}"`, tag, TEMPLATE_TAG_MAX)
  return problems
}
