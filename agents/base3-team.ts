import {
  FREEBUFF_BASE3_FAST_WORKER_AGENT_ID,
  FREEBUFF_REVIEWER_AGENT_ID_BY_MODEL,
  isFreeModeAllowedAgentModel,
} from '@codebuff/common/constants/free-agents'
import { FREEBUFF_GPT_6_LUNA_MODEL_ID } from '@codebuff/common/constants/freebuff-models'
import { GEMINI_3_5_FLASH_LITE_MODEL_ID } from '@codebuff/common/constants/gemini'

/**
 * Autonomous team mode for Freebuff CLI roots.
 *
 * The team is DATA-DRIVEN: roles live in the table below, and a role is offered
 * only when the bundled agent exists and passes the same free-mode allowlist the
 * server checks (`isFreeModeAllowedAgentModel`). No paid model or paid agent
 * can enter the team by editing a prompt; the allowlist decides.
 *
 * A role with `sessionModel: true` runs on the root's own model (the reviewer
 * and the fast-mode editing worker). Roles with `model` run their bundled
 * helper model (Gemini Flash Lite / GPT-6 Luna), which the free-mode allowlist
 * already admits as helpers.
 */

export type FreeTeamRoleKind = 'research' | 'verify' | 'review' | 'edit'

export type FreeTeamRole = {
  /** Agent id offered to spawn_agents. */
  id: string
  kind: FreeTeamRoleKind
  /** One-line purpose shown in the prompt. */
  purpose: string
  /** Helper model its bundled definition uses. */
  model?: string
  /** The role is chosen per session model (reviewer table / editing worker). */
  sessionModel?: boolean
}

export type FreeTeamAgent = {
  id: string
  kind: FreeTeamRoleKind
  purpose: string
}

/** Static role table. Validation below filters it against the free allowlist. */
const TEAM_ROLE_DATA: readonly FreeTeamRole[] = [
  {
    id: 'code-searcher',
    kind: 'research',
    // Programmatic: runs batched ripgrep queries and returns results without a
    // model call. It still passes through the free-mode gate as a bundled id.
    purpose:
      'Runs batched ripgrep queries (params.searchQueries) and returns matching lines. Fast and free: start with several in parallel, each with a different angle (the feature, callers, tests, conventions).',
  },
  {
    id: 'file-picker',
    kind: 'research',
    model: FREEBUFF_GPT_6_LUNA_MODEL_ID,
    purpose:
      'Finds relevant files in the codebase and returns up to 12 paths with short summaries. Use for broad areas where you do not yet know the file names.',
  },
  {
    id: 'researcher-web',
    kind: 'research',
    model: GEMINI_3_5_FLASH_LITE_MODEL_ID,
    purpose:
      'Searches the live web and returns concise findings with source URLs. Use only for external facts the repository cannot answer.',
  },
  {
    id: 'researcher-docs',
    kind: 'research',
    model: GEMINI_3_5_FLASH_LITE_MODEL_ID,
    purpose:
      'Reads the technical documentation of public libraries and frameworks. Use for library APIs and versions.',
  },
  {
    id: 'basher',
    kind: 'verify',
    model: GEMINI_3_5_FLASH_LITE_MODEL_ID,
    purpose:
      'Runs one terminal command (params.command) and returns its output. Use to run typechecks, tests, lints and builds in parallel; set params.what_to_summarize only for long output.',
  },
]

/**
 * The free-only team for a CLI root on `model`.
 *
 * `compiledModelId` is the picker model behind a catalog handle (the catalog
 * root's `model` is opaque), so per-model choices use it first.
 */
export function getFreeTeamAgents(params: {
  model: string
  compiledModelId?: string
}): FreeTeamAgent[] {
  const sessionModel = params.compiledModelId ?? params.model
  const agents: FreeTeamAgent[] = []

  for (const role of TEAM_ROLE_DATA) {
    // Static helper roles are admitted on their own helper model; programmatic
    // roles (no model) are admitted by the runtime without a model allowlist.
    const allowed =
      role.model === undefined
        ? true
        : isFreeModeAllowedAgentModel(role.id, role.model)
    if (!allowed) continue
    agents.push({ id: role.id, kind: role.kind, purpose: role.purpose })
  }

  const reviewer = FREEBUFF_REVIEWER_AGENT_ID_BY_MODEL[sessionModel]
  if (reviewer && isFreeModeAllowedAgentModel(reviewer, sessionModel)) {
    agents.push({
      id: reviewer,
      kind: 'review',
      purpose:
        'Reviews the recent changes with fresh eyes and reports critical feedback. Spawn after implementing a non-trivial change, before verification or alongside it.',
    })
  }

  // The one free-mode editing subagent is pinned to the fast model. It is
  // offered only when this root runs that model, because the allowlist (and
  // the server session gate) rejects it anywhere else.
  if (
    isFreeModeAllowedAgentModel(
      FREEBUFF_BASE3_FAST_WORKER_AGENT_ID,
      sessionModel,
    )
  ) {
    agents.push({
      id: FREEBUFF_BASE3_FAST_WORKER_AGENT_ID,
      kind: 'edit',
      purpose:
        'Implements one independent slice of a large mechanical change in parallel with sibling workers, then reports every file it edited. Never give two workers the same file.',
    })
  }

  return agents
}

/** Data-driven role list rendered into the root's prompt. */
export function formatFreeTeamRoles(agents: readonly FreeTeamAgent[]): string {
  return agents
    .map((agent) => `- \`${agent.id}\` (${agent.kind}): ${agent.purpose}`)
    .join('\n')
}

/**
 * Team-mode prompt, built from the agents the root can actually spawn.
 * Empty when no free agent is available, so a prompt never names a missing
 * tool or an agent the server would reject.
 */
export function buildFreeTeamGuidance(agents: readonly FreeTeamAgent[]): string {
  if (agents.length === 0) return ''
  const hasEditWorker = agents.some((agent) => agent.kind === 'edit')
  const hasReviewer = agents.some((agent) => agent.kind === 'review')
  const hasBasher = agents.some((agent) => agent.kind === 'verify')

  return `
# Team mode (automatic)

Detect complex requests yourself. Do not wait for the user to ask for a team.

When the request is simple (a question, a small edit, one file, an obvious fix), do it directly with your own tools and spawn nobody.

When the request is complex—it spans several areas, needs context you have not read, has independent parts, needs external research, or needs several checks—split it into clear assignments and start the team in ONE \`spawn_agents\` call, so every helper runs at the same time. State the split briefly to the user before or as you spawn. Use only the free agents listed here:

${formatFreeTeamRoles(agents)}

How to run the team:

- **Explore in parallel.** Put every query and area you already know into the first \`spawn_agents\` call: several \`code-searcher\` agents for code, \`file-picker\` for unknown areas, researchers for external facts. Read the files they point to in one \`read_files\` call. Spawn a follow-up round only when results point somewhere specific.
- **Split work by ownership.** Give each helper a short prompt that names its scope, the files or questions it owns, and what belongs to someone else. Never assign the same file to two helpers.${
    hasEditWorker
      ? ' Use the editing worker only for a large, mechanical change repeatable across independent files; write any shared type, signature or helper yourself first, and give each worker its own files.'
      : ' Make code edits yourself; the helpers above research, run checks and review, and your edits stay coherent.'
  }
- **Coordinate and reconcile.** Helpers do not see each other's work. After they report, read every changed file as one change, resolve disagreements, finish anything nobody owned, and check the original request against what exists.
- **Failure sweep.**${
    hasBasher
      ? ' Run the relevant checks (typecheck, tests, lint, build, CI workflow status when one applies) as plain commands, with `basher` in parallel when independent.'
      : ' Run the relevant checks (typecheck, tests, lint, build, CI workflow status when one applies) as plain commands.'
  } When a check or job fails, read its actual output, find the root cause, list every problem derived from it (other call sites, tests, docs, generated files, configuration), fix them, and re-run until green. Never report a failed check as done, and never stop at the first error when the same cause breaks several places.
${hasReviewer ? '- **Review before finishing.** Spawn the reviewer after a non-trivial edit and fix what it finds that is real.\n' : ''}- **Report.** Finish with a short summary of what changed, what the team verified, and anything still failing or unverified.
`.trim()
}
