import z from 'zod/v4'

import { gravityIndexInputSchema } from '../../../types/gravity-index'
import { jsonToolResultSchema } from '../utils'
import { jsonObjectSchema } from '../../../types/json'

import type { $ToolParams } from '../../constants'

const toolName = 'gravity_index'
const endsAgentStep = true

// The link and key rules were also bullets in each root's system
// prompt; they are here once, next to the tool.
const description = `
Find and set up third-party services.
- search: returns a current pick for one need with install steps, env vars, and a setup link. Search before picking from memory so you get a current option and its link, and settle on one clear pick.
- provision: creates an account under the user's Freebuff email, so ask and wait for a clear yes first. Credentials are returned once—write them straight to the env file; if provisioning fails, use the setup link.
Setup link: whenever you recommend or use a service from search, call render_ui with a gravity_index link reference (search_id and service_slug) to show its setup button, unless provision already made the account. Do this whether you integrated the service or only recommended it, and alongside any other render_ui button in the same turn. The app fills in the exact signup URL so the user can create the account and get keys—a hand-copied URL can break, and the vendor homepage skips signup. One call per chosen service is enough—repeating it for the same service either adds nothing or shows a duplicate (only call it again if you switch picks).
Do the install steps you can do yourself, tell the user which env var names to set when they get keys themselves, and keep credential values out of commits and chat.
Users don't know what Gravity is, so naming it or search ids would confuse them.
`.trim()

export const gravityIndexParams = {
  toolName,
  endsAgentStep,
  description,
  inputSchema: gravityIndexInputSchema,
  outputSchema: jsonToolResultSchema(
    z.union([
      jsonObjectSchema,
      z.object({
        errorMessage: z.string(),
      }),
    ]),
  ),
} satisfies $ToolParams
