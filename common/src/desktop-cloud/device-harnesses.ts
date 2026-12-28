import { z } from 'zod/v4'
import { REASONING_EFFORTS } from '../constants/reasoning-effort'
import { claudePickerModels, codexServiceTierSchema, isCloudCliAgent, nativeCliAgentSchema, normalizeCodexServiceTier } from './agents'
import type { HostedNativeAgent } from './hosted-workspace'

/**
 * Claude Code, Codex and Antigravity on one of the account's computers, as a phone sees them.
 * The computer answers `harness_list` with what its own picker reads (`native-agents`), and the
 * server says what each row may do, so no app repeats the rule.
 */

/**
 * Claude Code and Codex: connected to the account in Settings → Model Providers and, on this
 * computer, installed with that sign-in confirmed, or installable by Desktop. A CLI signed in on
 * its own does not count, and neither does an answer still pending.
 *
 * Antigravity has no Freebuff connection (Desktop reports no `connected`): its CLI signs in with
 * the user's own Google account on this computer, which is all it runs on. It is usable once
 * installed, not known to be signed out, and listing models.
 */
export function localHarnessUsable(status: HostedNativeAgent | undefined): boolean {
  if (!status || status.pending) return false
  if (!isCloudCliAgent(status.harness))
    return status.installed && status.signedIn !== false && status.models.length > 0
  return status.connected === true &&
    (status.installed ? status.signedIn === true : status.canInstall)
}

/** Newer computers may add fields, efforts or tiers: a reader keeps what it knows. */
const reported = z.object({
  harness: nativeCliAgentSchema,
  installed: z.boolean(),
  signedIn: z.boolean().optional(),
  connected: z.boolean().optional(),
  pending: z.boolean().optional(),
  needsUpdate: z.boolean().optional(),
  canInstall: z.boolean(),
  models: z.array(z.object({
    id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,199}$/),
    label: z.string().max(200),
    tagline: z.string().max(500).catch(''),
    efforts: z.array(z.string()).optional().transform(list => list?.filter(
      (effort): effort is (typeof REASONING_EFFORTS)[number] => (REASONING_EFFORTS as readonly string[]).includes(effort))),
    serviceTiers: z.array(z.string()).optional().transform(list => list?.flatMap(tier => normalizeCodexServiceTier(tier) ?? [])),
  })).max(100),
})

export const deviceHarnessList = z.object({
  /** Null: the computer is offline, too old to say, or did not answer. The account's connections decide. */
  harnesses: z.array(z.object({
    harness: nativeCliAgentSchema,
    /** `connect`: in Settings → Model Providers. `setup`: a step on the computer itself. */
    state: z.enum(['ready', 'connect', 'setup', 'checking']),
    models: z.array(z.object({
      id: z.string(),
      label: z.string(),
      tagline: z.string(),
      efforts: z.array(z.enum(REASONING_EFFORTS)).optional(),
      serviceTiers: z.array(codexServiceTierSchema).optional(),
      /** Superseded in its family: a picker lists it only in a chat already on it. */
      older: z.boolean().optional(),
    })),
  })).nullable(),
})
export type DeviceHarnessList = z.infer<typeof deviceHarnessList>

/** A computer's `harness_list` answer as the apps read it; null when it is not one. */
export function readDeviceHarnesses(value: unknown): DeviceHarnessList['harnesses'] {
  const agents = z.array(z.unknown()).max(20).safeParse(value)
  if (!agents.success) return null
  return agents.data.flatMap((entry) => {
    const agent = reported.safeParse(entry)
    // One this server does not know yet is left out, never the whole answer.
    if (!agent.success) return []
    const status = agent.data
    const state = status.pending ? 'checking' as const
      : localHarnessUsable(status) && !status.needsUpdate && status.models.length ? 'ready' as const
      : status.connected === false ? 'connect' as const
      : 'setup' as const
    // Claude Code's rows as Web's picker names and orders them.
    const offered = status.harness === 'claude-code' ? claudePickerModels(status.models) : status.models
    const older = status.models.filter(model => !offered.some(row => row.id === model.id)).map(model => ({ ...model, older: true }))
    return [{ harness: status.harness, state, models: [...offered, ...older] }]
  })
}
