import { describe, expect, it } from 'bun:test'

import {
  createToolCallMarkupFilterState,
  filterToolCallMarkup,
} from '../tool-call-markup-filter'

describe('filterToolCallMarkup', () => {
  const leakedBlock = [
    '<tool_calls>',
    '<invoke name="example_tool">',
    '<parameter name="value">123</parameter>',
    '</invoke>',
    '</tool_calls>',
  ].join('\n')

  it('removes a complete foreign tool-call block', () => {
    const state = createToolCallMarkupFilterState()
    const output = filterToolCallMarkup(
      `Answer text.\n${leakedBlock}`,
      state,
      true,
    )

    expect(output).toBe('Answer text.\n')
  })

  it('preserves text before and after a block', () => {
    const state = createToolCallMarkupFilterState()
    const output = filterToolCallMarkup(
      `Before\n${leakedBlock}\nAfter`,
      state,
      true,
    )

    expect(output).toBe('Before\n\nAfter')
  })

  it('removes stray closing control tags from the end of a reply', () => {
    const state = createToolCallMarkupFilterState()
    const output = filterToolCallMarkup(
      'Answer text.</parameter></invoke></tool_calls>',
      state,
      true,
    )

    expect(output).toBe('Answer text.')
  })

  it('removes a block split at every possible chunk boundary', () => {
    const input = `Before\n${leakedBlock}\nAfter`
    for (let size = 1; size <= 12; size++) {
      const state = createToolCallMarkupFilterState()
      let output = ''
      for (let i = 0; i < input.length; i += size) {
        output += filterToolCallMarkup(input.slice(i, i + size), state)
      }
      output += filterToolCallMarkup('', state, true)
      expect(output).toBe('Before\n\nAfter')
    }
  })

  it('handles a foreign block split into 1-character chunks', () => {
    const input = `Before${leakedBlock}After`
    const state = createToolCallMarkupFilterState()
    let output = ''
    for (const char of input) {
      output += filterToolCallMarkup(char, state)
    }
    output += filterToolCallMarkup('', state, true)

    expect(output).toBe('BeforeAfter')
  })

  it('drops an unterminated foreign block at end of stream', () => {
    const state = createToolCallMarkupFilterState()
    const output = filterToolCallMarkup(
      'Answer.<tool_calls><invoke name="example_tool">partial',
      state,
      true,
    )

    expect(output).toBe('Answer.')
  })

  it('handles variants with spaces and antml prefixes', () => {
    const state = createToolCallMarkupFilterState()
    const output = filterToolCallMarkup(
      'A<tool calls><invoke name="x"></invoke></tool calls>B<antml:function_calls><invoke name="y"></invoke></antml:function_calls>C',
      state,
      true,
    )

    expect(output).toBe('ABC')
  })

  it('keeps a control tag the user asked to see', () => {
    const state = createToolCallMarkupFilterState()
    const input =
      'To close a call write `</invoke>` on its own line, and nothing else.'
    const output = filterToolCallMarkup(input, state, true)

    expect(output).toBe(input)
  })

  it('keeps an example of stray control tags followed by more text', () => {
    const state = createToolCallMarkupFilterState()
    const input = [
      'The format is:',
      '',
      '</parameter>',
      '</invoke>',
      '',
      'Use it once per call.',
    ].join('\n')
    const output = filterToolCallMarkup(input, state, true)

    expect(output).toBe(input)
  })

  it('keeps an example and still drops a leaked run at the end', () => {
    const state = createToolCallMarkupFilterState()
    const output = filterToolCallMarkup(
      'Answer text.</parameter></invoke></tool_calls>',
      state,
      true,
    )
    expect(output).toBe('Answer text.')

    const example = createToolCallMarkupFilterState()
    expect(
      filterToolCallMarkup('Write `</invoke>` then stop.', example, true),
    ).toBe('Write `</invoke>` then stop.')
  })

  it('keeps a requested example split at every chunk boundary', () => {
    const input = 'A `</invoke>` B </parameter> C'
    for (let size = 1; size <= 12; size++) {
      const state = createToolCallMarkupFilterState()
      let output = ''
      for (let i = 0; i < input.length; i += size) {
        output += filterToolCallMarkup(input.slice(i, i + size), state)
      }
      output += filterToolCallMarkup('', state, true)
      expect(output).toBe(input)
    }
  })

  it('leaves ordinary comparison text unchanged', () => {
    const state = createToolCallMarkupFilterState()
    const output = filterToolCallMarkup('1 < 2 and 3 > 2', state, true)

    expect(output).toBe('1 < 2 and 3 > 2')
  })
})
