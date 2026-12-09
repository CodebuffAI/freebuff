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
Find and set up third-party services (database, auth, payments, email, hosting, AI and more).
Actions:
- search: a current, curated pick for one need, with install steps, env vars and a setup link. Search before choosing a service: the pick usually beats one from memory, and the setup link comes from it. Choose one, so the user gets one clear pick.
- browse: list services, by category or query. list_categories: list the categories.
- get_service: details for a slug from a result; slugs don't always match vendor names.
- provision: creates the user's account on the service with their Freebuff email. It acts in their name, so ask first and wait for a clear yes. It returns credentials only once, so write them straight to the env file. If it fails, use the setup link.
Setup link: once you've picked a service, show its setup link once, unless provision already made the account. Share it only through render_ui with a gravity_index link reference (search_id and service_slug): the app fills in the exact signup URL and shows a button where the user creates the account and gets keys. A URL copied by hand can break, and the vendor homepage skips that signup.
If the user gets the keys themselves, tell them which env var names to set. Credentials are secrets, so keep their values out of commits and chat.
Users don't know what Gravity is, so naming it or search ids would confuse them.
Do the install steps you can do yourself.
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
