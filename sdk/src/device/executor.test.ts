import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import { createDeviceExecutor } from './executor'

import type { DeviceOperation } from '@codebuff/common/desktop-cloud/device-execution'

const SESSION = '11111111-1111-4111-a111-111111111111'
const BINDING = '22222222-2222-4222-a222-222222222222'
const scope = { workspaceId: 'w1', runId: 'r1', mode: 'build' as const }

let dir: string
let root: string
let journal: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'device-executor-'))
  root = join(dir, 'project')
  journal = join(dir, 'journal')
  await Bun.write(join(root, '.keep'), '')
})
afterEach(() => rm(dir, { recursive: true, force: true }))

function op(id: string, request: DeviceOperation['request']): DeviceOperation {
  return { id, sessionId: SESSION, bindingId: BINDING, expiresAt: Date.now() + 60_000, request }
}

function write(id: string, content: string, mode: 'build' | 'plan' = 'build') {
  return op(id, {
    method: 'tool',
    scope: { ...scope, mode },
    name: 'write_file',
    input: { type: 'file', path: 'a.txt', content },
  })
}

const signal = () => new AbortController().signal
const ID = '33333333-3333-4333-a333-333333333333'

describe('createDeviceExecutor journal', () => {
  test('a redelivered step answers its saved result and never runs again, even after a restart', async () => {
    const first = await createDeviceExecutor({ root, journal })
    const result = await first.execute(write(ID, 'one'), signal())
    expect(result.kind).toBe('value')
    expect(await readFile(join(root, 'a.txt'), 'utf8')).toBe('one')

    await writeFile(join(root, 'a.txt'), 'changed by the user')
    const restarted = await createDeviceExecutor({ root, journal })
    expect(await restarted.execute(write(ID, 'one'), signal())).toEqual(result)
    expect(await readFile(join(root, 'a.txt'), 'utf8')).toBe('changed by the user')
  })

  test('an id reused for another request is refused', async () => {
    const executor = await createDeviceExecutor({ root, journal })
    await executor.execute(write(ID, 'one'), signal())
    await expect(executor.execute(write(ID, 'two'), signal())).rejects.toThrow('Operation ID reused')
    expect(await readFile(join(root, 'a.txt'), 'utf8')).toBe('one')
  })

  test('a step that started but saved no result fails closed and its receipt says unknown', async () => {
    const request = write(ID, 'one').request
    const key = createHash('sha256').update(`${SESSION}:${BINDING}:${ID}`).digest('hex')
    const digest = createHash('sha256').update(JSON.stringify(request)).digest('hex')
    await Bun.write(join(journal, `${key}.started`), digest)
    const executor = await createDeviceExecutor({ root, journal })
    await expect(executor.execute(write(ID, 'one'), signal())).rejects.toThrow()
    expect(await Bun.file(join(root, 'a.txt')).exists()).toBe(false)

    const receipt = await executor.execute(
      op('44444444-4444-4444-a444-444444444444', { method: 'receipt', scope, operationId: ID, digest }),
      signal(),
    )
    expect(receipt).toMatchObject({ kind: 'value', value: { state: 'unknown' } })
  })

  test('a finished step’s receipt carries its result', async () => {
    const executor = await createDeviceExecutor({ root, journal })
    const request = write(ID, 'one')
    const result = await executor.execute(request, signal())
    const digest = createHash('sha256').update(JSON.stringify(request.request)).digest('hex')
    const receipt = await executor.execute(
      op('44444444-4444-4444-a444-444444444444', { method: 'receipt', scope, operationId: ID, digest }),
      signal(),
    )
    expect(receipt).toMatchObject({ kind: 'value', value: { state: 'completed', result } })
  })

  test('a background command runs, and its chat is not settled until it ends', async () => {
    const executor = await createDeviceExecutor({ root, journal })
    const start = op(ID, {
      method: 'tool',
      scope,
      name: 'run_terminal_command',
      input: { command: 'sleep 30', process_type: 'BACKGROUND' },
    })
    const started = await executor.execute(start, signal())
    expect(started).toMatchObject({ kind: 'value', value: [{ value: { processId: expect.any(Number) } }] })
    const digest = createHash('sha256').update(JSON.stringify(start.request)).digest('hex')
    const receipt = () =>
      executor.execute(
        op(crypto.randomUUID(), { method: 'receipt', scope, operationId: ID, digest }),
        signal(),
      )
    expect(await receipt()).toMatchObject({ value: { state: 'completed', settled: false } })

    executor.close()
    let settled = false
    for (let i = 0; i < 50 && !settled; i++) {
      await Bun.sleep(100)
      settled = ((await receipt()) as { value: { settled: boolean } }).value.settled
    }
    expect(settled).toBe(true)
  })

  test('plan mode changes no file', async () => {
    const executor = await createDeviceExecutor({ root, journal })
    const result = await executor.execute(write(ID, 'one', 'plan'), signal())
    expect(result.kind).toBe('tool_error')
    expect(await Bun.file(join(root, 'a.txt')).exists()).toBe(false)
  })
})
