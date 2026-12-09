/**
 * The new agent's lab sponsored sections (only admins get the new agent until
 * its release; web/src/server/desktop-cloud/worker.ts): the same sections with
 * the new agent's turn-ending rule. Everything else is agentic-ad-lab-run.ts.
 * Goes on release day.
 */
import { TURN_ENDING_RULE as TURN_ENDING_RULE_V1 } from '../constants/turn-ending-rule'
import { TURN_ENDING_RULE } from '../constants/turn-ending-rule-v2'
import { labSponsoredSystemSections as labSponsoredSystemSectionsV1 } from './agentic-ad-lab-run'

export * from './agentic-ad-lab-run'

export function labSponsoredSystemSections(
  options: { installTool?: boolean } = {},
): string {
  return labSponsoredSystemSectionsV1(options).replace(
    `- ${TURN_ENDING_RULE_V1}`,
    () => `- ${TURN_ENDING_RULE}`,
  )
}
