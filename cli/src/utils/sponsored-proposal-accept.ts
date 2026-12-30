import {
  SPONSORED_CONSENT_NO_NAME,
  sponsoredConsentName,
} from '@codebuff/common/ads/sponsored-consent'
import { sanitizeTerminalText } from '@codebuff/common/util/terminal-safe-text'

import type { SponsoredProposalContentBlock } from '../types/chat'
import type {
  SponsoredRun,
  SponsoredRunOutcome,
  SponsoredTaskEvidence,
} from './sponsored-run'

export interface SponsoredProposalAcceptDeps {
  findProposalBlock: (target: string) => SponsoredProposalContentBlock | null
  patchProposalBlock: (
    target: string,
    patch: Partial<SponsoredProposalContentBlock>,
    proposalId?: string,
  ) => void
  getTaskEvidence: () => SponsoredTaskEvidence | null
  getProjectRoot: () => string
  getChatEpoch: () => number
  getAuthToken: () => string | null | undefined
  getRun: (projectRoot: string) => Pick<
    SponsoredRun,
    'consentFor' | 'accept' | 'interrupt'
  >
  postSystemMessage: (text: string) => void
  logDebug?: (error: unknown, message: string) => void
  busyRef: { current: boolean }
}

/**
 * One-click Accept, matching Desktop and Freebuff Web (#11819): fetches the
 * exact reviewed procedure through the preview route, then calls funded
 * Accept bound to that `procedureSha256` and queues the local run.
 *
 * - Re-checks chat epoch, auth token, project root and live card state after
 *   the preview await so `/new`, logout or proposal replacement mid-preview
 *   cannot fund and start an old task in a different chat.
 * - Never auto-retries on `procedure_changed` so the user decides whether to
 *   accept again.
 * - Always clears both `busyRef` and the block's `busy` flag on every exit.
 */
export function startSponsoredProposalAccept(input: {
  target: string
  accountNoticeShown?: boolean
  deps: SponsoredProposalAcceptDeps
}): Promise<void> | null {
  const { target, accountNoticeShown = false, deps } = input
  const block = deps.findProposalBlock(target)
  if (
    !block ||
    block.busy ||
    block.answered ||
    block.dockReleased ||
    block.refreshUnavailable ||
    deps.busyRef.current
  ) {
    return null
  }
  if (
    !sponsoredConsentName(
      sanitizeTerminalText(block.proposal.advertiser_name),
    )
  ) {
    deps.postSystemMessage(SPONSORED_CONSENT_NO_NAME)
    return null
  }

  const proposal = block.proposal
  const task = deps.getTaskEvidence()
  const startEpoch = deps.getChatEpoch()
  const startAuthToken = deps.getAuthToken()
  const startProjectRoot = deps.getProjectRoot()

  const sameSession = (): boolean =>
    deps.getChatEpoch() === startEpoch &&
    deps.getAuthToken() === startAuthToken &&
    deps.getProjectRoot() === startProjectRoot

  const stillLiveCard = (): boolean => {
    if (!sameSession()) return false
    const current = deps.findProposalBlock(target)
    return (
      current !== null &&
      current.proposal._id === proposal._id &&
      !current.answered &&
      !current.dockReleased &&
      !current.refreshUnavailable
    )
  }

  deps.busyRef.current = true
  deps.patchProposalBlock(target, { busy: true, menuOpen: false }, proposal._id)

  return (async () => {
    let busyCleared = false
    const clearBusy = (patch?: Partial<SponsoredProposalContentBlock>) => {
      busyCleared = true
      deps.patchProposalBlock(target, { busy: false, ...patch }, proposal._id)
    }

    try {
      let run: ReturnType<SponsoredProposalAcceptDeps['getRun']>
      let prepared: Awaited<ReturnType<SponsoredRun['consentFor']>>
      try {
        run = deps.getRun(startProjectRoot)
        prepared = await run.consentFor(proposal, task)
      } catch (error) {
        deps.logDebug?.(error, '[sponsored-run] preview failed')
        clearBusy()
        if (sameSession()) {
          deps.postSystemMessage(
            'Could not review this sponsored task. Try again.',
          )
        }
        return
      }

      if (!prepared.ok) {
        clearBusy()
        if (sameSession()) deps.postSystemMessage(prepared.message)
        return
      }

      // `/new`, logout, or a replaced/answered card arrived while preview was
      // in flight: discard the stale preview without funding or starting it.
      if (!stillLiveCard()) {
        clearBusy()
        return
      }

      let outcome: SponsoredRunOutcome
      try {
        outcome = await run.accept(proposal, prepared.runId, task, {
          accountNoticeShown: accountNoticeShown === true,
        })
      } catch (error) {
        deps.logDebug?.(error, '[sponsored-run] accept failed')
        outcome = {
          ok: false,
          message: 'Could not start this sponsored task. Try again.',
        }
      }

      if (outcome.ok && !sameSession()) {
        clearBusy()
        try {
          await run.interrupt('chat-changed')
        } catch (error) {
          deps.logDebug?.(error, '[sponsored-run] chat-changed interrupt failed')
        }
        return
      }

      // `runStarted` is what makes the poller watch: the row upstream still
      // reads `offered` until the first poll after the accept, and keying the
      // cadence on the state alone would slow it down at exactly the moment
      // watching starts to matter.
      clearBusy(outcome.ok ? { runStarted: true } : undefined)

      // THE TURN IS NOT STARTED HERE. The chat runtime starts it once the
      // conversation is free, and holds the user's queue behind it.
      if (outcome.ok) return
      if (!sameSession()) return
      deps.postSystemMessage(
        'message' in outcome
          ? outcome.message
          : 'The sponsored task was not started.',
      )
    } finally {
      if (!busyCleared) {
        deps.patchProposalBlock(target, { busy: false }, proposal._id)
      }
      deps.busyRef.current = false
    }
  })()
}
