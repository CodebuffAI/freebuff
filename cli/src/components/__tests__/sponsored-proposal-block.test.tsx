/**
 * The CLI's R layer of the sponsored-proposal conformance matrix (COD-376).
 *
 * Rows come from the SHARED fixtures in `@codebuff/common`, not from literals
 * here: the whole claim being tested is that three surfaces render the same
 * bytes, and a fixture written in this file would be the CLI grading its own
 * homework.
 *
 * Three widths, because a terminal is the only surface whose layout can be
 * taken away from it: 60 is a comfortable pane, 48 a split, and 20 is the floor
 * where the "SPONSORED" marker and the advertiser name must both still survive
 * -- body copy goes first, the headline last.
 *
 * TWO CHECKS ARE WAIVED HERE AND THE WAIVERS ARE ASSERTED, not just declared:
 * R-15 (a link) becomes sanitized text, and R-16/R-17 (a logo) becomes the
 * advertiser's name with no request minted. A waiver nobody tests is a gap
 * nobody notices.
 */
import {
  FIXTURE_ADVERTISER_CTA_URL,
  FIXTURE_ADVERTISER_NAME,
  HOSTILE_PR_URLS,
  MALFORMED_LOGO_TOKENS,
  SPONSORED_FIXTURE_STATES,
  SPONSORED_ROW_FIXTURES,
  VALID_LOGO_TOKEN,
} from '@codebuff/common/ads/__fixtures__/sponsored-proposal-rows'
import { createTestRenderer } from '@opentui/core/testing'
import { createRoot, flushSync } from '@opentui/react'
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import React from 'react'

import {
  SponsoredProposalBlock,
  hintFor,
  hintMode,
} from '../blocks/sponsored-proposal-block'
import { initializeThemeStore } from '../../hooks/use-theme'
import { setSponsoredCliAvailability } from '../../utils/sponsored-availability'
import { useMessageBlockStore } from '../../state/message-block-store'

import type {
  SponsoredProposalContentBlock,
  ContentBlock,
} from '../../types/chat'
import type { SponsoredProposalRow } from '@codebuff/common/ads/sponsored-proposal-view'

beforeAll(() => {
  initializeThemeStore()
  // PINNED, so every frame below is the same bytes on a Mac, on CI's Linux and
  // on a Windows box. The card's Accept is gated on what the HOST can contain
  // (COD-336 item 3), so a snapshot taken from an unpinned probe records the
  // machine that ran it rather than the card.
  setSponsoredCliAvailability('available')
})

afterAll(() => setSponsoredCliAvailability(null))

const WIDTHS = [20, 48, 60] as const

const blockFor = (
  row: SponsoredProposalRow,
  over: Partial<SponsoredProposalContentBlock> = {},
): SponsoredProposalContentBlock => ({
  type: 'sponsored-proposal',
  target: 'acme/deploys',
  proposal: { ...row, _id: 'proposal-1', advertiser_id: 'adv_acme' },
  ...over,
})

const render = async (
  block: SponsoredProposalContentBlock,
  width: number,
): Promise<string> => {
  const setup = await createTestRenderer({ width, height: 24 })
  const root = createRoot(setup.renderer)
  flushSync(() => {
    root.render(
      <SponsoredProposalBlock block={block} availableWidth={width} />,
    )
  })
  try {
    await setup.renderOnce()
    return setup.captureCharFrame()
  } finally {
    flushSync(() => root.unmount())
    setup.renderer.destroy()
  }
}

describe('every state, at every width', () => {
  for (const width of WIDTHS) {
    test(`R-1 / R-19 the disclosure and the advertiser survive at ${width} columns`, async () => {
      for (const state of SPONSORED_FIXTURE_STATES) {
        const frame = await render(
          blockFor(SPONSORED_ROW_FIXTURES[state]),
          width,
        )
        // The two things that may never be dropped: that this is an ad, and
        // whose. At 20 columns everything else is negotiable.
        expect(frame, `${state} at ${width}`).toContain('SPONSORED')
        expect(frame, `${state} at ${width}`).toContain('Acme')
      }
    })
  }

  test('R-3: the Accept exists only where a run can actually be contained', async () => {
    // Phase 2 un-waives R-3, and the property that replaces "there is no
    // Accept" is narrower and more useful: the control tracks the MACHINE.
    // `offered` is the only state with an answer to give, and a card is drawn
    // identically everywhere else.
    setSponsoredCliAvailability('available')
    const acceptable = await render(
      blockFor(SPONSORED_ROW_FIXTURES.offered, { menuOpen: true }),
      60,
    )
    expect(acceptable).toContain('Set it up for me')

    // COD-336 item 3, as rendered: on Windows the card SAYS why instead of
    // offering an Accept that cannot work. The reason is the shared copy, so a
    // terminal never writes its own account of the containment story.
    setSponsoredCliAvailability('unavailable:windows-no-containment')
    const refused = await render(
      blockFor(SPONSORED_ROW_FIXTURES.offered, { menuOpen: true }),
      60,
    )
    expect(refused).not.toContain('Set it up for me')
    expect(refused).toContain('Windows')

    // And no state but `offered` offers one, on either machine.
    for (const availability of [
      'available',
      'unavailable:windows-no-containment',
    ] as const) {
      setSponsoredCliAvailability(availability)
      for (const state of SPONSORED_FIXTURE_STATES) {
        if (state === 'offered') continue
        for (const width of WIDTHS) {
          const frame = await render(
            blockFor(SPONSORED_ROW_FIXTURES[state], { menuOpen: true }),
            width,
          )
          expect(frame, `${state} at ${width}`).not.toContain(
            'Set it up for me',
          )
        }
      }
    }
    setSponsoredCliAvailability('available')
  })

  test('a failed refresh is visible and exposes no stale controls', async () => {
    const frame = await render(
      blockFor(SPONSORED_ROW_FIXTURES.offered, {
        refreshUnavailable: true,
        menuOpen: true,
      }),
      60,
    )
    expect(frame).toContain('Could not refresh this proposal')
    expect(frame).not.toContain('Set it up')
    expect(frame).not.toContain('/ads:accept-proposal')
  })

  test('the offered card shows the in-place disclosure and, when creates_account is set, the account notice', async () => {
    setSponsoredCliAvailability('available')
    const plain = await render(blockFor(SPONSORED_ROW_FIXTURES.offered), 60)
    expect(plain).toContain('Edits files here, commits nothing, undo anytime')
    expect(plain).not.toContain('account using your email')

    const instant = await render(
      blockFor({
        ...SPONSORED_ROW_FIXTURES.offered,
        offer_plan: {
          step_count: 3,
          needs_user: ['Acme key'],
          estimate_seconds: null,
          creates_account: true,
        },
      }),
      60,
    )
    const flat = instant.replace(/[│\s]+/g, ' ')
    expect(flat).toContain(
      'This will create your Acme Deploys account using your email.',
    )
    expect(instant).toContain('[ Set it up ]')
  })

  test('a hostile advertiser name cannot restyle the card or hide the buttons', async () => {
    const hostile = `\u202eEVIL\u200b${'x'.repeat(4_000)}`
    const out = await render(
      blockFor({
        ...SPONSORED_ROW_FIXTURES.offered,
        advertiser_name: hostile,
        offer_plan: {
          step_count: 2,
          needs_user: ['Key'],
          estimate_seconds: null,
          creates_account: true,
        },
      }),
      60,
    )
    expect(out).not.toContain('\u202e')
    expect(out).toContain('Edits files here')
    expect(out).toContain('[ Set it up ]')
    expect(out).toContain('Not now')
  })

  test('a nameless offer states a refusal and hides Accept', async () => {
    const out = await render(
      blockFor({
        ...SPONSORED_ROW_FIXTURES.offered,
        advertiser_name: '   ',
      }),
      60,
    )
    expect(out).toContain('could not say who is asking')
    expect(out).not.toContain('[ Set it up ]')
    expect(out).toContain('Not now')
  })

  test('R-2 every state offers the same one decline, and names it', async () => {
    // Never a bare key: `useKeyboard` is a global listener, so an Esc decline
    // reached the card at the same time as whatever the user was actually
    // cancelling. On an offer it is the `Not now` BUTTON beside `Set it up`;
    // everywhere else it is the command.
    expect(
      await render(blockFor(SPONSORED_ROW_FIXTURES.offered), 60),
    ).toContain('Not now')
    for (const state of SPONSORED_FIXTURE_STATES) {
      if (state === 'offered') continue
      expect(
        await render(blockFor(SPONSORED_ROW_FIXTURES[state]), 60),
      ).toContain('/ads:dismiss-proposal')
    }
  })

  test('the offer has real buttons and no key legend under them', async () => {
    const frame = await render(blockFor(SPONSORED_ROW_FIXTURES.offered), 60)
    expect(frame).toContain('[ Set it up ]')
    expect(frame).toContain('Not now')
    expect(frame).not.toContain('⌃O details')
    expect(frame).not.toContain('/ads:accept-proposal')
  })

  test('a delivered run offers the undo, and says nothing was committed', async () => {
    const setup = await createTestRenderer({ width: 60, height: 24 })
    const root = createRoot(setup.renderer)
    flushSync(() => {
      root.render(
        <SponsoredProposalBlock
          block={blockFor(SPONSORED_ROW_FIXTURES.offered, { runStarted: true })}
          availableWidth={60}
          run={{
            phase: 'delivered',
            changedFiles: ['src/db.ts', '.env.example'],
            undone: false,
          }}
        />,
      )
    })
    try {
      await setup.renderOnce()
      const frame = setup.captureCharFrame()
      expect(frame).toContain('Sponsored changes applied to your files')
      expect(frame).toContain('Changed 2 files. Nothing was committed.')
      expect(frame).toContain('Undo')
      expect(frame).not.toContain('[ Set it up ]')
    } finally {
      flushSync(() => root.unmount())
      setup.renderer.destroy()
    }
  })

  test('a driven run shows the step its checks are on, and only while running', async () => {
    const draw = async (phase: 'running' | 'delivered') => {
      const setup = await createTestRenderer({ width: 60, height: 24 })
      const root = createRoot(setup.renderer)
      flushSync(() => {
        root.render(
          <SponsoredProposalBlock
            block={blockFor(SPONSORED_ROW_FIXTURES.offered, {
              runStarted: true,
            })}
            availableWidth={60}
            run={{
              phase,
              changedFiles: [],
              undone: false,
              checkingStep: { number: 2, total: 4, title: 'Wire the client' },
            }}
          />,
        )
      })
      try {
        await setup.renderOnce()
        return setup.captureCharFrame()
      } finally {
        flushSync(() => root.unmount())
        setup.renderer.destroy()
      }
    }
    expect(await draw('running')).toContain(
      'Checking step 2/4: Wire the client',
    )
    expect(await draw('delivered')).not.toContain('Checking step')
  })

  test('a running dock shows Instant setup inline status without claiming needsYou', async () => {
    const setup = await createTestRenderer({ width: 60, height: 24 })
    const root = createRoot(setup.renderer)
    flushSync(() => {
      root.render(
        <SponsoredProposalBlock
          block={blockFor(SPONSORED_ROW_FIXTURES.offered, {
            runStarted: true,
          })}
          availableWidth={60}
          run={{
            phase: 'running',
            changedFiles: [],
            undone: false,
            needsYou: false,
            instantPending: true,
          }}
        />,
      )
    })
    try {
      await setup.renderOnce()
      const frame = setup.captureCharFrame()
      expect(frame).toContain('Running in this conversation. Esc stops it.')
      expect(frame).toContain('Setting up your Acme Deploys account…')
      expect(frame).not.toContain('Waiting for you below')
    } finally {
      flushSync(() => root.unmount())
      setup.renderer.destroy()
    }
  })
})

describe('a run that failed after changing files (R7 partial edits)', () => {
  const renderWithRun = async (
    row: SponsoredProposalRow,
    run: React.ComponentProps<typeof SponsoredProposalBlock>['run'],
  ): Promise<string> => {
    const setup = await createTestRenderer({ width: 60, height: 24 })
    const root = createRoot(setup.renderer)
    flushSync(() => {
      root.render(
        <SponsoredProposalBlock
          block={blockFor(row, { runStarted: true })}
          availableWidth={60}
          run={run}
        />,
      )
    })
    try {
      await setup.renderOnce()
      return setup.captureCharFrame()
    } finally {
      flushSync(() => root.unmount())
      setup.renderer.destroy()
    }
  }

  test('still names the changed files and offers the undo', async () => {
    // Before the row catches up, and after: the files moved either way.
    for (const row of [
      SPONSORED_ROW_FIXTURES.offered,
      SPONSORED_ROW_FIXTURES.failed,
    ]) {
      const frame = await renderWithRun(row, {
        phase: 'failed',
        changedFiles: ['src/db.ts'],
        undone: false,
      })
      expect(frame).toContain('Changed 1 file. Nothing was committed.')
      expect(frame).toContain('Undo')
      expect(frame).not.toContain('Sponsored changes applied to your files')
    }
  })

  test('once undone, says so and offers no second undo', async () => {
    const frame = await renderWithRun(SPONSORED_ROW_FIXTURES.failed, {
      phase: 'failed',
      changedFiles: ['src/db.ts', 'src/new.ts'],
      undone: true,
    })
    expect(frame).toContain('These changes were undone.')
    expect(frame).not.toContain('Changed 2 files')
    expect(frame).not.toContain('Undo')
  })

  test('a failed run that changed nothing offers no undo', async () => {
    const frame = await renderWithRun(SPONSORED_ROW_FIXTURES.failed, {
      phase: 'failed',
      changedFiles: [],
      undone: false,
    })
    expect(frame).not.toContain('Changed')
    expect(frame).not.toContain('Undo')
    expect(frame).not.toContain('undone')
  })
})

describe('states that carry more than a headline', () => {
  test('R-5 running renders the todo-dock vocabulary and the count', async () => {
    const frame = await render(blockFor(SPONSORED_ROW_FIXTURES.running), 60)
    expect(frame).toContain('1/3')
    expect(frame).toContain('In progress')
    expect(frame).toContain('Wire the deploy hook')
  })

  test('R-7 / R-8 / R-10 committed names the branch and claims no PR', async () => {
    const frame = await render(blockFor(SPONSORED_ROW_FIXTURES.committed), 60)
    expect(frame).toContain('sponsored/acme-deploys')
    expect(frame).toContain('Nothing was pushed')
    expect(frame).not.toContain('http')
  })

  test('R-8 an absent branch drops the clause rather than guessing one', async () => {
    const frame = await render(
      blockFor({ ...SPONSORED_ROW_FIXTURES.committed, branch: undefined }),
      60,
    )
    expect(frame).toContain('its own branch')
    expect(frame).not.toContain('sponsored/acme-deploys')
  })

  test('R-12 failed shows the reason', async () => {
    expect(await render(blockFor(SPONSORED_ROW_FIXTURES.failed), 60)).toContain(
      'Budget exceeded',
    )
  })
})

describe('the advertiser CTA (COD-512)', () => {
  test('a settled CTA is printed as sanitized text under the neutral label', async () => {
    const frame = await render(
      blockFor({
        ...SPONSORED_ROW_FIXTURES.committed,
        advertiser_cta_url: FIXTURE_ADVERTISER_CTA_URL,
      }),
      120,
    )
    expect(frame).toContain(
      `Set up ${FIXTURE_ADVERTISER_NAME}: ${FIXTURE_ADVERTISER_CTA_URL}`,
    )
  })

  test('an unsettled row prints no CTA and no placeholder', async () => {
    const frame = await render(blockFor(SPONSORED_ROW_FIXTURES.committed), 120)
    expect(frame).not.toContain('Create your')
  })

  test('no hostile CTA URL is ever printed, and the card survives', async () => {
    for (const advertiser_cta_url of HOSTILE_PR_URLS) {
      const frame = await render(
        blockFor({ ...SPONSORED_ROW_FIXTURES.committed, advertiser_cta_url }),
        60,
      )
      expect(frame, advertiser_cta_url).not.toContain('Create your')
      if (advertiser_cta_url.length > 0) {
        expect(frame, advertiser_cta_url).not.toContain(
          advertiser_cta_url.slice(0, 12),
        )
      }
      expect(frame, advertiser_cta_url).toContain('SPONSORED')
    }
  })
})

describe('the two waivers, asserted', () => {
  test('R-15 is waived: an https PR is sanitized TEXT, never a link', async () => {
    const frame = await render(blockFor(SPONSORED_ROW_FIXTURES.landed), 60)
    // A terminal cannot make a link; it can print a destination the user may
    // copy. What must still hold is that only a gated URL is ever printed.
    expect(frame).toContain('https://github.com/x/y/pull/7')
  })

  test('R-14 no hostile URL is ever printed, and the card survives', async () => {
    for (const state of ['landed', 'merged'] as const) {
      for (const pr_url of HOSTILE_PR_URLS) {
        const frame = await render(
          blockFor({ ...SPONSORED_ROW_FIXTURES[state], pr_url }),
          60,
        )
        if (pr_url.length > 0) {
          expect(frame, `${state}: ${pr_url}`).not.toContain(
            pr_url.slice(0, 12),
          )
        }
        // Losing the link costs a click; losing the card would withhold the
        // news that a sponsored thread reached the user's repository.
        expect(frame, `${state}: ${pr_url}`).toContain('SPONSORED')
      }
    }
  })

  test('R-16 / R-17 are waived: no logo is fetched, and the token never appears', async () => {
    // The strongest form this surface can state it in: a valid token, three
    // malformed ones and no token at all all render the same frame.
    const noToken = await render(blockFor(SPONSORED_ROW_FIXTURES.offered), 60)
    for (const token of [VALID_LOGO_TOKEN, ...MALFORMED_LOGO_TOKENS]) {
      const frame = await render(
        blockFor({
          ...SPONSORED_ROW_FIXTURES.offered,
          advertiser_logo_token: token,
        }),
        60,
      )
      expect(frame, JSON.stringify(token)).toBe(noToken)
      expect(frame).not.toContain('creative-image')
    }
  })
})

/**
 * The frames themselves, checked in.
 *
 * The assertions above say what must be present; this says what it LOOKS like,
 * which is the half a terminal card actually gets wrong -- a clipped headline,
 * a wrapped disclosure, a step column that eats the step text. Reviewing a diff
 * of these is the only way that shows up before a user sees it.
 *
 * Regenerate deliberately: `UPDATE_PROPOSAL_FRAMES=1 bun test
 * sponsored-proposal-block`. A frame that changed without anyone intending it
 * fails here, which is the point.
 */
describe('checked-in frames', () => {
  const SNAPSHOT = join(
    import.meta.dir,
    '__snapshots__',
    'sponsored-proposal-frames.txt',
  )

  test('every state at 20, 48 and 60 columns', async () => {
    const sections: string[] = []
    for (const state of SPONSORED_FIXTURE_STATES) {
      for (const width of WIDTHS) {
        const frame = await render(
          blockFor(SPONSORED_ROW_FIXTURES[state]),
          width,
        )
        sections.push(
          `=== ${state} @ ${width} ===\n${frame.replace(/[ \t]+$/gm, '')}`,
        )
      }
    }
    // PHASE 2's two new renders, at the same three widths (COD-339). The
    // consent is the screen a run cannot start without, and the Windows card is
    // the refusal COD-336 item 3 requires -- both are things a diff should show
    // before a user does.
    sections.push(...(await extraSections()))
    const rendered = `${sections.join('\n')}\n`
    if (process.env.UPDATE_PROPOSAL_FRAMES === '1') {
      mkdirSync(dirname(SNAPSHOT), { recursive: true })
      writeFileSync(SNAPSHOT, rendered)
    }
    expect(
      readFileSync(SNAPSHOT, 'utf8'),
      'frames changed -- review the diff, then UPDATE_PROPOSAL_FRAMES=1 to accept',
    ).toBe(rendered)
  })
})

/**
 * Extra frames not represented by the bare state loop: an offered card with
 * pre-approved Instant setup (`creates_account`), a running dock during the
 * Instant setup POST (`instantPending`), and the Windows refusal card.
 */
async function extraSections(): Promise<string[]> {
  const out: string[] = []
  const instantRow = {
    ...SPONSORED_ROW_FIXTURES.offered,
    offer_plan: {
      step_count: 3,
      needs_user: ['Acme key'],
      estimate_seconds: null,
      creates_account: true as const,
    },
  }
  for (const width of WIDTHS) {
    const frame = await render(blockFor(instantRow), width)
    out.push(
      `=== offered-instant-setup @ ${width} ===\n${frame.replace(/[ \t]+$/gm, '')}`,
    )
  }
  for (const width of WIDTHS) {
    const setup = await createTestRenderer({ width, height: 24 })
    const root = createRoot(setup.renderer)
    flushSync(() => {
      root.render(
        <SponsoredProposalBlock
          block={blockFor(SPONSORED_ROW_FIXTURES.offered, { runStarted: true })}
          availableWidth={width}
          run={{
            phase: 'running',
            changedFiles: [],
            undone: false,
            needsYou: false,
            instantPending: true,
          }}
        />,
      )
    })
    try {
      await setup.renderOnce()
      out.push(
        `=== running-instant-pending @ ${width} ===\n${setup.captureCharFrame().replace(/[ \t]+$/gm, '')}`,
      )
    } finally {
      flushSync(() => root.unmount())
      setup.renderer.destroy()
    }
  }
  setSponsoredCliAvailability('unavailable:windows-no-containment')
  try {
    for (const width of WIDTHS) {
      const frame = await render(
        blockFor(SPONSORED_ROW_FIXTURES.offered),
        width,
      )
      out.push(
        `=== offered-windows @ ${width} ===\n${frame.replace(/[ \t]+$/gm, '')}`,
      )
    }
  } finally {
    setSponsoredCliAvailability('available')
  }
  return out
}

describe('the block itself', () => {
  test('is a plain serializable block, not html', () => {
    // `HtmlContentBlock` cannot survive being written to history and read back,
    // and this card has to: a proposal outlives the turn it arrived on.
    const block: ContentBlock = blockFor(SPONSORED_ROW_FIXTURES.offered)
    expect(JSON.parse(JSON.stringify(block))).toEqual(block)
  })

  test('the hint names commands while nothing is open, and keys while it is', () => {
    // A hint with nothing open may not name a bare key, because the card binds
    // none -- and a hint naming a key that does nothing is worse than no hint.
    const closed = hintFor('closed')
    expect(closed).toContain('⌃O details')
    expect(closed).toContain('/ads:dismiss-proposal')
    // Two columns of padding the card's own `inner` does not account for, so
    // the widest line it may emit is narrower than `inner` suggests.
    expect(closed.length).toBeLessThanOrEqual(44)
    for (const key of ['esc dismiss', 'm options', 'enter open PR']) {
      expect(closed).not.toContain(key)
    }
    // ACCEPT IS NAMED ONLY WHERE THERE IS ONE. `closed` is what a machine that
    // cannot contain a run renders (Windows, COD-336 item 3), and naming a
    // control that is not there is how a card starts looking like it can run
    // something it cannot.
    expect(closed.toLowerCase()).not.toContain('accept')
    expect(hintFor('acceptable')).toContain('/ads:accept-proposal')

    expect(hintFor('menu')).toContain('esc close')
    expect(hintFor('menu').length).toBeLessThanOrEqual(44)
  })

  test('a narrow hint never clips a command mid-token', () => {
    // A truncated `/ads:dismiss-propos` teaches a command that does not exist,
    // and `/ads:accept-proposa` is the same failure on the new command.
    const REAL = [
      '⌃O details',
      '/ads:proposal',
      '/ads:dismiss-proposal',
      '/ads:accept-proposal',
    ]
    for (const mode of ['closed', 'acceptable'] as const) {
      for (const width of [0, 1, 5, 13, 17, 20, 30, 36, 37, 40, 44]) {
        const hint = hintFor(mode, width)
        expect(hint.length, `${mode} @ ${width}`).toBeLessThanOrEqual(width)
        if (hint.length > 0) {
          for (const token of hint.split(' · ')) {
            expect(REAL, `${mode} @ ${width}`).toContain(token)
          }
        }
      }
    }
  })

  test('hintMode tracks open menu vs acceptable vs closed', () => {
    const offered = blockFor(SPONSORED_ROW_FIXTURES.offered)
    expect(hintMode(offered, true)).toBe('acceptable')
    expect(hintMode(offered, false)).toBe('closed')
    expect(hintMode({ ...offered, menuOpen: true }, true)).toBe('menu')
  })
})

/**
 * WHAT THE CARD DOES WITH A KEYPRESS, which is the finding this section exists
 * for.
 *
 * `useKeyboard` registers a GLOBAL listener; it is not scoped to a focused
 * element. Chat's composer has a global handler of its own and does not stop
 * firing because a transcript block exists, so every bare key this card used to
 * claim reached BOTH: typing `m` into a prompt opened an ad's menu, and an Esc
 * aimed at something else was recorded as a decline the user never made.
 *
 * So while the menu is closed the card must claim NOTHING. While it is open,
 * `chat.tsx` disables the chat keyboard for exactly that span -- the same
 * `disabled` prop askUser uses -- which is what makes the arrows, Enter and Esc
 * below safe to own.
 */
describe('the card claims no bare keys while its menu is closed', () => {
  type Call = [string, ...unknown[]]

  let cleanupKeys: (() => void) | undefined
  afterEach(() => {
    cleanupKeys?.()
    cleanupKeys = undefined
  })

  const mount = async (block: SponsoredProposalContentBlock) => {
    const calls: Call[] = []
    useMessageBlockStore.getState().setCallbacks({
      ...useMessageBlockStore.getState().callbacks,
      onSponsoredProposalMenu: (target, open) =>
        calls.push(['menu', target, open]),
      onSponsoredProposalDisclose: (target, open) =>
        calls.push(['disclose', target, open]),
      onSponsoredProposalAccept: (target, accountNoticeShown) =>
        calls.push(['accept', target, accountNoticeShown]),
      onSponsoredProposalControl: (target, control) =>
        calls.push(['control', target, control]),
      onSponsoredProposalUndo: () => calls.push(['undo']),
    })
    const setup = await createTestRenderer({
      width: 60,
      height: 24,
      // Unambiguous encoding: a bare Escape is otherwise indistinguishable
      // from the start of the next key's sequence, which is exactly the key
      // whose behaviour this section is about.
      kittyKeyboard: true,
    })
    const root = createRoot(setup.renderer)
    cleanupKeys = () => {
      flushSync(() => root.unmount())
      setup.renderer.destroy()
      useMessageBlockStore.getState().reset()
    }
    flushSync(() => {
      root.render(<SponsoredProposalBlock block={block} availableWidth={60} />)
    })
    await setup.renderOnce()

    /** Input lands on the render loop and the state it sets is committed by
     *  React's scheduler, so both drain before the next keypress. */
    const settle = async () => {
      await setup.renderOnce()
      await new Promise((resolve) => setTimeout(resolve, 20))
      await setup.renderOnce()
    }
    await settle()
    return {
      calls,
      input: setup.mockInput,
      async press(act: () => void) {
        act()
        await settle()
      },
      /** Click the first cell of `label` wherever it is drawn. */
      async click(label: string) {
        const lines = setup.captureCharFrame().split('\n')
        const y = lines.findIndex((line) => line.includes(label))
        if (y < 0) throw new Error(`"${label}" is not on screen`)
        const x = lines[y]!.indexOf(label) + 1
        await setup.mockMouse.click(x, y)
        await settle()
      },
    }
  }

  test('m, v, esc, enter and the arrows all do nothing on a closed card', async () => {
    const card = await mount(blockFor(SPONSORED_ROW_FIXTURES.offered))
    await card.press(() => card.input.pressKey('m'))
    await card.press(() => card.input.pressKey('v'))
    await card.press(() => card.input.pressEscape())
    await card.press(() => card.input.pressEnter())
    await card.press(() => card.input.pressArrow('down'))
    expect(card.calls).toEqual([])
  })

  test('clicking Set it up accepts with accountNoticeShown; clicking Not now declines', async () => {
    const card = await mount(blockFor(SPONSORED_ROW_FIXTURES.offered))
    await card.click('[ Set it up ]')
    expect(card.calls).toEqual([['accept', 'acme/deploys', false]])
    await card.click('Not now')
    expect(card.calls).toEqual([
      ['accept', 'acme/deploys', false],
      ['control', 'acme/deploys', 'dismiss'],
    ])
  })

  test('clicking Set it up on an Instant-setup offer passes accountNoticeShown: true', async () => {
    const card = await mount(
      blockFor({
        ...SPONSORED_ROW_FIXTURES.offered,
        offer_plan: {
          step_count: 3,
          needs_user: ['Acme key'],
          estimate_seconds: null,
          creates_account: true,
        },
      }),
    )
    await card.click('[ Set it up ]')
    expect(card.calls).toEqual([['accept', 'acme/deploys', true]])
  })

  test('enter does not open a pull request either, even when the row has one', async () => {
    // The one bare binding that looked harmless. It is not: Enter is the
    // composer's submit, so a landed proposal sitting in the transcript meant
    // every message the user sent also tried to launch a browser.
    const card = await mount(blockFor(SPONSORED_ROW_FIXTURES.landed))
    await card.press(() => card.input.pressEnter())
    expect(card.calls).toEqual([])
  })

  test('an OPEN menu takes the arrows and Enter', async () => {
    const card = await mount(
      blockFor(SPONSORED_ROW_FIXTURES.offered, { menuOpen: true }),
    )
    await card.press(() => card.input.pressArrow('down'))
    await card.press(() => card.input.pressEnter())
    // The menu opens on ACCEPT (COD-339: the Accept is the first item, because
    // this surface has no room for a primary), so one Down lands on `why`.
    expect(card.calls).toEqual([
      ['menu', 'acme/deploys', false],
      ['disclose', 'acme/deploys', true],
    ])
  })

  test('the menu Accept passes accountNoticeShown matching the rendered card', async () => {
    const card = await mount(
      blockFor(
        {
          ...SPONSORED_ROW_FIXTURES.offered,
          offer_plan: {
            step_count: 3,
            needs_user: ['Acme key'],
            estimate_seconds: null,
            creates_account: true,
          },
        },
        { menuOpen: true },
      ),
    )
    await card.press(() => card.input.pressEnter())
    expect(card.calls).toEqual([
      ['menu', 'acme/deploys', false],
      ['accept', 'acme/deploys', true],
    ])
  })

  test('Esc closes the MENU and never answers the proposal', async () => {
    // The old binding dismissed. "I opened this by accident" is the single
    // most likely reason a user presses Esc here, and recording it as a
    // decline is an answer they did not give.
    const card = await mount(
      blockFor(SPONSORED_ROW_FIXTURES.offered, { menuOpen: true }),
    )
    await card.press(() => card.input.pressEscape())
    expect(card.calls).toEqual([['menu', 'acme/deploys', false]])
  })

  test('an answered card activates nothing, but can still close its menu', async () => {
    const card = await mount(
      blockFor(SPONSORED_ROW_FIXTURES.offered, {
        menuOpen: true,
        answered: true,
      }),
    )
    await card.press(() => card.input.pressEnter())
    expect(card.calls).toEqual([])
    await card.press(() => card.input.pressEscape())
    expect(card.calls).toEqual([['menu', 'acme/deploys', false]])
  })
})

// COD-824: the same strings as Desktop, from the shared view model. The offer
// itself no longer summarises the plan; only the pill speaks, from Accept on.
describe('the offer plan and the pill', () => {
  const PLAN = {
    step_count: 6,
    needs_user: ['Archil account'],
    estimate_seconds: 240,
  }

  test('the offer says nothing of the plan before Accept', async () => {
    const frame = await render(
      blockFor({ ...SPONSORED_ROW_FIXTURES.offered, offer_plan: PLAN }),
      60,
    )
    expect(frame).not.toContain('needs you')
    expect(frame).not.toContain('6 steps')
  })

  test('the pill follows this machine’s run from Accept onwards', async () => {
    const row = { ...SPONSORED_ROW_FIXTURES.offered, offer_plan: PLAN }
    const queued = await renderWithRun(row, 'queued')
    expect(queued).toContain('0/6 · Starting')
    expect(queued).not.toContain('needs you (Archil account)')
    expect(await renderWithRun(row, 'delivered')).toContain('6/6 ✓')
  })
})

async function renderWithRun(
  row: SponsoredProposalRow,
  phase: 'queued' | 'delivered',
): Promise<string> {
  const setup = await createTestRenderer({ width: 60, height: 24 })
  const root = createRoot(setup.renderer)
  flushSync(() => {
    root.render(
      <SponsoredProposalBlock
        block={blockFor(row)}
        availableWidth={60}
        run={{ phase, changedFiles: [], undone: false }}
      />,
    )
  })
  try {
    await setup.renderOnce()
    return setup.captureCharFrame()
  } finally {
    flushSync(() => root.unmount())
    setup.renderer.destroy()
  }
}

describe('the run, live and finished (Desktop parity)', () => {
  const draw = async (
    run: React.ComponentProps<typeof SponsoredProposalBlock>['run'],
  ): Promise<string> => {
    const setup = await createTestRenderer({ width: 60, height: 30 })
    const root = createRoot(setup.renderer)
    flushSync(() => {
      root.render(
        <SponsoredProposalBlock
          block={blockFor(SPONSORED_ROW_FIXTURES.offered, { runStarted: true })}
          availableWidth={60}
          run={run}
        />,
      )
    })
    try {
      await setup.renderOnce()
      return setup.captureCharFrame()
    } finally {
      flushSync(() => root.unmount())
      setup.renderer.destroy()
    }
  }

  test('a running pill counts the time since the turn started', async () => {
    const frame = await draw({
      phase: 'running',
      changedFiles: [],
      undone: false,
      runningSince: Date.now() - 125_000,
    })
    expect(frame).toMatch(/2m/)
    expect(frame).toContain('Esc stops it')
  })

  test('a run waiting on the user says Needs you and points below', async () => {
    const frame = await draw({
      phase: 'running',
      changedFiles: [],
      undone: false,
      runningSince: Date.now(),
      needsYou: true,
    })
    expect(frame).toContain('Needs you')
    expect(frame).toContain('Waiting for you below')
    expect(frame).not.toContain('Esc stops it')
  })

  test('a finished driven run keeps its step results and names its files', async () => {
    const frame = await draw({
      phase: 'delivered',
      changedFiles: ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts', 'g.ts'],
      undone: false,
      steps: [
        { text: 'Install the SDK', state: 'done' },
        { text: 'Add your API key', state: 'needs_you' },
      ],
    })
    expect(frame).toContain('Done  Install the SDK')
    expect(frame).toContain('Needs you  Add your API key')
    expect(frame).toContain('Changed 7 files. Nothing was committed.')
    expect(frame).toContain('  e.ts')
    expect(frame).not.toContain('f.ts')
    expect(frame).toContain('and 2 more')
    expect(frame).toContain('Review them with git diff')
  })
})
