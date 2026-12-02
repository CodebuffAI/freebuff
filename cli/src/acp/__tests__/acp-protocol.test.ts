import { describe, expect, test } from 'bun:test'
import * as acp from '@agentclientprotocol/sdk'

import { FreebuffAcpAgent } from '../acp-agent'

import type { PrintModeEvent } from '@codebuff/common/types/print-mode'

/**
 * Drives the ACP server the way a real client (Zed, and any other ACP
 * implementation) does, over the protocol itself rather than by calling the
 * agent's methods: initialize -> session/new -> session/prompt, and checks
 * that the agent's `session/update` notifications carry the turn's content.
 */
function buildAgentApp(backend: FreebuffAcpAgent) {
  return acp
    .agent({ name: 'freebuff-test' })
    .onRequest(acp.methods.agent.initialize, () => ({
      protocolVersion: acp.PROTOCOL_VERSION,
      agentCapabilities: { loadSession: false },
    }))
    .onRequest(acp.methods.agent.session.new, ({ params }) => ({
      sessionId: backend.newSession(params.cwd),
    }))
    .onRequest(acp.methods.agent.session.prompt, async ({ params, client }) => {
      const stop = await backend.prompt(params.sessionId, params.prompt, client)
      return { stopReason: stop }
    })
    .onNotification(acp.methods.agent.session.cancel, ({ params }) => {
      backend.cancel(params.sessionId)
    })
}

describe('ACP protocol round trip', () => {
  test('a prompt turn streams agent text to the client as session updates', async () => {
    // A stub turn: the SDK run path itself is covered by the CLI's own
    // integration tests; here we verify the protocol surface.
    const backend = new FreebuffAcpAgent({
      runTurn: async (request) => {
        await request.onEvent({ type: 'text', text: 'hello ' })
        await request.onEvent({ type: 'text', text: 'world' })
        return { previousRun: null }
      },
    })
    const agentApp = buildAgentApp(backend)

    const updates: Array<Record<string, unknown>> = []

    const clientApp = acp
      .client({ name: 'test-client' })
      .onNotification(acp.methods.client.session.update, ({ params }) => {
        updates.push(params.update as Record<string, unknown>)
      })

    await clientApp.connectWith(agentApp, async (agent) => {
      const init = await agent.request(acp.methods.agent.initialize, {
        protocolVersion: acp.PROTOCOL_VERSION,
      })
      expect(init.protocolVersion).toBe(acp.PROTOCOL_VERSION)

      const session = await agent.request(acp.methods.agent.session.new, {
        cwd: '/tmp/project',
        mcpServers: [],
      })
      expect(session.sessionId).toBeTruthy()

      const response = await agent.request(acp.methods.agent.session.prompt, {
        sessionId: session.sessionId,
        prompt: [{ type: 'text', text: 'say hi' }],
      })
      expect(response.stopReason).toBe('end_turn')
    })

    const kinds = updates.map((u) => u.sessionUpdate)
    expect(kinds).toEqual(['agent_message_chunk', 'agent_message_chunk'])
    expect((updates[0]!.content as { text: string }).text).toBe('hello ')
    expect((updates[1]!.content as { text: string }).text).toBe('world')
  })

  test('a side-effecting tool asks the host for permission over the protocol', async () => {
    const decisions: string[] = []
    const backend = new FreebuffAcpAgent({
      runTurn: async (request) => {
        decisions.push(
          await request.requestPermission!({
            toolName: 'write_file',
            input: { path: '/tmp/project/x.ts', content: 'x' },
            toolCallId: 'call_perm',
          }),
        )
        return { previousRun: null }
      },
    })
    const permissionRequests: Array<Record<string, unknown>> = []

    const clientApp = acp
      .client({ name: 'test-client' })
      .onRequest(acp.methods.client.session.requestPermission, ({ params }) => {
        permissionRequests.push(params as unknown as Record<string, unknown>)
        return { outcome: { outcome: 'selected', optionId: 'allow_once' } }
      })

    await clientApp.connectWith(buildAgentApp(backend), async (agent) => {
      await agent.request(acp.methods.agent.initialize, {
        protocolVersion: acp.PROTOCOL_VERSION,
      })
      const session = await agent.request(acp.methods.agent.session.new, {
        cwd: '/tmp/project',
        mcpServers: [],
      })
      const response = await agent.request(acp.methods.agent.session.prompt, {
        sessionId: session.sessionId,
        prompt: [{ type: 'text', text: 'write it' }],
      })
      expect(response.stopReason).toBe('end_turn')
    })

    expect(decisions).toEqual(['allow'])
    expect(permissionRequests).toHaveLength(1)
    const request = permissionRequests[0]!
    expect(request.sessionId).toBeTruthy()
    expect(
      (request.toolCall as { toolCallId: string }).toolCallId,
    ).toBe('call_perm')
    expect(
      (request.options as Array<{ kind: string }>).map((option) => option.kind),
    ).toEqual(['allow_once', 'allow_always', 'reject_once'])
  })

  test('a rejected tool is denied over the protocol and paints failed', async () => {
    const decisions: string[] = []
    const backend = new FreebuffAcpAgent({
      runTurn: async (request) => {
        await request.onEvent({
          type: 'tool_call',
          toolCallId: 'call_deny',
          toolName: 'write_file',
          input: { path: '/tmp/project/x.ts' },
        })
        decisions.push(
          await request.requestPermission!({
            toolName: 'write_file',
            input: { path: '/tmp/project/x.ts' },
            toolCallId: 'call_deny',
          }),
        )
        // The SDK turns a denial into this tool result; ACP must show it red.
        await request.onEvent({
          type: 'tool_result',
          toolCallId: 'call_deny',
          toolName: 'write_file',
          output: [
            {
              type: 'json',
              value: {
                errorMessage:
                  'The user denied permission to run write_file. Do not retry this tool; ask the user how to proceed.',
              },
            },
          ],
        })
        return { previousRun: null }
      },
    })
    const updates: Array<Record<string, unknown>> = []

    const clientApp = acp
      .client({ name: 'test-client' })
      .onNotification(acp.methods.client.session.update, ({ params }) => {
        updates.push(params.update as Record<string, unknown>)
      })
      .onRequest(acp.methods.client.session.requestPermission, () => ({
        outcome: { outcome: 'selected', optionId: 'reject_once' },
      }))

    await clientApp.connectWith(buildAgentApp(backend), async (agent) => {
      await agent.request(acp.methods.agent.initialize, {
        protocolVersion: acp.PROTOCOL_VERSION,
      })
      const session = await agent.request(acp.methods.agent.session.new, {
        cwd: '/tmp/project',
        mcpServers: [],
      })
      const response = await agent.request(acp.methods.agent.session.prompt, {
        sessionId: session.sessionId,
        prompt: [{ type: 'text', text: 'write it' }],
      })
      expect(response.stopReason).toBe('end_turn')
    })

    expect(decisions).toEqual(['deny'])
    const toolUpdates = updates.filter(
      (update) => update.sessionUpdate === 'tool_call_update',
    )
    expect(toolUpdates).toHaveLength(1)
    expect(toolUpdates[0]).toMatchObject({
      toolCallId: 'call_deny',
      status: 'failed',
    })
  })

  test('session/cancel aborts a waiting turn over the protocol', async () => {
    let markStarted!: () => void
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    const backend = new FreebuffAcpAgent({
      runTurn: async (request) => {
        markStarted()
        // A real run rejects when its signal aborts; mirror that, so the
        // prompt settles as cancelled instead of staying pending.
        return await new Promise<{ previousRun: null }>((_resolve, reject) => {
          const cancel = () => reject(new Error('Cancelled'))
          if (request.signal.aborted) cancel()
          else request.signal.addEventListener('abort', cancel, { once: true })
        })
      },
    })

    const clientApp = acp.client({ name: 'test-client' })

    await clientApp.connectWith(buildAgentApp(backend), async (agent) => {
      await agent.request(acp.methods.agent.initialize, {
        protocolVersion: acp.PROTOCOL_VERSION,
      })
      const session = await agent.request(acp.methods.agent.session.new, {
        cwd: '/tmp/project',
        mcpServers: [],
      })
      const pending = agent.request(acp.methods.agent.session.prompt, {
        sessionId: session.sessionId,
        prompt: [{ type: 'text', text: 'wait forever' }],
      })
      await started
      await agent.notify(acp.methods.agent.session.cancel, {
        sessionId: session.sessionId,
      })
      const response = await pending
      expect(response.stopReason).toBe('cancelled')
    })
  })

  test('the event mapping is what the server sends for a text event', () => {
    const backend = new FreebuffAcpAgent()
    const sessionId = backend.newSession('/tmp/project')
    const event: PrintModeEvent = { type: 'text', text: 'hi' }
    const mapped = backend.eventToUpdate(sessionId, event)
    expect(mapped).toEqual({
      update: {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'hi' },
      },
    })
  })
})
