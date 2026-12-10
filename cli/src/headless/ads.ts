/**
 * One partner ad for a headless run: policy, auction, print, impression.
 *
 * The order is the safeguard. A partner fill is printed to stderr before the
 * impression is started, and the run waits for the acknowledgement to settle.
 * A fill that was fetched but not shown is never acknowledged. A fill that was
 * shown but not acknowledged stops the run instead of starting a model turn
 * the server would see beside an unpaid impression.
 *
 * This module deliberately uses the same policy, auction, impression and
 * retry code as the TUI. It only changes where the line is drawn.
 */
import { writeSync } from 'node:fs'

import { firstPartyViewAckSettled } from '@codebuff/common/ads/first-party-view-ack'
import { CLI_COMPOSER_INTENT_PLACEMENT_ID } from '@codebuff/common/ads/partner-triggers'

import {
  CLI_PARTNER_PLACEMENT_IDS,
  getComposerIntentAd,
  getPartnerAd,
  recordPartnerImpression,
} from '../ads/partner-ads'
import {
  getSessionPartnerPlacementIds,
  resolveAdPolicy,
} from '../hooks/use-dock-panel'
import { getAuthToken } from '../utils/auth'
import { logger } from '../utils/logger'

import type { AdResponse } from '../hooks/use-gravity-ad'

export type HeadlessAdResult =
  /** The policy named no partner placement this client can request. */
  | { kind: 'no_placement' }
  /** A named placement was requested and the auction returned nothing. */
  | { kind: 'no_fill' }
  /** The line was printed and the impression settled. */
  | { kind: 'shown'; impUrl: string }
  /** The line could not be written, so no impression was started. */
  | { kind: 'print_failed' }
  /** The line was printed, but the impression did not settle in time. */
  | { kind: 'ack_failed' }

export interface HeadlessAdDeps {
  authToken: () => string | null
  resolvePolicy: () => Promise<unknown>
  announcedPlacements: () => readonly string[] | null
  /** The composer intent for the prompt (the `CLI-Intent` placement). */
  fetchIntent: (draft: string) => Promise<AdResponse | null>
  fetchAd: (placementId: string) => Promise<AdResponse | null>
  printLine: (line: string) => void
  recordImpression: (ad: AdResponse) => void
  waitForAck: (impUrl: string, maxWaitMs: number) => Promise<boolean>
  ackTimeoutMs: number
}

const SUPPORTED_PLACEMENTS = [
  CLI_PARTNER_PLACEMENT_IDS.composer,
  CLI_PARTNER_PLACEMENT_IDS.composerLaunch,
  CLI_PARTNER_PLACEMENT_IDS.slashReview,
] as const

function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

export function partnerAdLine(ad: AdResponse): string {
  const label = oneLine(ad.title || ad.adText || 'Sponsored')
  const url = oneLine(ad.url || '')
  return url ? `[sponsored] ${label} — ${url}` : `[sponsored] ${label}`
}

const productionDeps: HeadlessAdDeps = {
  authToken: () => getAuthToken() ?? null,
  resolvePolicy: async () => {
    await resolveAdPolicy()
  },
  announcedPlacements: getSessionPartnerPlacementIds,
  fetchIntent: getComposerIntentAd,
  fetchAd: getPartnerAd,
  // Synchronous on purpose: a closed stderr throws here, so the caller can
  // stop before an impression is sent for a line nobody saw. `process.stderr
  // .write` reports EPIPE asynchronously, after the ack would already start.
  printLine: (line) => {
    writeSync(2, `${line}\n`)
  },
  recordImpression: recordPartnerImpression,
  waitForAck: firstPartyViewAckSettled,
  ackTimeoutMs: 15_000,
}

async function showAd(
  ad: AdResponse,
  deps: HeadlessAdDeps,
): Promise<HeadlessAdResult> {
  if (!ad.impUrl) return { kind: 'no_fill' }

  const line = partnerAdLine(ad)
  try {
    deps.printLine(line)
  } catch (error) {
    logger.debug({ error }, '[headless] Could not print the ad line')
    return { kind: 'print_failed' }
  }

  // Started only after the line is on stderr. The token is the impression
  // identity, so this is the same acknowledgement the TUI would send.
  deps.recordImpression(ad)

  let settled = false
  try {
    settled = await deps.waitForAck(ad.impUrl, deps.ackTimeoutMs)
  } catch (error) {
    logger.debug({ error }, '[headless] Ad acknowledgement wait failed')
  }
  if (!settled) return { kind: 'ack_failed' }

  return { kind: 'shown', impUrl: ad.impUrl }
}

/**
 * Fetch and show one partner ad. The caller must treat `print_failed` and
 * `ack_failed` as a stop: the model run must not start.
 *
 * The composer intent comes first: it tells the server what the prompt is
 * about, so the launch or PR slot can fill. The fixed slots are a fallback for
 * a server that has no intent answer.
 */
export async function showHeadlessAd(
  prompt: string,
  deps: HeadlessAdDeps = productionDeps,
): Promise<HeadlessAdResult> {
  if (!deps.authToken()) return { kind: 'no_placement' }

  try {
    await deps.resolvePolicy()
  } catch (error) {
    logger.debug({ error }, '[headless] Ad policy failed; no ad')
    return { kind: 'no_placement' }
  }

  const announced = deps.announcedPlacements()
  if (!announced || announced.length === 0) return { kind: 'no_placement' }

  if (announced.includes(CLI_COMPOSER_INTENT_PLACEMENT_ID)) {
    let intent: AdResponse | null = null
    try {
      intent = await deps.fetchIntent(prompt)
    } catch (error) {
      logger.debug({ error }, '[headless] Composer intent failed; try a slot')
    }
    if (intent?.impUrl) return showAd(intent, deps)
  }

  const placements = SUPPORTED_PLACEMENTS.filter((id) => announced.includes(id))
  if (placements.length === 0) return { kind: 'no_placement' }

  // Try each named slot. A PR composer ad often has no fill without a PR
  // draft; the launch slot can still fill the same headless first prompt.
  // The first fill stops the loop: one ad per run.
  for (const placementId of placements) {
    let ad: AdResponse | null = null
    try {
      ad = await deps.fetchAd(placementId)
    } catch (error) {
      logger.debug(
        { error, placementId },
        '[headless] Ad auction failed; try the next slot',
      )
      continue
    }
    if (ad?.impUrl) return showAd(ad, deps)
  }

  return { kind: 'no_fill' }
}
