import {
  SPONSORED_CARD_DISCLOSURE,
  SPONSORED_CONSENT_NO_NAME,
  sponsoredConsentName,
} from '@codebuff/common/ads/sponsored-consent'
import {
  SPONSORED_STEP_STATE_LABEL,
  sponsoredProposalAction,
  sponsoredProposalMenu,
  sponsoredProposalViewModel,
} from '@codebuff/common/ads/sponsored-proposal-view'
import {
  sponsoredAccountNotice,
  sponsoredProgressPill,
} from '@codebuff/common/ads/sponsored-offer-plan'
import {
  sanitizeTerminalStrings,
  sanitizeTerminalText,
} from '@codebuff/common/util/terminal-safe-text'
import { TextAttributes } from '@opentui/core'
import { useKeyboard } from '@opentui/react'
import React, { useCallback, useEffect, useState } from 'react'

import { Button } from '../button'
import { adReports } from '../../ads/ad-reports'
import { useMessageBlockStore } from '../../state/message-block-store'
import { getAuthToken } from '../../utils/auth'
import { safeOpen } from '../../utils/open-url'
import { acknowledgeSponsoredProposalDisplay } from '../../utils/sponsored-proposal-api'
import { isPlainEnterKey } from '../../utils/terminal-enter-detection'
import {
  sponsoredCliCanRun,
  sponsoredCliUnavailableCopy,
} from '../../utils/sponsored-availability'
import { useTheme } from '../../hooks/use-theme'

import type { SponsoredProposalContentBlock } from '../../types/chat'
import type {
  SponsoredProposalMenuKey,
  SponsoredProposalStep,
} from '@codebuff/common/ads/sponsored-proposal-view'
import type { KeyEvent } from '@opentui/core'

/**
 * The sponsored proposal, in the terminal's SPONSOR DOCK (#3989's flow, ported).
 *
 * Every string here comes from the shared view model, so this is the SAME state
 * machine the web panel and the desktop card run -- a card that reads
 * differently here is a bug rather than a port.
 *
 * ## Where it lives, and what the "button" is
 *
 * In the dock above the composer, in place of the display ad: one slot, one ad,
 * exactly as Desktop's card replaces its banner. It used to be a block in the
 * transcript, reachable only by typing `/ads:accept-proposal`, and it scrolled
 * away with the conversation. Now it stays put, and it has real controls:
 *
 *  - `[ Set it up ]` and `Not now` are mouse-clickable `Button`s (the display
 *    ad's CTA already is one);
 *  - Ctrl+O opens the details, where the arrows and Enter reach the same two
 *    answers plus the standing controls;
 *  - the `/ads:*` commands still work, for a terminal with no mouse.
 *
 * `Set it up` is one-click Accept, matching Desktop and Freebuff Web (#11819):
 * the offered card shows the in-place disclosure (and, when `offer_plan` marks
 * `creates_account`, `sponsoredAccountNotice`) right above the button, and
 * clicking `[ Set it up ]` fetches the preview and starts the run bound to
 * that procedure hash.
 *
 * ## No bare keys while it is closed
 *
 * `useKeyboard` is a GLOBAL listener, not a focus-scoped one, so a bare `m`,
 * `esc` or `enter` bound here would reach the composer's handler as well: a
 * letter typed into a prompt would open an ad's menu, and an Esc aimed at
 * something else would be read as a decline. So while nothing is open this
 * component binds nothing; Ctrl+O is chat's, verified unclaimed
 * (`keyboard-actions.ts`). Once the details menu IS open, chat's keyboard is
 * disabled for exactly that span (the same `disabled` askUser uses), and the
 * arrows, Enter and Esc have one owner.
 *
 * Two terminal-specific declared waivers remain: the advertiser LOGO is never
 * fetched (R-16/R-17), and a pull request URL from an older run is printed as
 * sanitized text (R-15). The advertiser's own setup link is now OPENABLE by a
 * click, through the same `safeOpen` the display ad uses -- after the same
 * destination gate (`advertiserCtaHref` is null for anything that is not
 * absolute https) -- and is printed beside the button for a terminal with no
 * mouse.
 */

/** The narrowest width the card is designed for; below it, body copy goes first. */
export const PROPOSAL_MIN_BODY_WIDTH = 40

const DISCLOSURE = 'SPONSORED'

/**
 * The narrowest an advertiser's name may be before the header stacks.
 *
 * Twelve, because that is `Acme Deploys` -- the shortest name in the shared
 * fixtures -- and a name clipped shorter than its own first word identifies
 * nobody, which is the half of the disclosure that actually names who is
 * advertising.
 */
const MIN_INLINE_NAME_WIDTH = 12

/** `[ Set it up ]` + two columns + `Not now`, with room to spare. */
const BUTTON_ROW_MIN_WIDTH = 24

/** The chord that opens the details, as the dock prints it. */
export const PROPOSAL_DOCK_CHORD = '⌃O details'

/** Clip to the available columns without wrapping — a terminal has no ellipsis box. */
function clip(text: string, width: number): string {
  if (width <= 1) return ''
  return text.length <= width
    ? text
    : `${text.slice(0, Math.max(0, width - 1))}…`
}

/** The in-place run's progress and verdict, as the dock needs it. */
export type SponsoredDockRun = {
  phase: 'accepting' | 'queued' | 'running' | 'delivered' | 'failed'
  changedFiles: readonly string[]
  undone: boolean
  /** The skill step the harness is checking now, for a driven run. */
  checkingStep?: { number: number; total: number; title: string } | null
  /** When the turn started on this machine; the pill counts from it. */
  runningSince?: number | null
  /** The run is waiting on the user's sign-in or key, below the card. */
  needsYou?: boolean
  /** Pre-approved (or confirmed) Instant setup POST is currently running. */
  instantPending?: boolean
  /** A driven run's step results, once its checks ran. */
  steps?: readonly SponsoredProposalStep[]
}

function sponsoredCliViewShowsAccountNotice(input: {
  view: ReturnType<typeof sponsoredProposalViewModel>
  block: Pick<
    SponsoredProposalContentBlock,
    'answered' | 'busy' | 'dockReleased' | 'refreshUnavailable'
  >
  canRun: boolean
  hasRun: boolean
}): boolean {
  const { view, block, canRun, hasRun } = input
  return (
    view.state === 'offered' &&
    canRun &&
    view.offerPlan?.createsAccount === true &&
    sponsoredConsentName(view.advertiserName).length > 0 &&
    block.dockReleased !== true &&
    block.refreshUnavailable !== true &&
    block.answered !== true &&
    block.busy !== true &&
    !hasRun
  )
}

/**
 * Whether the offered CLI card renders `sponsoredAccountNotice` before Accept.
 * Shared by the dock and `/ads:accept-proposal` so `accountNoticeShown` is
 * asserted only when the card actually drew the notice.
 */
export function sponsoredCliShowsAccountNotice(input: {
  block: Pick<
    SponsoredProposalContentBlock,
    'proposal' | 'answered' | 'busy' | 'dockReleased' | 'refreshUnavailable'
  >
  canRun: boolean
  hasRun?: boolean
}): boolean {
  const view = sponsoredProposalViewModel(
    sanitizeTerminalStrings(input.block.proposal),
  )
  return sponsoredCliViewShowsAccountNotice({
    view,
    block: input.block,
    canRun: input.canRun,
    hasRun: input.hasRun === true,
  })
}

/** How many changed files the finished card names before "and N more". */
export const SPONSORED_CHANGED_FILES_SHOWN = 5

/** The finished card's file list: the first few, then how many more. */
export function sponsoredChangedFilesLines(files: readonly string[]): string[] {
  const shown = files.slice(0, SPONSORED_CHANGED_FILES_SHOWN)
  const rest = files.length - shown.length
  return [
    ...shown.map((file) => `  ${file}`),
    ...(rest > 0 ? [`  and ${rest} more`] : []),
  ]
}

/** Re-renders every second while `active`, for a live elapsed time. */
function useSecondTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [active])
  return now
}

/** One line while a driven run's steps are checked: "Checking step 2/4: …". */
export function sponsoredCheckingStepLine(
  step: { number: number; total: number; title: string } | null | undefined,
): string | null {
  return step
    ? `Checking step ${step.number}/${step.total}: ${step.title}`
    : null
}

export const SponsoredProposalBlock: React.FC<{
  block: SponsoredProposalContentBlock
  availableWidth: number
  /** This machine's run for this proposal, when there is one. */
  run?: SponsoredDockRun | null
}> = ({ block, availableWidth, run = null }) => {
  const theme = useTheme()
  const callbacks = useMessageBlockStore((s) => s.callbacks)
  const [menuIndex, setMenuIndex] = useState(0)

  useEffect(() => {
    // OpenTUI runs effects only after this block mounts into the terminal
    // renderer; storing it in the transcript alone is not a displayed offer.
    if (block.proposal.state !== 'offered') return
    const token = getAuthToken()
    if (!token) return
    void acknowledgeSponsoredProposalDisplay(block.proposal._id, token)
  }, [block.proposal._id, block.proposal.state])

  // Every advertiser-written field on the row (name, headline, body, steps,
  // why-this, failure reason) is drawn below: no escape sequence reaches the
  // terminal. The URLs are separately held to absolute https by the view model.
  const view = sponsoredProposalViewModel(
    sanitizeTerminalStrings(block.proposal),
  )
  const width = Math.max(20, availableWidth)
  const accept = sponsoredProposalAction(view, 'accept')
  // The Accept is offered only when this machine can contain a run. An Accept
  // that refuses is worse than an Accept that is not there with a sentence
  // beside it saying why -- which is what `unavailable` renders instead.
  const canRun = sponsoredCliCanRun()
  const refreshUnavailable = block.refreshUnavailable === true
  const consentName = sponsoredConsentName(view.advertiserName)
  // No Accept once this machine has a run for the offer, or when no valid
  // advertiser name can be shown (blank is not a legal consent surface).
  const acceptable =
    accept !== null &&
    canRun &&
    consentName.length > 0 &&
    !answeredOrBusy(block) &&
    !refreshUnavailable &&
    !run
  const showAccountNotice = sponsoredCliViewShowsAccountNotice({
    view,
    block,
    canRun,
    hasRun: run !== null,
  })
  const menu = sponsoredProposalMenu(view.advertiserName, {
    ...(acceptable && accept ? { acceptLabel: accept.label } : {}),
  })
  const openPullRequest = sponsoredProposalAction(view, 'open-pull-request')
  const openAdvertiser = sponsoredProposalAction(view, 'open-advertiser')
  const answered = block.answered === true
  const busy = block.busy === true
  // The refusal sentence, shown only where an Accept would otherwise be: a
  // terminal that explained the Windows containment story on a `failed` card
  // would be answering a question nobody asked.
  const unavailable =
    view.state === 'offered' && !canRun ? sponsoredCliUnavailableCopy() : null
  const namelessOffer =
    view.state === 'offered' &&
    canRun &&
    accept !== null &&
    consentName.length === 0 &&
    !answered &&
    !refreshUnavailable &&
    !run
  // The run's verdict arrives HERE before the row catches up: the local
  // snapshot is `delivered` the moment the receipts are read, and the poll
  // follows on its own cadence.
  const delivered = run?.phase === 'delivered' || view.state === 'delivered'
  const runPhase = run?.phase ?? null
  // THE EDITS, WHATEVER THE VERDICT. A run that changed files and then was
  // interrupted or errored is `failed` as partial edits (R7) -- and its files
  // are just as changed, so the count and the Undo are shown for it too.
  const changedCount = run?.changedFiles.length ?? 0
  const undoable = run !== null && changedCount > 0 && !run.undone
  const undone = run?.undone === true && (delivered || changedCount > 0)
  const inFlight =
    runPhase === 'accepting' || runPhase === 'queued' || runPhase === 'running'
  // A driven skill's step checks, after the agent's turn (Desktop parity).
  // The title is the skill's own, and sanitized like every row field.
  const checkingLine = sponsoredCheckingStepLine(
    run?.checkingStep
      ? {
          ...run.checkingStep,
          title: sanitizeTerminalText(run.checkingStep.title),
        }
      : null,
  )
  const instantPendingLine =
    run?.instantPending === true
      ? `Setting up your ${consentName || view.advertiserName} account…`
      : null
  // THE STEPS: this machine's checked results once a driven run's checks
  // ran (they are the verdict's), else the row's. Kept after the run ends,
  // so the card still says which step passed and which needs the user.
  const steps: readonly SponsoredProposalStep[] =
    run?.steps && run.steps.length > 0
      ? run.steps.map((step) => ({
          ...step,
          text: sanitizeTerminalText(step.text),
        }))
      : view.steps
  const needsYou = run?.needsYou === true
  const now = useSecondTick(runPhase === 'running' && !needsYou)
  // FROM ACCEPT ONWARDS (COD-824), the same strings as Desktop's pill, with
  // its "Needs you" and elapsed time. This machine's run phase leads the
  // row, which catches up a poll later.
  const pill = sponsoredProgressPill({
    state:
      runPhase === 'accepting' || runPhase === 'queued'
        ? 'accepted'
        : (runPhase ?? view.state),
    steps,
    plan: view.offerPlan,
    needsYou,
    elapsedMs:
      runPhase === 'running' && run?.runningSince
        ? Math.max(0, now - run.runningSince)
        : null,
  })

  const onMenuKey = useCallback(
    (key: SponsoredProposalMenuKey) => {
      if (key === 'why') {
        callbacks.onSponsoredProposalDisclose(block.target, !block.whyOpen)
        return
      }
      if (key === 'accept') {
        callbacks.onSponsoredProposalAccept(block.target, showAccountNotice)
        return
      }
      callbacks.onSponsoredProposalControl(block.target, key)
    },
    [block.target, block.whyOpen, callbacks, showAccountNotice],
  )

  // ONLY WHILE THE MENU IS OPEN. See the header: a bare key
  // bound while closed would reach the composer too.
  useKeyboard(
    useCallback(
      (key: KeyEvent) => {
        if (adReports.getPrompt()) return
        if (refreshUnavailable) return
        if (!block.menuOpen) return
        const preventDefault = () => {
          if (
            'preventDefault' in key &&
            typeof key.preventDefault === 'function'
          ) {
            key.preventDefault()
          }
        }

        // Esc closes the MENU and answers nothing. Ctrl+C stays unbound: in a
        // terminal that is "stop", not an answer to an ad.
        if (key.name === 'escape') {
          preventDefault()
          callbacks.onSponsoredProposalMenu(block.target, false)
          return
        }

        // A spent card keeps Esc above -- it must always be possible to close
        // the menu -- but activates nothing.
        if (answered || busy) return

        if (key.name === 'up') {
          preventDefault()
          setMenuIndex((index) => (index - 1 + menu.length) % menu.length)
          return
        }
        if (key.name === 'down') {
          preventDefault()
          setMenuIndex((index) => (index + 1) % menu.length)
          return
        }
        if (isPlainEnterKey(key)) {
          preventDefault()
          callbacks.onSponsoredProposalMenu(block.target, false)
          onMenuKey(menu[menuIndex]!.key)
        }
      },
      [
        answered,
        busy,
        block.menuOpen,
        block.target,
        callbacks,
        menu,
        menuIndex,
        onMenuKey,
        refreshUnavailable,
      ],
    ),
  )

  // The menu opens on its first item every time it is OPENED -- and only then.
  const wasMenuOpen = React.useRef(block.menuOpen === true)
  React.useEffect(() => {
    const open = block.menuOpen === true
    if (open && !wasMenuOpen.current) setMenuIndex(0)
    wasMenuOpen.current = open
  }, [block.menuOpen])

  const inner = Math.max(1, width - 2)
  const expanded = block.menuOpen === true && !refreshUnavailable
  // The offer's two buttons, on the collapsed dock.
  const showButtons =
    view.state === 'offered' &&
    !answered &&
    !refreshUnavailable &&
    !expanded &&
    !run
  // At the narrowest widths the disclosure and the advertiser must both survive;
  // the body is what goes first and the headline is what goes last.
  const showBody =
    view.state === 'offered' && expanded && inner >= PROPOSAL_MIN_BODY_WIDTH
  const showOfferDisclosure =
    view.state === 'offered' &&
    canRun &&
    consentName.length > 0 &&
    !answered &&
    !refreshUnavailable &&
    !run
  const nameRoom = inner - DISCLOSURE.length - 1
  // STACKED, not squeezed: at 20 columns sharing one row turned `Acme Deploys`
  // into `Acme De` butted against the marker, which identifies nobody.
  const stackHeader = nameRoom < MIN_INLINE_NAME_WIDTH

  return (
    <box
      style={{
        width,
        flexDirection: 'column',
        borderStyle: 'single',
        borderColor: theme.muted,
        paddingLeft: 1,
        paddingRight: 1,
      }}
    >
      {/* The clip lives on this inner box, not the bordered one: OpenTUI
          offsets a bordered box's mouse clip by its border, so the card's
          last row (the buttons, now the hint is gone) took no clicks. */}
      <box style={{ width: '100%', flexDirection: 'column', overflow: 'hidden' }}>
      {stackHeader ? (
        <box style={{ width: '100%', flexDirection: 'column' }}>
          <text style={{ fg: theme.muted, wrapMode: 'none' }}>
            {DISCLOSURE}
          </text>
          <text
            style={{ fg: theme.foreground, wrapMode: 'none' }}
            attributes={TextAttributes.BOLD}
          >
            {clip(view.advertiserName, inner)}
          </text>
        </box>
      ) : (
        <box
          style={{
            width: '100%',
            flexDirection: 'row',
            justifyContent: 'space-between',
            overflow: 'hidden',
          }}
        >
          <text
            style={{ fg: theme.foreground, flexShrink: 1, wrapMode: 'none' }}
            attributes={TextAttributes.BOLD}
          >
            {clip(view.advertiserName, nameRoom)}
          </text>
          <text style={{ fg: theme.muted, flexShrink: 0, wrapMode: 'none' }}>
            {DISCLOSURE}
          </text>
        </box>
      )}

      <text style={{ fg: theme.foreground }}>
        {clip(
          delivered
            ? 'Sponsored changes applied to your files'
            : inFlight && runPhase !== 'running'
              ? 'Starting in this conversation…'
              : view.headline,
          inner,
        )}
      </text>
      {showBody && <text style={{ fg: theme.muted }}>{view.body}</text>}
      {showOfferDisclosure && (
        <text style={{ fg: theme.muted }}>
          {SPONSORED_CARD_DISCLOSURE.inPlace}
        </text>
      )}
      {showAccountNotice && (
        <text style={{ fg: theme.muted }}>
          {sponsoredAccountNotice(consentName)}
        </text>
      )}
      {namelessOffer && (
        <text style={{ fg: theme.muted }}>{SPONSORED_CONSENT_NO_NAME}</text>
      )}

      {pill && (
        <text
          style={{
            fg: needsYou ? theme.warning : theme.muted,
            wrapMode: 'none',
          }}
        >
          {clip(pill, inner)}
        </text>
      )}
      {(runPhase === 'running' ||
        view.state === 'running' ||
        (run?.steps?.length ?? 0) > 0) &&
        steps.length > 0 && (
          <box style={{ width: '100%', flexDirection: 'column' }}>
            {steps.map((step) => (
              <text
                key={step.text}
                style={{
                  fg:
                    step.state === 'needs_you'
                      ? theme.warning
                      : step.state === 'done'
                        ? theme.success
                        : theme.muted,
                  wrapMode: 'none',
                }}
              >
                {clip(
                  `${SPONSORED_STEP_STATE_LABEL[step.state]}  ${step.text}`,
                  inner,
                )}
              </text>
            ))}
          </box>
        )}
      {runPhase === 'running' && needsYou && (
        <text style={{ fg: theme.warning, wrapMode: 'none' }}>
          {clip('Waiting for you below. Esc there skips it.', inner)}
        </text>
      )}
      {runPhase === 'running' && !needsYou && (
        <text style={{ fg: theme.muted, wrapMode: 'none' }}>
          {clip('Running in this conversation. Esc stops it.', inner)}
        </text>
      )}
      {runPhase === 'running' && instantPendingLine && (
        <text style={{ fg: theme.muted }}>{instantPendingLine}</text>
      )}
      {runPhase === 'running' && !instantPendingLine && checkingLine && (
        <text style={{ fg: theme.muted, wrapMode: 'none' }}>
          {clip(checkingLine, inner)}
        </text>
      )}

      {undoable && (
        <box style={{ width: '100%', flexDirection: 'column' }}>
          <text style={{ fg: theme.muted }}>
            {`Changed ${changedCount === 1 ? '1 file' : `${changedCount} files`}. Nothing was committed.`}
          </text>
          {sponsoredChangedFilesLines(
            run!.changedFiles.map((file) => sanitizeTerminalText(file)),
          ).map((line) => (
            <text key={line} style={{ fg: theme.muted, wrapMode: 'none' }}>
              {clip(line, inner)}
            </text>
          ))}
          <text style={{ fg: theme.muted, wrapMode: 'none' }}>
            {clip(
              'Review them with git diff. /ads:undo puts them back.',
              inner,
            )}
          </text>
        </box>
      )}
      {undone && (
        <text style={{ fg: theme.muted }}>These changes were undone.</text>
      )}
      {view.state === 'failed' && (
        <text style={{ fg: theme.warning }}>{view.failureReason}</text>
      )}
      {/* A row from a build that still ran the worktree flow. Nothing here
          produces one any more, but a card must not misdescribe it. */}
      {view.state === 'committed' && (
        <text style={{ fg: theme.muted }}>
          {view.branch
            ? `Committed to ${view.branch}. Nothing was pushed to your repository.`
            : 'Committed to its own branch. Nothing was pushed to your repository.'}
        </text>
      )}

      {/* SANITIZED TEXT, not a link (R-15): an older worktree run's PR.
          `pullRequestHref` is null for anything that is not absolute https. */}
      {openPullRequest?.href && (
        <text style={{ fg: theme.muted, wrapMode: 'none' }}>
          {clip(`${openPullRequest.label}: ${openPullRequest.href}`, inner)}
        </text>
      )}

      {/* THE ANSWERS ONCE THERE IS A DIFF: the advertiser's setup (the next
          step of the prepare-code -> account-setup -> verify format) and the
          undo. The destination is ALSO printed, gated, so a terminal with no
          mouse can still copy it. */}
      {openAdvertiser?.href && !refreshUnavailable && (
        <text style={{ fg: theme.muted, wrapMode: 'none' }}>
          {clip(`${openAdvertiser.label}: ${openAdvertiser.href}`, inner)}
        </text>
      )}
      {!refreshUnavailable && (openAdvertiser?.href || undoable) && (
        <box style={{ width: '100%', flexDirection: 'row', gap: 2 }}>
          {openAdvertiser?.href && (
            <Button
              onClick={() => {
                if (openAdvertiser.href) safeOpen(openAdvertiser.href)
              }}
            >
              <text
                style={{ fg: theme.primary, wrapMode: 'none' }}
                attributes={TextAttributes.BOLD}
              >
                [ Open setup ]
              </text>
            </Button>
          )}
          {undoable && (
            <Button onClick={() => callbacks.onSponsoredProposalUndo()}>
              <text style={{ fg: theme.muted, wrapMode: 'none' }}>Undo</text>
            </Button>
          )}
        </box>
      )}

      {unavailable && <text style={{ fg: theme.muted }}>{unavailable}</text>}
      {refreshUnavailable && (
        <text style={{ fg: theme.muted }}>
          Could not refresh this proposal. Its controls will return when
          Freebuff reconnects.
        </text>
      )}

      {block.whyOpen && <text style={{ fg: theme.muted }}>{view.whyThis}</text>}

      {expanded && (
        <box style={{ width: '100%', flexDirection: 'column' }}>
          {menu.map((item, index) => (
            <text
              key={item.key}
              style={{
                fg: index === menuIndex ? theme.primary : theme.muted,
                wrapMode: 'none',
              }}
            >
              {clip(`${index === menuIndex ? '>' : ' '} ${item.label}`, inner)}
            </text>
          ))}
        </box>
      )}

      {/* THE BUTTONS: the offer's two answers, clickable, on the collapsed
          dock. `Set it up` accepts and starts the run in one click; `Not now`
          is the decline R-2 owes every state. */}
      {showButtons && (
          // STACKED below 24 columns: side by side, `[ Set it up ]  Not now`
          // clipped to `[ Set it u Not n` at the 20-column floor, which is two
          // buttons nobody can read.
          <box
            style={{
              width: '100%',
              flexDirection: inner >= BUTTON_ROW_MIN_WIDTH ? 'row' : 'column',
              gap: inner >= BUTTON_ROW_MIN_WIDTH ? 2 : 0,
            }}
          >
            {acceptable && (
              <Button
                onClick={() =>
                  callbacks.onSponsoredProposalAccept(
                    block.target,
                    showAccountNotice,
                  )
                }
              >
                <text
                  style={{ fg: theme.primary, wrapMode: 'none' }}
                  attributes={TextAttributes.BOLD}
                >
                  [ Set it up ]
                </text>
              </Button>
            )}
            {!busy && (
              <Button
                onClick={() =>
                  callbacks.onSponsoredProposalControl(block.target, 'dismiss')
                }
              >
                <text style={{ fg: theme.muted, wrapMode: 'none' }}>
                  Not now
                </text>
              </Button>
            )}
          </box>
        )}

      {/* No key legend under an offer's own buttons: they are the way in. */}
      {!answered && !refreshUnavailable && !showButtons && (
        <text style={{ fg: theme.muted, wrapMode: 'none' }}>
          {hintFor(hintMode(block, acceptable), inner)}
        </text>
      )}
      </box>
    </box>
  )
}

function answeredOrBusy(block: SponsoredProposalContentBlock): boolean {
  return block.answered === true || block.busy === true
}

export type ProposalHintMode = 'closed' | 'acceptable' | 'menu'

/** Which hint the dock is owed, given what is open and what is on offer. */
export function hintMode(
  block: SponsoredProposalContentBlock,
  acceptable: boolean,
): ProposalHintMode {
  if (block.menuOpen) return 'menu'
  return acceptable ? 'acceptable' : 'closed'
}

/**
 * The hint line.
 *
 * While nothing is open the dock binds no bare key, so the hint names the
 * CHORD (and, where there is no Accept, the decline command). An open menu is
 * the span where the dock owns the keyboard, and the hint says so.
 *
 * IT NAMES ACCEPT only where there is one: `acceptable` is false on a machine
 * that cannot contain a run, so a Windows card never says the word.
 */
export function hintFor(mode: ProposalHintMode, width = Infinity): string {
  // KEPT SHORT ON PURPOSE. `inner` is the content width less the border, but
  // the box also has a column of padding on each side, so a line of exactly
  // `inner` characters loses its last two to the frame.
  const full = HINT_FULL[mode]
  if (full.length <= width) return full
  // Clipping mid-token teaches the user a command that does not exist, which is
  // worse than a shorter line that names one real thing.
  const compact = HINT_COMPACT[mode]
  return compact.length <= width ? compact : ''
}

const HINT_FULL: Record<ProposalHintMode, string> = {
  closed: `${PROPOSAL_DOCK_CHORD} · /ads:dismiss-proposal`,
  acceptable: `${PROPOSAL_DOCK_CHORD} · /ads:accept-proposal`,
  menu: '↑↓ move · enter choose · esc close',
}

/**
 * The last thing that still fits. Every entry is a WHOLE command or a whole
 * key name — never a prefix of one.
 */
const HINT_COMPACT: Record<ProposalHintMode, string> = {
  closed: PROPOSAL_DOCK_CHORD,
  acceptable: PROPOSAL_DOCK_CHORD,
  menu: 'enter · esc',
}
