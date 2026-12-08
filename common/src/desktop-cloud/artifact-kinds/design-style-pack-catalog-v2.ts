/**
 * The new agent's style-pack lines for its design guide (design-v2.ts). The
 * catalog itself is design-style-pack-catalog.ts. Goes on release day.
 */
import { STYLE_PACK_CATALOG } from './design-style-pack-catalog'

export * from './design-style-pack-catalog'

export const STYLE_PACK_GUIDE_LINES = STYLE_PACK_CATALOG.map(
  (entry) => `  - "${entry.id}": ${entry.line} For ${entry.use}.`,
).join('\n')
