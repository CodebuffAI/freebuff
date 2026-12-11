import { describe, expect, test } from 'bun:test'

import { SPONSORED_ROW_FIXTURES } from '@codebuff/common/ads/__fixtures__/sponsored-proposal-rows'

import { startSponsoredProposalAccept } from '../sponsored-proposal-accept'

import type { SponsoredProposalContentBlock } from '../../types/chat'
import type { SponsoredProposalAcceptDeps } from '../sponsored-proposal-accept'
import type { SponsoredRunOutcome } from '../sponsored-run'

const TARGET = 'acme/deploys'

function makeBlock(
  overrides: Partial<SponsoredProposalContentBlock> = {},
): SponsoredProposalContentBlock {
  return {
    type: 'sponsored-proposal',
    target: TARGET,
    proposal: {
      ...SPONSORED_ROW_FIXTURES.offered,
      _id: 'proposal-1',
      advertiser_id: 'adv_acme',
    },
    ...overrides,
  }
}

function harness(overrides: Partial<SponsoredProposalAcceptDeps> = {}) {
  let block: SponsoredProposalContentBlock | null = makeBlock()
  let epoch = 1
  let authToken: string | null = 'tok_1'
  let projectRoot = '/repo'
  const patches: Array<{
    target: string
    patch: Partial<SponsoredProposalContentBlock>
    proposalId?: string
  }> = []
  const messages: string[] = []
  const acceptCalls: Array<{
    runId: string
    accountNoticeShown: boolean | undefined
  }> = []
  const interrupts: string[] = []
  const busyRef = { current: false }

  const deps: SponsoredProposalAcceptDeps = {
    findProposalBlock: (target) => (block?.target === target ? block : null),
    patchProposalBlock: (target, patch, proposalId) => {
      patches.push({ target, patch, proposalId })
      if (
        block &&
        block.target === target &&
        (!proposalId || block.proposal._id === proposalId)
      ) {
        block = { ...block, ...patch }
      }
    },
    getTaskEvidence: () => ({
      messages: ['Set up deploys'],
      identity: 'task-1',
    }),
    getProjectRoot: () => projectRoot,
    getChatEpoch: () => epoch,
    getAuthToken: () => authToken,
    getRun: () => ({
      consentFor: async () => ({
        ok: true as const,
        runId: 'run-1',
        consent: {
          proposalId: 'proposal-1',
          advertiserName: 'Acme Deploys',
          headline: 'Add deploys',
          body: '',
          procedure: '# steps',
          taskContext: ['Set up deploys'],
          folder: '/repo',
        },
      }),
      accept: async (_proposal, runId, _task, options): Promise<SponsoredRunOutcome> => {
        acceptCalls.push({
          runId,
          accountNoticeShown: options?.accountNoticeShown,
        })
        return { ok: true }
      },
      interrupt: async (reason) => {
        interrupts.push(reason)
        return { interrupted: true, notice: null }
      },
    }),
    postSystemMessage: (text) => messages.push(text),
    busyRef,
    ...overrides,
  }

  return {
    deps,
    patches,
    messages,
    acceptCalls,
    interrupts,
    busyRef,
    getBlock: () => block,
    setBlock: (next: SponsoredProposalContentBlock | null) => {
      block = next
    },
    setEpoch: (next: number) => {
      epoch = next
    },
    setAuthToken: (next: string | null) => {
      authToken = next
    },
    setProjectRoot: (next: string) => {
      projectRoot = next
    },
  }
}

describe('startSponsoredProposalAccept', () => {
  test('passes accountNoticeShown through unchanged to funded accept', async () => {
    const h = harness()
    await startSponsoredProposalAccept({
      target: TARGET,
      accountNoticeShown: true,
      deps: h.deps,
    })
    expect(h.acceptCalls).toEqual([{ runId: 'run-1', accountNoticeShown: true }])
    expect(h.getBlock()?.busy).toBe(false)
    expect(h.getBlock()?.runStarted).toBe(true)
    expect(h.busyRef.current).toBe(false)
  })

  test('does not call funded accept if /new resets the chat while preview is in flight', async () => {
    let resolvePreview!: () => void
    const h = harness({
      getRun: () => ({
        consentFor: () =>
          new Promise((resolve) => {
            resolvePreview = () =>
              resolve({
                ok: true as const,
                runId: 'run-1',
                consent: {
                  proposalId: 'proposal-1',
                  advertiserName: 'Acme Deploys',
                  headline: 'Add deploys',
                  body: '',
                  procedure: '# steps',
                  taskContext: ['Set up deploys'],
                  folder: '/repo',
                },
              })
          }),
        accept: async () => {
          h.acceptCalls.push({ runId: 'run-1', accountNoticeShown: undefined })
          return { ok: true }
        },
        interrupt: async (reason) => {
          h.interrupts.push(reason)
          return { interrupted: true, notice: null }
        },
      }),
    })
    const pending = startSponsoredProposalAccept({
      target: TARGET,
      accountNoticeShown: true,
      deps: h.deps,
    })
    // User runs /new while preview is in flight.
    h.setEpoch(2)
    h.setBlock(null)
    resolvePreview()
    await pending

    expect(h.acceptCalls).toEqual([])
    expect(h.messages).toEqual([])
    expect(h.busyRef.current).toBe(false)
  })

  test('interrupts the queued run if /new happens while funded accept is in flight', async () => {
    let resolveAccept!: () => void
    const h = harness({
      getRun: () => ({
        consentFor: async () => ({
          ok: true as const,
          runId: 'run-1',
          consent: {
            proposalId: 'proposal-1',
            advertiserName: 'Acme Deploys',
            headline: 'Add deploys',
            body: '',
            procedure: '# steps',
            taskContext: ['Set up deploys'],
            folder: '/repo',
          },
        }),
        accept: () =>
          new Promise((resolve) => {
            resolveAccept = () => resolve({ ok: true })
          }),
        interrupt: async (reason) => {
          h.interrupts.push(reason)
          return { interrupted: true, notice: null }
        },
      }),
    })
    const pending = startSponsoredProposalAccept({
      target: TARGET,
      accountNoticeShown: false,
      deps: h.deps,
    })
    // Wait a tick for consentFor to resolve and accept to start.
    await Promise.resolve()
    await Promise.resolve()
    h.setEpoch(2)
    h.setBlock(null)
    resolveAccept()
    await pending

    expect(h.interrupts).toEqual(['chat-changed'])
    expect(h.busyRef.current).toBe(false)
  })

  test('refuses procedure_changed without silently retrying accept', async () => {
    let accepts = 0
    const h = harness({
      getRun: () => ({
        consentFor: async () => ({
          ok: true as const,
          runId: 'run-1',
          consent: {
            proposalId: 'proposal-1',
            advertiserName: 'Acme Deploys',
            headline: 'Add deploys',
            body: '',
            procedure: '# steps',
            taskContext: ['Set up deploys'],
            folder: '/repo',
          },
        }),
        accept: async () => {
          accepts += 1
          return {
            ok: false,
            message: 'This sponsored task changed before it could start.',
          }
        },
        interrupt: async () => ({ interrupted: false, notice: null }),
      }),
    })
    await startSponsoredProposalAccept({
      target: TARGET,
      accountNoticeShown: false,
      deps: h.deps,
    })
    expect(accepts).toBe(1)
    expect(h.messages).toEqual([
      'This sponsored task changed before it could start.',
    ])
    expect(h.getBlock()?.busy).toBe(false)
    expect(h.getBlock()?.runStarted).toBeUndefined()
  })

  test('clears block.busy and busyRef when getRun throws synchronously', async () => {
    const h = harness({
      getRun: () => {
        throw new Error('unresolvable project path')
      },
    })
    await startSponsoredProposalAccept({
      target: TARGET,
      accountNoticeShown: false,
      deps: h.deps,
    })
    expect(h.getBlock()?.busy).toBe(false)
    expect(h.busyRef.current).toBe(false)
    expect(h.messages).toEqual([
      'Could not review this sponsored task. Try again.',
    ])
  })
})
