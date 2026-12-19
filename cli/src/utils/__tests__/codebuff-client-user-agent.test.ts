import { afterEach, expect, mock, test } from 'bun:test'

import { getCliAdRequestUserAgent } from '../ad-client-identity'

afterEach(() => {
  mock.restore()
})

test('completions identify as the CLI, not the AI SDK', async () => {
  const actualAuth = await import('../auth')
  mock.module('../auth', () => ({
    ...actualAuth,
    getAuthTokenDetails: () => ({ token: 'test-token' }),
  }))
  const actualProject = await import('../../project-files')
  mock.module('../../project-files', () => ({
    ...actualProject,
    getProjectRoot: () => process.cwd(),
  }))

  const { getCodebuffClient, resetCodebuffClient } = await import(
    '../codebuff-client'
  )
  try {
    const client = await getCodebuffClient()
    expect(client).not.toBeNull()

    const headers = await client!.options.requestHeaders!({
      method: 'POST',
      url: 'https://freebuff.test/api/v1/chat/completions',
      body: '{}',
    })

    // A title-case `User-Agent` would leave both values after the SDK merge,
    // and the backend reads the first token (`ai-sdk`) and refuses the request.
    expect(headers?.['user-agent']).toBe(getCliAdRequestUserAgent())
    expect(headers?.['User-Agent']).toBeUndefined()
  } finally {
    resetCodebuffClient()
  }
})
