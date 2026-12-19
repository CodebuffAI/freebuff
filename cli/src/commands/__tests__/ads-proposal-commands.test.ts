import { SPONSORED_ROW_FIXTURES } from '@codebuff/common/ads/__fixtures__/sponsored-proposal-rows'
import { afterEach, describe, expect, test } from 'bun:test'

import {
  handleProposalAccept,
  handleProposalDismiss,
  handleProposalMenu,
  handleProposalReport,
  handleProposalUndo,
  liveSponsoredProposal,
} from '../ads'
import { setSponsoredCliAvailability } from '../../utils/sponsored-availability'
import { useMessageBlockStore } from '../../state/message-block-store'

import type {
  ChatMessage,
  SponsoredProposalContentBlock,
} from '../../types/chat'

/**
 * The slash commands that replaced the card's bare keys (COD-376).
 *
 * `useKeyboard` registers a GLOBAL listener and chat's composer has one too,
 * so the card's `m` and `esc` fired alongside whatever the user was actually
 * typing. `/ads:proposal` and `/ads:dismiss-proposal` are therefore not a
 * convenience for when no card is on screen — they are the ONLY way to reach
 * the menu and the decline, which is why they need a test of their own.
 */

const proposalBlock = (
  over: Partial<SponsoredProposalContentBlock> = {},
): SponsoredProposalContentBlock => ({
  type: 'sponsored-proposal',
  target: 'acme/deploys',
  proposal: {
    ...SPONSORED_ROW_FIXTURES.offered,
    _id: 'proposal-1',
    advertiser_id: 'adv_acme',
  },
  ...over,
})

const withBlocks = (
  ...blocks: SponsoredProposalContentBlock[]
): ChatMessage[] =>
  blocks.map(
    (block, index) =>
      ({
        id: `m${index}`,
        role: 'assistant',
        content: '',
        blocks: [block],
      }) as unknown as ChatMessage,
  )

function recordCalls() {
  const calls: [string, ...unknown[]][] = []
  useMessageBlockStore.getState().setCallbacks({
    ...useMessageBlockStore.getState().callbacks,
    onSponsoredProposalMenu: (target, open) =>
      calls.push(['menu', target, open]),
    onSponsoredProposalControl: (target, control) =>
      calls.push(['control', target, control]),
  })
  return calls
}

afterEach(() => useMessageBlockStore.getState().reset())

describe('/ads:proposal', () => {
  test('opens the menu on the live card and says nothing', () => {
    const calls = recordCalls()
    expect(handleProposalMenu(withBlocks(proposalBlock()))).toBeNull()
    expect(calls).toEqual([['menu', 'acme/deploys', true]])
  })

  test('with no card on screen it explains rather than doing nothing', () => {
    const calls = recordCalls()
    expect(handleProposalMenu([])).toBe('No sponsored proposal on screen.')
    expect(calls).toEqual([])
  })

  test('an ANSWERED card is not a live card', () => {
    // A spent card is still in the transcript by design — it is never removed —
    // so "the last proposal block" is the wrong question to ask.
    const calls = recordCalls()
    expect(
      handleProposalMenu(withBlocks(proposalBlock({ answered: true }))),
    ).toBe('No sponsored proposal on screen.')
    expect(calls).toEqual([])
  })

  test('an unavailable refresh does not open stale controls', () => {
    const calls = recordCalls()
    expect(
      handleProposalMenu(
        withBlocks(proposalBlock({ refreshUnavailable: true })),
      ),
    ).toContain('Could not refresh')
    expect(calls).toEqual([])
  })

  test('the newest live card wins when the transcript holds several', () => {
    const calls = recordCalls()
    handleProposalMenu(
      withBlocks(
        proposalBlock({ target: 'old/repo', answered: true }),
        proposalBlock({ target: 'new/repo' }),
      ),
    )
    expect(calls).toEqual([['menu', 'new/repo', true]])
  })
})

describe('/ads:dismiss-proposal', () => {
  test('declines through the same control path the menu uses', () => {
    // Not a second call to the dismiss endpoint: the busy guard, the
    // `answered` bookkeeping and the failure message all live on that path,
    // and a second implementation would be a second set of rules for one
    // gesture.
    const calls = recordCalls()
    expect(handleProposalDismiss(withBlocks(proposalBlock()))).toBeNull()
    expect(calls).toEqual([['control', 'acme/deploys', 'dismiss']])
  })

  test('with no card on screen it explains rather than doing nothing', () => {
    const calls = recordCalls()
    expect(handleProposalDismiss([])).toBe('No sponsored proposal on screen.')
    expect(calls).toEqual([])
  })
})

describe('liveSponsoredProposal', () => {
  test('is null for a transcript with no proposal at all', () => {
    expect(liveSponsoredProposal([])).toBeNull()
  })
})

describe('/ads:report-proposal', () => {
  test('opens the same explanation form as the proposal menu without reporting', () => {
    const calls = recordCalls()
    expect(
      handleProposalReport(withBlocks(proposalBlock()), () => 'token'),
    ).toBeNull()
    expect(calls).toEqual([['control', 'acme/deploys', 'report']])
  })

  test('requires a current proposal and sign-in', () => {
    const calls = recordCalls()
    expect(handleProposalReport([], () => 'token')).toContain('No sponsored')
    expect(
      handleProposalReport(withBlocks(proposalBlock()), () => undefined),
    ).toContain('Sign in')
    expect(calls).toEqual([])
  })
})

/**
 * Phase 2 commands (COD-339 / COD-2529).
 *
 * `/ads:accept-proposal` goes through the same one-click Accept callback as
 * the dock's `[ Set it up ]` button, refusing off-screen, nameless, answered,
 * or unavailable offers and only asserting `accountNoticeShown` when the card
 * actually drew the notice.
 */
describe('the Phase 2 commands', () => {
  test('accept starts the run through the card callback, passing accountNoticeShown only when the notice is on screen', () => {
    setSponsoredCliAvailability('available')
    const calls = recordAcceptCalls()
    expect(handleProposalAccept(withBlocks(proposalBlock()))).toBeNull()
    expect(
      handleProposalAccept(
        withBlocks(
          proposalBlock({
            proposal: {
              ...SPONSORED_ROW_FIXTURES.offered,
              _id: 'proposal-instant',
              advertiser_id: 'adv_acme',
              offer_plan: {
                step_count: 3,
                needs_user: ['Acme key'],
                estimate_seconds: null,
                creates_account: true,
              },
            },
          }),
        ),
      ),
    ).toBeNull()
    expect(calls).toEqual([
      ['accept', 'acme/deploys', false],
      ['accept', 'acme/deploys', true],
    ])
    setSponsoredCliAvailability(null)
  })

  test('accept refuses a nameless offer', () => {
    setSponsoredCliAvailability('available')
    const calls = recordAcceptCalls()
    const nameless = proposalBlock({
      proposal: {
        ...SPONSORED_ROW_FIXTURES.offered,
        _id: 'proposal-nameless',
        advertiser_id: 'adv_acme',
        advertiser_name: '   ',
      },
    })
    expect(handleProposalAccept(withBlocks(nameless))).toContain(
      'could not say who is asking',
    )
    expect(calls).toEqual([])
    setSponsoredCliAvailability(null)
  })

  test('accept refuses a hidden dockReleased offer instead of starting it unseen', () => {
    setSponsoredCliAvailability('available')
    const calls = recordAcceptCalls()
    const hidden = proposalBlock({ dockReleased: true })
    expect(handleProposalAccept(withBlocks(hidden))).toBe(
      'No sponsored proposal on screen.',
    )
    expect(calls).toEqual([])
    setSponsoredCliAvailability(null)
  })

  test('accept says why on a machine that cannot contain a run', () => {
    // COD-336 item 3, reachable from the command as well as the card: the
    // command is typed, not clicked, so it does not go through the render-time
    // gate that hides the control.
    setSponsoredCliAvailability('unavailable:windows-no-containment')
    const calls = recordAcceptCalls()
    const message = handleProposalAccept(withBlocks(proposalBlock()))
    expect(message).toContain('Windows')
    expect(calls).toEqual([])
    setSponsoredCliAvailability(null)
  })

  test('accept refuses a row that has already been answered', () => {
    setSponsoredCliAvailability('available')
    const calls = recordAcceptCalls()
    const answered = proposalBlock({
      proposal: {
        ...SPONSORED_ROW_FIXTURES.committed,
        _id: 'proposal-1',
        advertiser_id: 'adv_acme',
      },
    })
    expect(handleProposalAccept(withBlocks(answered))).toContain(
      'already been answered',
    )
    expect(calls).toEqual([])
    setSponsoredCliAvailability(null)
  })

  test('accept with no card on screen says so, and starts nothing', () => {
    setSponsoredCliAvailability('available')
    const calls = recordAcceptCalls()
    expect(handleProposalAccept([])).toBe('No sponsored proposal on screen.')
    expect(calls).toEqual([])
    setSponsoredCliAvailability(null)
  })

  test('accept is paused while the current proposal is unavailable', () => {
    setSponsoredCliAvailability('available')
    const calls = recordAcceptCalls()
    expect(
      handleProposalAccept(
        withBlocks(proposalBlock({ refreshUnavailable: true })),
      ),
    ).toContain('Could not refresh')
    expect(calls).toEqual([])
    setSponsoredCliAvailability(null)
  })

  test('/ads:undo goes through the same callback as the dock’s Undo', () => {
    // One implementation of the undo, so the transcript line and the brief to
    // the conversation's agent cannot differ by how the user asked.
    let undos = 0
    useMessageBlockStore.getState().setCallbacks({
      ...useMessageBlockStore.getState().callbacks,
      onSponsoredProposalUndo: () => {
        undos += 1
      },
    })
    handleProposalUndo()
    expect(undos).toBe(1)
  })
})

function recordAcceptCalls() {
  const calls: [string, ...unknown[]][] = []
  useMessageBlockStore.getState().setCallbacks({
    ...useMessageBlockStore.getState().callbacks,
    onSponsoredProposalAccept: (target, accountNoticeShown) =>
      calls.push(['accept', target, accountNoticeShown]),
  })
  return calls
}

describe('the commands are reachable by typing them', () => {
  test('every sponsored-proposal command resolves through the registry', async () => {
    // The dock owns no bare keys, so for a terminal with no mouse a command
    // that is not in the registry is a control the user cannot reach at all.
    const { findCommand } = await import('../command-registry')
    for (const name of [
      'ads:proposal',
      'ads:dismiss-proposal',
      'ads:accept-proposal',
      'ads:undo',
      'ads:proposals-off',
      'ads:report-proposal',
    ]) {
      expect(findCommand(name)?.name, name).toBe(name)
    }
  })

  test('the worktree delivery commands are gone with the worktree', async () => {
    // An in-place run commits nothing and pushes nothing (#3989).
    const { findCommand } = await import('../command-registry')
    expect(findCommand('ads:pull-request')).toBeUndefined()
    expect(findCommand('ads:remove-worktree')).toBeUndefined()
  })
})
