import { describe, expect, test } from 'bun:test'

import { getCliAdRequestUserAgent } from '../ad-client-identity'
import { completionsUserAgentHeader } from '../completions-headers'

describe('completions user-agent', () => {
  test('is a single lowercase user-agent key', () => {
    const headers = completionsUserAgentHeader()

    expect(Object.keys(headers)).toEqual(['user-agent'])
    expect(headers['user-agent']).toBe(getCliAdRequestUserAgent())
  })

  test('replaces the SDK token instead of adding a second header', () => {
    // `withCodebuffRequestHeaders` (sdk/src/impl/model-provider.ts) lowercases
    // the provider's headers and spreads the hook's over them. A title-case
    // `User-Agent` would survive as a second value, and the backend reads the
    // first token (`ai-sdk`) and refuses the request.
    const providerDefaults = {
      'user-agent': 'ai-sdk/openai-compatible/5.0.26/codebuff',
    }
    const merged = new Headers({
      ...providerDefaults,
      ...completionsUserAgentHeader(),
    })

    expect(merged.get('user-agent')).toBe(getCliAdRequestUserAgent())
    expect(merged.get('user-agent')).not.toContain('ai-sdk')
  })
})
