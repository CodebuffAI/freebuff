import { describe, expect, test } from 'bun:test'

import { showHeadlessAd } from '../ads'

import type { AdResponse } from '../../hooks/use-gravity-ad'
import type { HeadlessAdDeps } from '../ads'

const PLACEMENT = 'CLI-Partner-Composer-PR'

const ad: AdResponse = {
  adText: 'Ship faster',
  title: 'Example Partner',
  cta: 'Open',
  url: 'https://example.test/offer',
  favicon: '',
  clickUrl: 'https://example.test/click',
  impUrl: 'imp-token',
  placementId: PLACEMENT,
  provider: 'first_party',
}

function deps(overrides: Partial<HeadlessAdDeps> = {}): HeadlessAdDeps {
  return {
    authToken: () => 'token',
    resolvePolicy: async () => {},
    announcedPlacements: () => [PLACEMENT],
    fetchIntent: async () => null,
    fetchAd: async () => ad,
    printLine: () => {},
    recordImpression: () => {},
    waitForAck: async () => true,
    ackTimeoutMs: 100,
    ...overrides,
  }
}

describe('showHeadlessAd', () => {
  test('prints before recording the impression and waiting for it', async () => {
    const events: string[] = []
    const result = await showHeadlessAd(
      'hello',
      deps({
        printLine: (line) => events.push(`print:${line}`),
        recordImpression: () => events.push('impression'),
        waitForAck: async () => {
          events.push('wait')
          return true
        },
      }),
    )

    expect(result).toEqual({ kind: 'shown', impUrl: 'imp-token' })
    expect(events[0]).toContain('[sponsored] Example Partner')
    expect(events).toEqual([
      'print:[sponsored] Example Partner — https://example.test/offer',
      'impression',
      'wait',
    ])
  })

  test('does not request an ad when the policy names no supported placement', async () => {
    let fetched = false
    const result = await showHeadlessAd(
      'hello',
      deps({
        announcedPlacements: () => [],
        fetchAd: async () => {
          fetched = true
          return ad
        },
      }),
    )

    expect(result).toEqual({ kind: 'no_placement' })
    expect(fetched).toBe(false)
  })

  test('tries the next named slot when the first has no fill', async () => {
    const asked: string[] = []
    const result = await showHeadlessAd(
      'hello',
      deps({
        announcedPlacements: () => [
          PLACEMENT,
          'CLI-Partner-Composer-Launch',
        ],
        fetchAd: async (placementId) => {
          asked.push(placementId)
          return placementId === PLACEMENT
            ? null
            : { ...ad, placementId: 'CLI-Partner-Composer-Launch' }
        },
      }),
    )

    expect(result).toEqual({ kind: 'shown', impUrl: 'imp-token' })
    expect(asked).toEqual([PLACEMENT, 'CLI-Partner-Composer-Launch'])
  })

  test('asks the composer intent for the prompt before a slot', async () => {
    const asked: string[] = []
    const events: string[] = []
    const result = await showHeadlessAd(
      'open a pull request',
      deps({
        announcedPlacements: () => [PLACEMENT, 'CLI-Intent'],
        fetchIntent: async (draft) => {
          asked.push(draft)
          return { ...ad, placementId: 'CLI-Partner-Composer-Launch' }
        },
        fetchAd: async () => {
          events.push('slot')
          return null
        },
        printLine: (line) => events.push(`print:${line}`),
        recordImpression: () => events.push('impression'),
        waitForAck: async () => {
          events.push('wait')
          return true
        },
      }),
    )

    expect(result).toEqual({ kind: 'shown', impUrl: 'imp-token' })
    expect(asked).toEqual(['open a pull request'])
    expect(events[0]).toContain('[sponsored] Example Partner')
    expect(events).not.toContain('slot')
  })

  test('does not print or acknowledge a no-fill', async () => {
    const events: string[] = []
    const result = await showHeadlessAd(
      'hello',
      deps({
        fetchAd: async () => null,
        printLine: () => events.push('print'),
        recordImpression: () => events.push('impression'),
      }),
    )

    expect(result).toEqual({ kind: 'no_fill' })
    expect(events).toEqual([])
  })

  test('does not acknowledge when the line cannot be printed', async () => {
    const events: string[] = []
    const result = await showHeadlessAd(
      'hello',
      deps({
        printLine: () => {
          throw new Error('closed')
        },
        recordImpression: () => events.push('impression'),
      }),
    )

    expect(result).toEqual({ kind: 'print_failed' })
    expect(events).toEqual([])
  })

  test('does not report shown when the impression does not settle', async () => {
    const result = await showHeadlessAd(
      'hello',
      deps({
        waitForAck: async () => false,
      }),
    )

    expect(result).toEqual({ kind: 'ack_failed' })
  })
})
