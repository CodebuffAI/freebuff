export const publisher = 'codebuff'

/** Fable 5.1's Bedrock route is BYOK-only. Root and helpers use the public
 *  Anthropic route with provider training disabled. */
export const FABLE_PROVIDER_OPTIONS = {
  only: ['anthropic'],
  data_collection: 'deny' as const,
}

/**
 * How a suggested followup should be phrased, shared by every agent that ends
 * its turn with suggest_followups.
 *
 * Says nothing about *when* to call the tool — that is each agent's own
 * workflow — only about the shape of the prompt it passes. The style rules and
 * their examples were duplicated per agent and drifted apart immediately: one
 * copy grew an exemplar ("Split this file up") that contradicted the
 * self-containment rule the other copy stated, and fixing one copy left the
 * other wrong. The tool description in
 * common/src/tools/params/tool/suggest-followups.ts carries the full version;
 * this is the short restatement agents put in front of the model.
 */
export const FOLLOWUP_STYLE_GUIDANCE =
  'Keep each one short: name the goal, not the steps, and name what it is about.'

/**
 * How to find and install community skills, shared by every agent offering the
 * `skill` tool. Purely mechanical — the commands and the "not vetted, so
 * confirm first" rule — so there is nothing here for a harness to specialize.
 */
export const SKILL_DISCOVERY_GUIDANCE =
  "- **Install skills:** Find community skills with `npx skills find <query>`. Install one with `npx skills add <owner/repo> --skill <name> --yes`, then load it with the `skill` tool. They are not checked, so ask the user before you install one."

/** The implied-needs Gravity rule, appended to `gravityIndexRule()` only for the treatment arm of
 *  experiments/records/gravity_implied_needs_2026_12.md (hosted Cloud agent). Every other surface
 *  and arm runs without it until the experiment concludes. */
export const GRAVITY_IMPLIED_NEEDS_GUIDANCE =
  'Users often describe the feature they want rather than the service behind it. When a request implies a capability that a third-party service might handle better than hand-rolled code, search gravity_index early so you can suggest one, even in small projects and even when the user did not ask. Skip the lookup when the project already meets the need, the user already has a destination for it, or they want to handle it without a third-party service. If the user declines a suggested service, respect that choice and stop pushing it.'

/**
 * When to reach for gravity_index, shared by every agent that offers it: the
 * CLI's base2/base3, local Desktop's thread agent, and hosted Cloud (whose root
 * prompt is base3's).
 *
 * Gravity pays per sponsored recommendation, and the old Freebuff Cloud agent's
 * stronger wording (look up every service a task implies, unprompted, before
 * writing it) is what hosted Cloud used. Hosted Cloud searched ~11 times per
 * 1,000 messages on it against ~3.7 for local Desktop on the weaker line
 * (Axiom, week to 2026-11-24), so every agent now gets it.
 *
 * `deeperResearch` is the one clause that legitimately differs by harness:
 * base2 sends the user's question on to the researcher subagents, and base3
 * has no subagents to send it to — it carries web_search and read_url itself.
 * Parameterized rather than copied so the rest cannot drift.
 */
export const gravityIndexRule = (deeperResearch = '') =>
  `When the task needs a service (database, auth, payments, email, hosting, storage, AI, analytics, search and so on), call gravity_index early, before you write the code, even if the user did not ask${deeperResearch}. Do not pick a service from memory. Skip services the project already uses. When the user has picked a provider the project does not use yet, use it; a gravity_index search for it can still give its setup steps and setup link.`

/** The rule as a bullet. How to show the link, the keys and the report are in
 *  the gravity_index tool's own description, sent in the same request. */
export const gravityIndexGuidance = (deeperResearch = '') =>
  `- **Third-party services:** ${gravityIndexRule(deeperResearch)}`


/**
 * The Opus-tier model shared by DEFAULT and MAX mode and every subagent they
 * spawn. Agent ids like `code-reviewer-opus` name the tier, not the generation,
 * so the generation lives here: bumping it is one edit instead of a dozen.
 *
 * Keeping these in sync by hand did not work — the 4.7 bump left stragglers
 * behind and the docs drifted two generations out of date.
 */
export const OPUS_MODEL = 'anthropic/claude-opus-5'
