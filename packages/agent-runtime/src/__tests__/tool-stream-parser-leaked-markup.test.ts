import { TEST_AGENT_RUNTIME_IMPL } from '@codebuff/common/testing/impl/agent-runtime'
import { promptSuccess } from '@codebuff/common/util/error'
import { describe, expect, it } from 'bun:test'

import { processStreamWithTools } from '../tool-stream-parser'

import type { StreamChunk } from '@codebuff/common/types/contracts/llm'

describe('processStreamWithTools foreign tool-call markup', () => {
  it('removes leaked markup from streamed chunks and consolidated events', async () => {
    const text = [
      'Before.\n',
      '<tool_calls>\n',
      '<invoke name="example_tool">\n',
      '<parameter name="value">123</parameter>\n',
      '</invoke>\n',
      '</tool_calls>',
      '\nAfter.',
    ]
    const pieces = text.join('').match(/.{1,2}/gs) ?? []

    async function* stream(): AsyncGenerator<StreamChunk, any> {
      for (const piece of pieces) {
        yield { type: 'text', text: piece }
      }
      return promptSuccess('message-id')
    }

    const streamed: string[] = []
    const events: string[] = []
    const noop = { onTagStart: () => {}, onTagEnd: () => {} }

    for await (const chunk of processStreamWithTools({
      ...TEST_AGENT_RUNTIME_IMPL,
      stream: stream(),
      processors: {},
      defaultProcessor: () => noop,
      onResponseChunk: (chunk) => {
        if (chunk.type === 'text') events.push(chunk.text)
      },
      executeXmlToolCall: async () => {},
    })) {
      if (chunk.type === 'text') streamed.push(chunk.text)
    }

    expect(streamed.join('')).toBe('Before.\n\nAfter.')
    expect(events).toEqual(['Before.\n\nAfter.'])
  })

  it('removes stray closing control tags from a streamed answer', async () => {
    async function* stream(): AsyncGenerator<StreamChunk, any> {
      yield { type: 'text', text: 'Answer text.' }
      yield { type: 'text', text: '</parameter>' }
      yield { type: 'text', text: '</invoke>' }
      yield { type: 'text', text: '</tool_calls>' }
      return promptSuccess('message-id')
    }

    const streamed: string[] = []
    const noop = { onTagStart: () => {}, onTagEnd: () => {} }

    for await (const chunk of processStreamWithTools({
      ...TEST_AGENT_RUNTIME_IMPL,
      stream: stream(),
      processors: {},
      defaultProcessor: () => noop,
      onResponseChunk: () => {},
      executeXmlToolCall: async () => {},
    })) {
      if (chunk.type === 'text') streamed.push(chunk.text)
    }

    expect(streamed.join('')).toBe('Answer text.')
  })
})
