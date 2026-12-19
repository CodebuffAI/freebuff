import { canonicalPlacementId } from './placement-aliases'

/**
 * Where an agentic campaign's offer can appear, as the advertiser chooses it.
 *
 * Agentic serving reads a campaign's placement ids, one book per client
 * (`generic-agentic-eligibility.ts`):
 *
 * - `app`: Freebuff's web and desktop chat. `Inline-After-Agent-Desktop`
 *   (legacy `Desktop-Inline-Chat`) is Desktop's book, and the web book
 *   inherits it. `Inline-After-Agent-Web` alone is the web book only.
 * - `cli`: the terminal app, `Inline-After-Agent-CLI` (legacy
 *   `CLI-Chat-Inline`). Nothing inherits it, so a campaign reaches the CLI
 *   only by naming it.
 */
export const AGENTIC_PLACEMENT_KEYS = ['app', 'cli'] as const
export type AgenticPlacementKey = (typeof AGENTIC_PLACEMENT_KEYS)[number]

/** The id each choice adds when it is turned on. */
export const AGENTIC_PLACEMENT_IDS = {
  app: 'Inline-After-Agent-Desktop',
  cli: 'Inline-After-Agent-CLI',
} as const satisfies Record<AgenticPlacementKey, string>

/** A new agentic campaign runs everywhere it can until the advertiser opts out. */
export const DEFAULT_AGENTIC_PLACEMENT_KEYS: readonly AgenticPlacementKey[] =
  AGENTIC_PLACEMENT_KEYS

const BOOKS: Record<AgenticPlacementKey, readonly string[]> = {
  app: ['Inline-After-Agent-Desktop', 'Inline-After-Agent-Web'],
  cli: ['Inline-After-Agent-CLI'],
}

function keyOf(placementId: string): AgenticPlacementKey | null {
  const id = canonicalPlacementId(placementId)
  for (const key of AGENTIC_PLACEMENT_KEYS) {
    if (BOOKS[key].includes(id)) return key
  }
  return null
}

/** Whether `placementId` is one of the agentic books, by either of its names. */
export function isAgenticBookPlacement(placementId: string): boolean {
  return keyOf(placementId) !== null
}

/** The choices a campaign's stored targets turn on, in display order. */
export function agenticPlacementKeysOf(
  placementIds: readonly string[],
): AgenticPlacementKey[] {
  const on = new Set(placementIds.map(keyOf))
  return AGENTIC_PLACEMENT_KEYS.filter((key) => on.has(key))
}

/**
 * The targets after the advertiser's choice. Targets outside the agentic
 * books are kept, and a choice that stays on keeps its stored ids verbatim
 * (a legacy name, or the web-only book), so a save rewrites nothing the
 * advertiser did not touch.
 */
export function withAgenticPlacementKeys(
  placementIds: readonly string[],
  keys: readonly AgenticPlacementKey[],
): string[] {
  const wanted = new Set(keys)
  const kept = placementIds.filter((id) => {
    const key = keyOf(id)
    return key === null || wanted.has(key)
  })
  const present = new Set(kept.map(keyOf))
  const added = AGENTIC_PLACEMENT_KEYS.filter(
    (key) => wanted.has(key) && !present.has(key),
  ).map((key) => AGENTIC_PLACEMENT_IDS[key])
  return [...kept, ...added]
}

/** The console's one choice of where an agentic offer runs. */
export type AgenticPlacementChoice = 'all' | AgenticPlacementKey

export function agenticPlacementChoiceOf(
  keys: readonly AgenticPlacementKey[],
): AgenticPlacementChoice {
  return keys.length === 1 ? keys[0]! : 'all'
}

export function agenticPlacementKeysFor(
  choice: AgenticPlacementChoice,
): AgenticPlacementKey[] {
  return choice === 'all' ? [...AGENTIC_PLACEMENT_KEYS] : [choice]
}
