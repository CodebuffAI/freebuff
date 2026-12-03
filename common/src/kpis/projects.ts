/**
 * The core projects on the KPI wall (`/web/admin/kpis`), one per project in the
 * engineering standup. A project's KPIs live in
 * packages/internal/src/kpis/projects/<id>.ts (listed in kpis/registry.ts); this list is only who owns what,
 * kept in common so `trackProjectEvent` can type-check the project id on every
 * surface. How to add one: docs/project-kpis.md.
 */
export const PROJECTS = [
  { id: 'artifacts', name: 'Artifacts', owner: 'Owen' },
  { id: 'notifications', name: 'Notifications', owner: 'Josh' },
  { id: 'ultra', name: 'Ultra', owner: 'James' },
] as const satisfies readonly ProjectInfo[]

export type ProjectInfo = {
  /** snake_case; the `project` property on every `project_event`. Never renamed. */
  id: string
  /** As the standup names it. */
  name: string
  /** Who answers for the numbers. */
  owner: string
}

export type ProjectId = (typeof PROJECTS)[number]['id']

const IDS: ReadonlySet<string> = new Set(PROJECTS.map((p) => p.id))

export function isProjectId(value: unknown): value is ProjectId {
  return typeof value === 'string' && IDS.has(value)
}

export function projectInfo(id: ProjectId): ProjectInfo {
  return PROJECTS.find((p) => p.id === id)!
}
