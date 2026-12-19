import { describe, expect, test } from 'bun:test'

import {
  agenticPlacementChoiceOf,
  agenticPlacementKeysFor,
  agenticPlacementKeysOf,
  withAgenticPlacementKeys,
} from './agentic-placements'

describe('agentic placement choices', () => {
  test('reads either name of each book', () => {
    expect(agenticPlacementKeysOf(['Desktop-Inline-Chat'])).toEqual(['app'])
    expect(agenticPlacementKeysOf(['CLI-Chat-Inline'])).toEqual(['cli'])
    expect(agenticPlacementKeysOf(['Desktop-Inline-Chat:web'])).toEqual(['app'])
    expect(
      agenticPlacementKeysOf(['Inline-After-Agent-CLI', 'Inline-After-Agent-Desktop']),
    ).toEqual(['app', 'cli'])
    expect(agenticPlacementKeysOf(['Above-Input-CLI'])).toEqual([])
  })

  test('adds the CLI book and keeps stored ids verbatim', () => {
    expect(
      withAgenticPlacementKeys(['Desktop-Inline-Chat', 'Above-Input-CLI'], ['app', 'cli']),
    ).toEqual(['Desktop-Inline-Chat', 'Above-Input-CLI', 'Inline-After-Agent-CLI'])
  })

  test('turning a choice off drops both of its names', () => {
    expect(
      withAgenticPlacementKeys(
        ['Desktop-Inline-Chat', 'Inline-After-Agent-Web', 'CLI-Chat-Inline'],
        ['cli'],
      ),
    ).toEqual(['CLI-Chat-Inline'])
  })

  test('one choice covers both, either, never neither', () => {
    expect(agenticPlacementChoiceOf(['app', 'cli'])).toBe('all')
    expect(agenticPlacementChoiceOf(['cli'])).toBe('cli')
    expect(agenticPlacementChoiceOf([])).toBe('all')
    expect(agenticPlacementKeysFor('all')).toEqual(['app', 'cli'])
    expect(agenticPlacementKeysFor('app')).toEqual(['app'])
  })
})
