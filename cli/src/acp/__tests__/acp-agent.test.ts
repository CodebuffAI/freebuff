import { describe, expect, test } from 'bun:test'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { FreebuffAcpAgent, promptText } from '../acp-agent'

import type { ContentBlock } from '@agentclientprotocol/sdk'
import type { PrintModeEvent } from '@codebuff/common/types/print-mode'

/** The real constructor shape: a logger nested under `logger`, not spread at
 *  the top level. The previous version passed a bare logger and compiled only
 *  because the whole object was cast to `never`, which is exactly the bug it
 *  was supposed to catch. */
function agent(runTurn?: (request: never) => Promise<{ previousRun: null }>) {
  const calls: Array<{ level: string; data: unknown }> = []
  const backend = new FreebuffAcpAgent({
    logger: {
      info: (data: unknown) => calls.push({ level: 'info', data }),
      error: (data: unknown) => calls.push({ level: 'error', data }),
      warn: (data: unknown) => calls.push({ level: 'warn', data }),
      debug: (data: unknown) => calls.push({ level: 'debug', data }),
      fatal: (data: unknown) => calls.push({ level: 'fatal', data }),
      trace: (data: unknown) => calls.push({ level: 'trace', data }),
    } as never,
    ...(runTurn ? { runTurn: runTurn as never } : {}),
  })
  const sessionId = backend.newSession('/tmp/project')
  return { backend, sessionId, calls }
}

describe('ACP event mapping', () => {
  test('text becomes an agent message chunk', () => {
    const { backend, sessionId } = agent()
    const mapped = backend.eventToUpdate(sessionId, {
      type: 'text',
      text: 'hello',
    } as PrintModeEvent)
    expect(mapped).toEqual({
      update: {
        sessionUpdate: 'agent_message_chunk',
        content: { type: 'text', text: 'hello' },
      },
    })
  })

  test('empty text is not reported', () => {
    const { backend, sessionId } = agent()
    expect(
      backend.eventToUpdate(sessionId, { type: 'text', text: '' } as PrintModeEvent),
    ).toBeNull()
  })

  test('reasoning becomes a thought chunk', () => {
    const { backend, sessionId } = agent()
    const mapped = backend.eventToUpdate(sessionId, {
      type: 'reasoning_delta',
      text: 'thinking',
      ancestorRunIds: [],
      runId: 'r1',
      agentId: 'a1',
    } as PrintModeEvent)
    expect(mapped).toEqual({
      update: {
        sessionUpdate: 'agent_thought_chunk',
        content: { type: 'text', text: 'thinking' },
      },
    })
  })

  test('a tool call becomes a pending tool_call with a kind', () => {
    const { backend, sessionId } = agent()
    const mapped = backend.eventToUpdate(sessionId, {
      type: 'tool_call',
      toolCallId: 'call_1',
      toolName: 'read_files',
      input: { paths: ['a.ts'] },
    } as PrintModeEvent)
    expect(mapped).toEqual({
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_1',
        title: 'read_files',
        name: 'read_files',
        kind: 'read',
        status: 'pending',
        rawInput: { paths: ['a.ts'] },
      },
    })
  })

  test('an unknown tool is reported as kind other', () => {
    const { backend, sessionId } = agent()
    const mapped = backend.eventToUpdate(sessionId, {
      type: 'tool_call',
      toolCallId: 'call_2',
      toolName: 'some_new_tool',
      input: {},
    } as PrintModeEvent)
    expect((mapped as { update: { kind: string } }).update.kind).toBe('other')
  })

  test('a tool result completes the tool call with its output', () => {
    const { backend, sessionId } = agent()
    backend.eventToUpdate(sessionId, {
      type: 'tool_call',
      toolCallId: 'call_1',
      toolName: 'read_files',
      input: {},
    } as PrintModeEvent)
    const mapped = backend.eventToUpdate(sessionId, {
      type: 'tool_result',
      toolCallId: 'call_1',
      toolName: 'read_files',
      output: [{ type: 'json', value: 'file contents' }],
    } as PrintModeEvent)
    expect(mapped).toEqual({
      update: {
        sessionUpdate: 'tool_call_update',
        toolCallId: 'call_1',
        status: 'completed',
        content: [
          { type: 'content', content: { type: 'text', text: 'file contents' } },
        ],
      },
    })
  })

  test('a shell command with a non-zero exit is failed', () => {
    const { backend, sessionId } = agent()
    const mapped = backend.eventToUpdate(sessionId, {
      type: 'tool_result',
      toolCallId: 'call_sh',
      toolName: 'run_terminal_command',
      output: [
        {
          type: 'json',
          value: { command: 'pnpm test', exitCode: 2, stdout: '', stderr: 'boom' },
        },
      ],
    } as PrintModeEvent)
    expect((mapped as { update: { status: string } }).update.status).toBe('failed')
  })

  test('exit 1 with empty stderr is POSIX "no match", not a failure', () => {
    const { backend, sessionId } = agent()
    const mapped = backend.eventToUpdate(sessionId, {
      type: 'tool_result',
      toolCallId: 'call_grep',
      toolName: 'run_terminal_command',
      output: [
        {
          type: 'json',
          value: { command: 'grep -q x f', exitCode: 1, stdout: '', stderr: '' },
        },
      ],
    } as PrintModeEvent)
    expect((mapped as { update: { status: string } }).update.status).toBe(
      'completed',
    )
  })

  test('a denied tool result is failed, not completed', () => {
    const { backend, sessionId } = agent()
    const mapped = backend.eventToUpdate(sessionId, {
      type: 'tool_result',
      toolCallId: 'call_denied',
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
    } as PrintModeEvent)
    expect((mapped as { update: { status: string } }).update.status).toBe('failed')
  })

  test('exit 1 with stderr is a failure', () => {
    const { backend, sessionId } = agent()
    const mapped = backend.eventToUpdate(sessionId, {
      type: 'tool_result',
      toolCallId: 'call_tsc',
      toolName: 'run_terminal_command',
      output: [
        {
          type: 'json',
          value: { command: 'tsc', exitCode: 1, stderr: 'error TS2322' },
        },
      ],
    } as PrintModeEvent)
    expect((mapped as { update: { status: string } }).update.status).toBe('failed')
  })

  test('exit 1 with stdout findings is a failure (eslint)', () => {
    const { backend, sessionId } = agent()
    const mapped = backend.eventToUpdate(sessionId, {
      type: 'tool_result',
      toolCallId: 'call_lint',
      toolName: 'run_terminal_command',
      output: [
        {
          type: 'json',
          value: {
            command: 'eslint .',
            exitCode: 1,
            stdout: 'src/a.ts:1:1 no-unused-vars',
            stderr: '',
          },
        },
      ],
    } as PrintModeEvent)
    expect((mapped as { update: { status: string } }).update.status).toBe('failed')
  })

  test('a background process marked error is a failure', () => {
    const { backend, sessionId } = agent()
    const mapped = backend.eventToUpdate(sessionId, {
      type: 'tool_result',
      toolCallId: 'call_bg',
      toolName: 'run_terminal_command',
      output: [
        {
          type: 'json',
          value: { command: 'long-job', backgroundProcessStatus: 'error' },
        },
      ],
    } as PrintModeEvent)
    expect((mapped as { update: { status: string } }).update.status).toBe('failed')
  })

  test('a media tool result is described rather than dropped', () => {
    const { backend, sessionId } = agent()
    const mapped = backend.eventToUpdate(sessionId, {
      type: 'tool_result',
      toolCallId: 'call_3',
      toolName: 'screenshot',
      output: [{ type: 'media', data: 'AAAA', mediaType: 'image/png' }],
    } as PrintModeEvent)
    const content = (mapped as { update: { content: Array<{ content: { text: string } }> } })
      .update.content
    expect(content[0]!.content.text).toContain('image/png')
  })

  test('an error event becomes an error, not an update', () => {
    const { backend, sessionId } = agent()
    const mapped = backend.eventToUpdate(sessionId, {
      type: 'error',
      message: 'boom',
    } as PrintModeEvent)
    expect(mapped).toEqual({ error: 'boom' })
  })

  test('lifecycle events carry nothing a client renders', () => {
    const { backend, sessionId } = agent()
    expect(
      backend.eventToUpdate(sessionId, {
        type: 'start',
        messageHistoryLength: 0,
      } as PrintModeEvent),
    ).toBeNull()
    expect(
      backend.eventToUpdate(sessionId, {
        type: 'finish',
        totalCost: 0,
      } as PrintModeEvent),
    ).toBeNull()
  })
})

describe('ACP sessions', () => {
  test('a new session has a unique id and is known', () => {
    const backend = new FreebuffAcpAgent()
    const first = backend.newSession('/tmp/a')
    const second = backend.newSession('/tmp/b')
    expect(first).not.toBe(second)
    expect(backend.hasSession(first)).toBe(true)
    expect(backend.hasSession('nope')).toBe(false)
  })
})

describe('ACP prompt content', () => {
  test('a resource_link block becomes a resolvable line, not an empty prompt', () => {
    // Build the URI from a real path: a POSIX-style `file:///tmp` URI is not
    // decodable on Windows, which is what these tests used to assume.
    const target = path.resolve('/tmp/project/src/app.ts')
    expect(
      promptText([
        {
          type: 'resource_link',
          name: 'app.ts',
          uri: pathToFileURL(target).href,
        },
      ] as ContentBlock[]),
      // A path, not a file:// URI: Freebuff's read tools take paths.
    ).toBe(`app.ts: ${target}`)
  })

  test('text and links are joined in order', () => {
    const target = path.resolve('/tmp/b.ts')
    expect(
      promptText([
        { type: 'text', text: 'explain' },
        { type: 'resource_link', name: 'b.ts', uri: pathToFileURL(target).href },
      ] as ContentBlock[]),
    ).toBe(`explain\nb.ts: ${target}`)
  })

  test('a non-file link keeps its own scheme', () => {
    expect(
      promptText([
        { type: 'resource_link', name: 'docs', uri: 'https://example.com/x' },
      ] as ContentBlock[]),
    ).toBe('docs: https://example.com/x')
  })

  test('an unknown block type is ignored', () => {
    expect(
      promptText([
        { type: 'image', data: 'AAAA', mimeType: 'image/png' },
        { type: 'text', text: 'hi' },
      ] as ContentBlock[]),
    ).toBe('hi')
  })

  test('a link-only prompt reaches the turn instead of invalid params', async () => {
    const target = path.resolve('/tmp/project/src/app.ts')
    const prompts: string[] = []
    const backend = new FreebuffAcpAgent({
      runTurn: async (request) => {
        prompts.push(request.prompt)
        return { previousRun: null }
      },
    })
    const sessionId = backend.newSession('/tmp/project')
    const stop = await backend.prompt(
      sessionId,
      [
        {
          type: 'resource_link',
          name: 'app.ts',
          uri: pathToFileURL(target).href,
        },
      ] as ContentBlock[],
      { notify: async () => {} } as never,
    )
    expect(stop).toBe('end_turn')
    expect(prompts[0]).toContain(target)
    expect(prompts[0]).not.toContain('file://')
  })
})

describe('ACP permissions', () => {
  function permissionAgent(calls: Array<Record<string, unknown>>) {
    return new FreebuffAcpAgent({
      runTurn: async (request) => {
        const decision = await request.requestPermission!({
          toolName: 'write_file',
          input: { path: '/tmp/x.ts' },
          toolCallId: 'call_w',
        })
        calls.push({ decision })
        return { previousRun: null }
      },
    })
  }

  function cxFor(
    answer: { optionId: string } | 'reject' | Error,
    requests: Array<{ method: string; params: Record<string, unknown> }>,
  ) {
    return {
      notify: async () => {},
      request: async (method: string, params: Record<string, unknown>) => {
        requests.push({ method, params })
        if (answer instanceof Error) throw answer
        if (answer === 'reject') {
          return { outcome: { outcome: 'cancelled' } }
        }
        return {
          outcome: { outcome: 'selected', optionId: answer.optionId },
        }
      },
    }
  }

  test('a write asks the host with allow/reject options and honours allow', async () => {
    const calls: Array<Record<string, unknown>> = []
    const requests: Array<{ method: string; params: Record<string, unknown> }> = []
    const backend = permissionAgent(calls)
    const sessionId = backend.newSession('/tmp/project')
    const stop = await backend.prompt(
      sessionId,
      [{ type: 'text', text: 'write it' }] as ContentBlock[],
      cxFor({ optionId: 'allow_once' }, requests) as never,
    )

    expect(stop).toBe('end_turn')
    expect(calls[0]).toEqual({ decision: 'allow' })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.method).toBe('session/request_permission')
    expect(requests[0]!.params.sessionId).toBe(sessionId)
    const options = requests[0]!.params.options as Array<{ kind: string }>
    expect(options.map((option) => option.kind)).toEqual([
      'allow_once',
      'allow_always',
      'reject_once',
    ])
  })

  test('allow_always stops asking for that tool for the rest of the session', async () => {
    const decisions: string[] = []
    const requests: Array<{ method: string; params: Record<string, unknown> }> = []
    const backend = new FreebuffAcpAgent({
      runTurn: async (request) => {
        for (let index = 0; index < 2; index += 1) {
          decisions.push(
            await request.requestPermission!({
              toolName: 'write_file',
              input: { path: `/tmp/${index}.ts` },
              toolCallId: `call_${index}`,
            }),
          )
        }
        return { previousRun: null }
      },
    })
    const sessionId = backend.newSession('/tmp/project')
    await backend.prompt(
      sessionId,
      [{ type: 'text', text: 'write both' }] as ContentBlock[],
      cxFor({ optionId: 'allow_always' }, requests) as never,
    )

    expect(decisions).toEqual(['allow', 'allow'])
    expect(requests).toHaveLength(1)
  })

  test('a rejection denies the tool', async () => {
    const calls: Array<Record<string, unknown>> = []
    const backend = permissionAgent(calls)
    const sessionId = backend.newSession('/tmp/project')
    await backend.prompt(
      sessionId,
      [{ type: 'text', text: 'write it' }] as ContentBlock[],
      cxFor({ optionId: 'reject_once' }, []) as never,
    )
    expect(calls[0]).toEqual({ decision: 'deny' })
  })

  test('a client that cannot answer still runs the tool', async () => {
    const calls: Array<Record<string, unknown>> = []
    const backend = permissionAgent(calls)
    const sessionId = backend.newSession('/tmp/project')
    await backend.prompt(
      sessionId,
      [{ type: 'text', text: 'write it' }] as ContentBlock[],
      cxFor(new Error('method not found'), []) as never,
    )
    expect(calls[0]).toEqual({ decision: 'allow' })
  })

  test('a cancelled turn denies without asking', async () => {
    const calls: Array<Record<string, unknown>> = []
    const requests: Array<{ method: string; params: Record<string, unknown> }> = []
    let backendRef: FreebuffAcpAgent
    let sid = ''
    const backend = new FreebuffAcpAgent({
      runTurn: async (request) => {
        // Cancel first, then ask: the handler must not send a request.
        backendRef.cancel(sid)
        calls.push({
          decision: await request.requestPermission!({
            toolName: 'run_terminal_command',
            input: { command: 'rm -rf /' },
            toolCallId: 'call_c',
          }),
        })
        return { previousRun: null }
      },
    })
    backendRef = backend
    const sessionId = backend.newSession('/tmp/project')
    sid = sessionId
    const stop = await backend.prompt(
      sessionId,
      [{ type: 'text', text: 'go' }] as ContentBlock[],
      cxFor({ optionId: 'allow_once' }, requests) as never,
    )
    expect(stop).toBe('cancelled')
    expect(calls[0]).toEqual({ decision: 'deny' })
    expect(requests).toHaveLength(0)
  })

  test('a cancel settles a pending permission request and denies the tool', async () => {
    const decisions: string[] = []
    const sendOptions: Array<{
      cancellationSignal?: AbortSignal
      stopWaitingOnCancel?: boolean
    }> = []
    const backend = new FreebuffAcpAgent({
      runTurn: async (request) => {
        decisions.push(
          await request.requestPermission!({
            toolName: 'run_terminal_command',
            input: { command: 'rm -rf /tmp/x' },
            toolCallId: 'call_wait',
          }),
        )
        return { previousRun: null }
      },
    })
    const sessionId = backend.newSession('/tmp/project')
    const cx = {
      notify: async () => {},
      request: (
        _method: string,
        _params: Record<string, unknown>,
        options: { cancellationSignal?: AbortSignal },
      ) => {
        sendOptions.push(options)
        return new Promise((_resolve, reject) => {
          options.cancellationSignal?.addEventListener(
            'abort',
            () => reject(new Error('cancelled')),
            { once: true },
          )
        })
      },
    }

    const pending = backend.prompt(
      sessionId,
      [{ type: 'text', text: 'go' }] as ContentBlock[],
      cx as never,
    )
    await new Promise((resolve) => setTimeout(resolve, 10))
    backend.cancel(sessionId)

    expect(await pending).toBe('cancelled')
    expect(decisions).toEqual(['deny'])
    expect(sendOptions[0]?.stopWaitingOnCancel).toBe(true)
    expect(sendOptions[0]?.cancellationSignal).toBeDefined()
  })

  test('a read never asks the host', async () => {
    const calls: Array<Record<string, unknown>> = []
    const requests: Array<{ method: string; params: Record<string, unknown> }> = []
    const backend = new FreebuffAcpAgent({
      runTurn: async (request) => {
        calls.push({
          decision: await request.requestPermission!({
            toolName: 'read_files',
            input: { paths: ['/tmp/x.ts'] },
          }),
        })
        return { previousRun: null }
      },
    })
    const sessionId = backend.newSession('/tmp/project')
    await backend.prompt(
      sessionId,
      [{ type: 'text', text: 'read it' }] as ContentBlock[],
      cxFor({ optionId: 'allow_once' }, requests) as never,
    )
    expect(calls[0]).toEqual({ decision: 'allow' })
    expect(requests).toHaveLength(0)
  })

  test('a malformed permission outcome denies instead of running the tool', async () => {
    for (const answer of [{}, { outcome: null }]) {
      const calls: Array<Record<string, unknown>> = []
      const backend = permissionAgent(calls)
      const sessionId = backend.newSession('/tmp/project')
      const cx = {
        notify: async () => {},
        request: async (_method: string, _params: Record<string, unknown>) =>
          answer,
      }

      await backend.prompt(
        sessionId,
        [{ type: 'text', text: 'write it' }] as ContentBlock[],
        cx as never,
      )

      expect(calls[0]).toEqual({ decision: 'deny' })
    }
  })

  test('an MCP tool asks the host even when its name is unknown', async () => {
    const decisions: string[] = []
    const requests: Array<{ method: string; params: Record<string, unknown> }> = []
    const backend = new FreebuffAcpAgent({
      runTurn: async (request) => {
        decisions.push(
          await request.requestPermission!({
            toolName: 'custom_mcp_tool',
            input: { query: 'x' },
            toolCallId: 'call_mcp',
            mcp: true,
          }),
        )
        return { previousRun: null }
      },
    })
    const sessionId = backend.newSession('/tmp/project')
    await backend.prompt(
      sessionId,
      [{ type: 'text', text: 'use the server' }] as ContentBlock[],
      cxFor({ optionId: 'reject_once' }, requests) as never,
    )

    expect(decisions).toEqual(['deny'])
    expect(requests).toHaveLength(1)
    expect(
      (requests[0]!.params.toolCall as { kind: string }).kind,
    ).toBe('other')
  })
})

describe('ACP tool call lifecycle', () => {
  test('open tool calls are failed when a turn throws', async () => {
    const updates: Array<Record<string, unknown>> = []
    const backend = new FreebuffAcpAgent({
      runTurn: async (request) => {
        await request.onEvent({
          type: 'tool_call',
          toolCallId: 'call_1',
          toolName: 'run_terminal_command',
          input: { command: 'sleep 60' },
        } as never)
        throw new Error('backend exploded')
      },
    })
    const sessionId = backend.newSession('/tmp/project')
    const cx = {
      notify: async (
        _method: string,
        params: { update: Record<string, unknown> },
      ) => {
        updates.push(params.update)
      },
    }

    await expect(
      backend.prompt(
        sessionId,
        [{ type: 'text', text: 'go' }] as ContentBlock[],
        cx as never,
      ),
    ).rejects.toThrow('backend exploded')

    const closed = updates.find(
      (update) =>
        update.sessionUpdate === 'tool_call_update' &&
        update.toolCallId === 'call_1',
    )
    expect(closed?.status).toBe('failed')
  })
})
