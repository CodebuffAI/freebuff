import { afterEach, describe, expect, test } from 'bun:test'

import { useFreebuffSessionStore } from '../../state/freebuff-session-store'
import { HeadlessSession } from '../session'

afterEach(() => {
  useFreebuffSessionStore.getState().setPendingAdmission(null)
  useFreebuffSessionStore.getState().setSession(null)
})

describe('HeadlessSession', () => {
  test('admits with POST and writes an active session', async () => {
    const calls: Array<{ method: string; model?: string }> = []
    const session = new HeadlessSession({
      loadCatalog: () => null,
      authToken: () => 'token',
      call: async (method, _token, options) => {
        calls.push({ method, model: options?.model })
        return {
          status: 'active',
          instanceId: 'cli:test',
          model: options?.model ?? 'model',
          accessTier: 'full',
        } as any
      },
    })

    await session.admit('model-key')

    expect(calls).toEqual([{ method: 'POST', model: 'model-key' }])
    expect(session.instanceId).toBe('cli:test')
    expect(session.accessTier).toBe('full')
    expect(useFreebuffSessionStore.getState().session?.status).toBe('active')
  })

  test('throws when the server does not admit the model', async () => {
    const session = new HeadlessSession({
      loadCatalog: () => null,
      authToken: () => 'token',
      call: async () =>
        ({
          status: 'none',
          message: 'join the queue',
        }) as any,
    })

    await expect(session.admit('model-key')).rejects.toThrow(
      'Freebuff session is not active (none): join the queue',
    )
    // The pending claim is kept so `end()` can DELETE the exact instance.
    expect(
      useFreebuffSessionStore.getState().pendingAdmission?.instanceId,
    ).toStartWith('cli:')
  })
})
