import { describe, expect, test } from 'bun:test'

import { createHerdrClient, herdrChildEnv, isValidResumeArgv } from '../herdr'

import type { HerdrEnv } from '../herdr'

const ENABLED_ENV: HerdrEnv = {
  HERDR_ENV: '1',
  HERDR_PANE_ID: 'w1:p1',
  HERDR_BIN_PATH: '/usr/bin/herdr',
  HERDR_SOCKET_PATH: '/tmp/herdr.sock',
}

type Call = { binPath: string; args: string[] }

/** Runner that records calls and resolves immediately. */
const recordingRunner = () => {
  const calls: Call[] = []
  const run = async (binPath: string, args: string[]) => {
    calls.push({ binPath, args })
  }
  return { calls, run }
}

/** Runner whose invocations settle only when released by the test. */
const gatedRunner = () => {
  const calls: Call[] = []
  const gates: Array<() => void> = []
  const run = (binPath: string, args: string[]) => {
    calls.push({ binPath, args })
    return new Promise<void>((resolve) => gates.push(resolve))
  }
  const releaseNext = async () => {
    gates.shift()?.()
    // Let the client's pump advance to the next queued job.
    for (let i = 0; i < 12; i++) await Promise.resolve()
  }
  return { calls, run, releaseNext }
}

/** Let the client's async pump dispatch/settle queued jobs. */
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

const seqOf = (call: Call): number =>
  Number(call.args[call.args.indexOf('--seq') + 1])

describe('herdr client env detection', () => {
  test('disabled outside herdr: every method is a no-op', async () => {
    const { calls, run } = recordingRunner()
    const client = createHerdrClient({ env: {}, run })
    expect(client.enabled).toBe(false)
    client.reportState('working')
    client.reportSession('chat-1', ['freebuff', '--continue', 'chat-1'])
    client.reportTurnEvent('turn_started', 'turn-1')
    await client.release()
    expect(calls).toEqual([])
  })

  test('disabled when any required var is missing or HERDR_ENV is not 1', () => {
    const { run } = recordingRunner()
    for (const env of [
      { ...ENABLED_ENV, HERDR_ENV: '0' },
      { ...ENABLED_ENV, HERDR_ENV: undefined },
      { ...ENABLED_ENV, HERDR_PANE_ID: undefined },
      { ...ENABLED_ENV, HERDR_BIN_PATH: undefined },
      { ...ENABLED_ENV, HERDR_PANE_ID: '' },
    ]) {
      expect(createHerdrClient({ env, run }).enabled).toBe(false)
    }
    expect(createHerdrClient({ env: ENABLED_ENV, run }).enabled).toBe(true)
  })
})

describe('herdr client argv construction', () => {
  test('reportState builds report-agent argv with source/agent/state/seq', async () => {
    const { calls, run } = recordingRunner()
    const client = createHerdrClient({
      env: ENABLED_ENV,
      run,
      now: () => 1_700_000_000_000,
    })
    client.reportState('blocked', {
      message: 'needs login',
      agentSessionId: 'chat-1',
      resumeArgv: ['freebuff', '--continue', 'chat-1'],
    })
    await client.release()
    expect(calls[0].binPath).toBe('/usr/bin/herdr')
    expect(calls[0].args).toEqual([
      'pane',
      'report-agent',
      'w1:p1',
      '--source',
      'freebuff',
      '--agent',
      'freebuff',
      '--state',
      'blocked',
      '--turn-events',
      '--message',
      'needs login',
      '--agent-session-id',
      'chat-1',
      '--seq',
      '1700000000000',
      '--',
      'freebuff',
      '--continue',
      'chat-1',
    ])
  })

  test('reportSession and release build their argv', async () => {
    const { calls, run } = recordingRunner()
    const client = createHerdrClient({ env: ENABLED_ENV, run })
    client.reportSession('chat-2', ['freebuff', '--continue', 'chat-2'])
    await client.release()
    expect(calls).toHaveLength(2)
    expect(calls[0].args.slice(0, 3)).toEqual([
      'pane',
      'report-agent-session',
      'w1:p1',
    ])
    expect(calls[0].args).toContain('--agent-session-id')
    expect(calls[0].args).toContain('chat-2')
    expect(calls[1].args.slice(0, 3)).toEqual([
      'pane',
      'release-agent',
      'w1:p1',
    ])
    expect(seqOf(calls[1])).toBeGreaterThan(seqOf(calls[0]))
  })

  test('invalid resume argv is dropped, report still sent', async () => {
    const { calls, run } = recordingRunner()
    const client = createHerdrClient({ env: ENABLED_ENV, run })
    client.reportState('idle', {
      agentSessionId: 'chat-1',
      resumeArgv: ['/bin/freebuff', '--continue', "it's"],
    })
    await client.release()
    expect(calls[0].args).not.toContain('--')
    expect(calls[0].args).toContain('--agent-session-id')
  })
})

describe('herdr client queueing', () => {
  test('identical consecutive state reports are deduped', async () => {
    const { calls, run } = recordingRunner()
    const client = createHerdrClient({ env: ENABLED_ENV, run })
    client.reportState('working')
    client.reportState('working')
    await flush()
    client.reportState('idle')
    client.reportState('idle')
    await flush()
    await client.release()
    const states = calls
      .filter((c) => c.args[1] === 'report-agent')
      .map((c) => c.args[c.args.indexOf('--state') + 1])
    expect(states).toEqual(['working', 'idle'])
  })

  test('queued state reports coalesce to the latest', async () => {
    const { calls, run, releaseNext } = gatedRunner()
    const client = createHerdrClient({ env: ENABLED_ENV, run })
    client.reportState('working') // in flight
    client.reportState('blocked', { message: 'ask' }) // queued
    client.reportState('idle') // supersedes queued blocked
    await releaseNext() // working settles, idle dispatched
    await releaseNext()
    const states = calls.map((c) => c.args[c.args.indexOf('--state') + 1])
    expect(states).toEqual(['working', 'idle'])
  })

  test('release is never coalesced away and drops queued reports', async () => {
    const { calls, run, releaseNext } = gatedRunner()
    const client = createHerdrClient({ env: ENABLED_ENV, run })
    client.reportState('working') // in flight
    client.reportState('idle') // queued, dropped by release
    const released = client.release()
    await releaseNext() // working settles, release dispatched
    await releaseNext() // release settles
    await released
    expect(calls.map((c) => c.args[1])).toEqual([
      'report-agent',
      'release-agent',
    ])
  })

  test('reporting again after release re-claims the pane', async () => {
    const { calls, run } = recordingRunner()
    const client = createHerdrClient({ env: ENABLED_ENV, run })
    client.reportState('idle')
    await client.release()
    // Same state as before the release must go out again (no dedupe).
    client.reportState('idle')
    await client.release()
    expect(calls.map((c) => c.args[1])).toEqual([
      'report-agent',
      'release-agent',
      'report-agent',
      'release-agent',
    ])
    const seqs = calls.map(seqOf)
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b))
    expect(new Set(seqs).size).toBe(seqs.length)
  })

  test('seq is strictly increasing within the same millisecond', async () => {
    const { calls, run } = recordingRunner()
    const client = createHerdrClient({
      env: ENABLED_ENV,
      run,
      now: () => 42,
    })
    client.reportState('working')
    client.reportState('idle')
    client.reportSession('chat-1')
    await client.release()
    const seqs = calls.map(seqOf)
    for (let i = 1; i < seqs.length; i++) {
      expect(seqs[i]).toBeGreaterThan(seqs[i - 1])
    }
  })

  test('runner failures are ignored and the queue keeps moving', async () => {
    const calls: Call[] = []
    let failuresLeft = 1
    const run = async (binPath: string, args: string[]) => {
      calls.push({ binPath, args })
      if (failuresLeft-- > 0) throw new Error('herdr gone')
    }
    const client = createHerdrClient({ env: ENABLED_ENV, run })
    client.reportState('working')
    await flush()
    client.reportState('idle')
    await flush()
    await client.release() // must resolve despite the failure
    expect(calls.map((c) => c.args[1])).toEqual([
      'report-agent',
      'report-agent',
      'release-agent',
    ])
  })
})

describe('herdr releaseNow (exit paths)', () => {
  test('spawns synchronously, bypassing an in-flight report', async () => {
    const { calls, run, releaseNext } = gatedRunner()
    const client = createHerdrClient({ env: ENABLED_ENV, run })
    client.reportState('working') // dispatched, gated in flight
    await flush()
    client.reportState('idle') // queued behind it
    const released = client.releaseNow()
    // The release invocation exists before the in-flight report settles:
    // a fatal path calling process.exit() right after still spawns it.
    expect(calls.map((c) => c.args[1])).toEqual([
      'report-agent',
      'release-agent',
    ])
    expect(seqOf(calls[1])).toBeGreaterThan(seqOf(calls[0]))
    await releaseNext() // working settles; queued idle was dropped
    await releaseNext() // release settles
    await released
    expect(calls).toHaveLength(2)
  })

  test('idempotent until a report re-claims the pane', async () => {
    const { calls, run } = recordingRunner()
    const client = createHerdrClient({ env: ENABLED_ENV, run })
    await client.releaseNow() // never reported: no-op
    client.reportState('idle')
    await flush()
    await client.releaseNow()
    await client.releaseNow() // double exit path: still one release
    await client.release()
    expect(calls.map((c) => c.args[1])).toEqual([
      'report-agent',
      'release-agent',
    ])
    client.reportState('idle') // re-claims, dedupe was reset
    await flush()
    await client.releaseNow()
    expect(calls.map((c) => c.args[1])).toEqual([
      'report-agent',
      'release-agent',
      'report-agent',
      'release-agent',
    ])
  })

  test('never rejects when the runner throws or hangs', async () => {
    const throwing = createHerdrClient({
      env: ENABLED_ENV,
      run: () => {
        throw new Error('spawn failed')
      },
    })
    throwing.reportState('idle')
    await throwing.releaseNow()

    const hanging = createHerdrClient({
      env: ENABLED_ENV,
      timeoutMs: 20,
      run: () => new Promise<void>(() => {}),
    })
    hanging.reportState('idle')
    await hanging.releaseNow() // bounded by timeoutMs
  })
})

describe('herdr turn events', () => {
  test('reportTurnEvent builds report-turn-event argv with kind/outcome/message', async () => {
    const { calls, run } = recordingRunner()
    const client = createHerdrClient({
      env: ENABLED_ENV,
      run,
      now: () => 1_700_000_000_000,
    })
    client.reportTurnEvent('prompt_accepted', 'msg-1')
    client.reportTurnEvent('turn_blocked', 'msg-1', {
      kind: 'question',
      message: 'Waiting for your answer',
    })
    client.reportTurnEvent('turn_completed', 'msg-1', { outcome: 'done' })
    await flush()
    expect(calls.map((c) => c.args)).toEqual([
      [
        'pane',
        'report-turn-event',
        'w1:p1',
        '--source',
        'freebuff',
        '--agent',
        'freebuff',
        '--event',
        'prompt_accepted',
        '--turn-id',
        'msg-1',
        '--seq',
        '1700000000000',
      ],
      [
        'pane',
        'report-turn-event',
        'w1:p1',
        '--source',
        'freebuff',
        '--agent',
        'freebuff',
        '--event',
        'turn_blocked',
        '--turn-id',
        'msg-1',
        '--kind',
        'question',
        '--message',
        'Waiting for your answer',
        '--seq',
        '1700000000001',
      ],
      [
        'pane',
        'report-turn-event',
        'w1:p1',
        '--source',
        'freebuff',
        '--agent',
        'freebuff',
        '--event',
        'turn_completed',
        '--turn-id',
        'msg-1',
        '--outcome',
        'done',
        '--seq',
        '1700000000002',
      ],
    ])
  })

  test('seq is shared and monotonic across state reports and turn events', async () => {
    const { calls, run } = recordingRunner()
    const client = createHerdrClient({
      env: ENABLED_ENV,
      run,
      now: () => 42,
    })
    client.reportState('idle')
    client.reportTurnEvent('prompt_accepted', 't1')
    client.reportTurnEvent('turn_started', 't1')
    client.reportState('working')
    await flush()
    client.reportTurnEvent('turn_completed', 't1', { outcome: 'error' })
    client.reportState('idle')
    await flush()
    expect(calls.map((c) => c.args[1])).toEqual([
      'report-agent',
      'report-turn-event',
      'report-turn-event',
      'report-agent',
      'report-turn-event',
      'report-agent',
    ])
    const seqs = calls.map(seqOf)
    for (let i = 1; i < seqs.length; i++) {
      expect(seqs[i]).toBeGreaterThan(seqs[i - 1])
    }
    // State reports declare the capability.
    for (const call of calls.filter((c) => c.args[1] === 'report-agent')) {
      expect(call.args).toContain('--turn-events')
    }
  })

  test('turn events never coalesce, even when queued state reports do', async () => {
    const { calls, run, releaseNext } = gatedRunner()
    const client = createHerdrClient({ env: ENABLED_ENV, run })
    client.reportState('working') // in flight
    client.reportTurnEvent('turn_blocked', 't1', { kind: 'auth' })
    client.reportState('blocked', { message: 'ask' }) // queued
    client.reportTurnEvent('turn_resumed', 't1')
    client.reportState('idle') // supersedes queued blocked only
    client.reportTurnEvent('turn_completed', 't1', { outcome: 'done' })
    for (let i = 0; i < 5; i++) await releaseNext()
    expect(
      calls.map((c) =>
        c.args[1] === 'report-turn-event'
          ? c.args[c.args.indexOf('--event') + 1]
          : c.args[c.args.indexOf('--state') + 1],
      ),
    ).toEqual([
      'working',
      'turn_blocked',
      'turn_resumed',
      'idle',
      'turn_completed',
    ])
  })

  test('release keeps a queued terminal turn_completed ahead of it', async () => {
    const { calls, run, releaseNext } = gatedRunner()
    const client = createHerdrClient({
      env: ENABLED_ENV,
      run,
      timeoutMs: 50,
    })
    client.reportState('working') // in flight
    client.reportTurnEvent('turn_completed', 't1', { outcome: 'cancelled' })
    client.reportState('idle') // queued state: dropped by release
    const released = client.release()
    await releaseNext() // working settles, turn_completed dispatched
    await releaseNext() // turn_completed settles, release dispatched
    await releaseNext()
    await released
    expect(calls.map((c) => c.args[1])).toEqual([
      'report-agent',
      'report-turn-event',
      'release-agent',
    ])
    const seqs = calls.map(seqOf)
    for (let i = 1; i < seqs.length; i++) {
      expect(seqs[i]).toBeGreaterThan(seqs[i - 1])
    }
  })

  test('releaseNow spawns queued turn events synchronously before release', async () => {
    const { calls, run, releaseNext } = gatedRunner()
    const client = createHerdrClient({ env: ENABLED_ENV, run })
    client.reportState('working') // in flight, gated
    await flush()
    client.reportTurnEvent('turn_completed', 't1', { outcome: 'done' })
    const released = client.releaseNow()
    // Both spawns exist before anything settles: an exit path calling
    // process.exit() right after still delivers the terminal event.
    expect(calls.map((c) => c.args[1])).toEqual([
      'report-agent',
      'report-turn-event',
      'release-agent',
    ])
    expect(seqOf(calls[1])).toBeGreaterThan(seqOf(calls[0]))
    expect(seqOf(calls[2])).toBeGreaterThan(seqOf(calls[1]))
    await releaseNext()
    await releaseNext()
    await releaseNext()
    await released
  })

  test('old herdr without report-turn-event: disabled once, state continues flagless', async () => {
    const calls: Call[] = []
    const run = async (binPath: string, args: string[]) => {
      calls.push({ binPath, args })
      if (args[1] === 'report-turn-event') {
        return {
          stderr: "error: unrecognized subcommand 'report-turn-event'\n",
          errorMessage: 'Command failed: herdr pane report-turn-event',
        }
      }
      return undefined
    }
    const client = createHerdrClient({ env: ENABLED_ENV, run })
    client.reportState('working')
    client.reportTurnEvent('prompt_accepted', 't1')
    client.reportTurnEvent('turn_started', 't1') // queued: dropped on disable
    await flush()
    // No further turn events are attempted, and state reports no
    // longer declare the capability this herdr does not have.
    client.reportTurnEvent('turn_completed', 't1', { outcome: 'done' })
    client.reportState('idle')
    await flush()
    await client.release()
    expect(calls.map((c) => c.args[1])).toEqual([
      'report-agent',
      'report-turn-event',
      'report-agent',
      'release-agent',
    ])
    expect(calls[0].args).toContain('--turn-events')
    expect(calls[2].args).not.toContain('--turn-events')
  })

  test('old herdr rejecting --turn-events: state resent flagless, turn events off', async () => {
    const calls: Call[] = []
    const run = async (binPath: string, args: string[]) => {
      calls.push({ binPath, args })
      if (args.includes('--turn-events')) {
        return {
          stderr: "error: unexpected argument '--turn-events' found\n",
          errorMessage: 'Command failed: herdr pane report-agent',
        }
      }
      return undefined
    }
    const client = createHerdrClient({ env: ENABLED_ENV, run })
    client.reportState('working', { message: 'Starting' })
    await flush()
    // The rejected report went out again without the flag.
    expect(calls).toHaveLength(2)
    expect(calls[0].args).toContain('--turn-events')
    expect(calls[1].args).not.toContain('--turn-events')
    expect(calls[1].args[calls[1].args.indexOf('--state') + 1]).toBe('working')
    expect(seqOf(calls[1])).toBeGreaterThan(seqOf(calls[0]))
    // Turn events are not attempted against this herdr, identical
    // state reports still dedupe, and release still works.
    client.reportTurnEvent('turn_started', 't1')
    client.reportState('working', { message: 'Starting' })
    await flush()
    expect(calls).toHaveLength(2)
    await client.release()
    expect(calls[2].args[1]).toBe('release-agent')
  })

  test('transient turn-event failures do not disable turn events', async () => {
    const calls: Call[] = []
    let failuresLeft = 1
    const run = async (binPath: string, args: string[]) => {
      calls.push({ binPath, args })
      if (args[1] === 'report-turn-event' && failuresLeft-- > 0) {
        return { stderr: 'failed to connect to herdr socket' }
      }
      return undefined
    }
    const client = createHerdrClient({ env: ENABLED_ENV, run })
    client.reportTurnEvent('turn_started', 't1')
    await flush()
    client.reportTurnEvent('turn_completed', 't1', { outcome: 'done' })
    client.reportState('idle')
    await flush()
    expect(calls.map((c) => c.args[1])).toEqual([
      'report-turn-event',
      'report-turn-event',
      'report-agent',
    ])
    expect(calls[2].args).toContain('--turn-events')
  })
})

describe('isValidResumeArgv', () => {
  test('accepts a plain command with args', () => {
    expect(isValidResumeArgv(['freebuff', '--continue', 'chat-1'])).toBe(true)
    expect(isValidResumeArgv(['freebuff'])).toBe(true)
  })

  test('rejects paths, apostrophes, control chars and empties', () => {
    expect(isValidResumeArgv([])).toBe(false)
    expect(isValidResumeArgv([''])).toBe(false)
    expect(isValidResumeArgv(['/usr/bin/freebuff'])).toBe(false)
    expect(isValidResumeArgv(['bin/freebuff'])).toBe(false)
    expect(isValidResumeArgv(['freebuff.exe\\x'])).toBe(false)
    expect(isValidResumeArgv(['freebuff', "it's"])).toBe(false)
    expect(isValidResumeArgv(['freebuff', 'a\nb'])).toBe(false)
    expect(isValidResumeArgv(['freebuff', 'a\u0000b'])).toBe(false)
  })

  test('rejects more than 64 args or 8 KiB total', () => {
    expect(isValidResumeArgv(Array(65).fill('x'))).toBe(false)
    expect(isValidResumeArgv(Array(64).fill('x'))).toBe(true)
    expect(isValidResumeArgv(['freebuff', 'x'.repeat(9000)])).toBe(false)
  })
})

describe('herdrChildEnv', () => {
  test('scrubs loader vars, keeps herdr vars, does not mutate input', () => {
    const env = {
      HERDR_ENV: '1',
      HERDR_PANE_ID: 'w1:p1',
      HERDR_SOCKET_PATH: '/tmp/herdr.sock',
      LD_PRELOAD: '/home/u/.config/manicode/mbanucu-freebuff/libucontext.so.1',
      LD_LIBRARY_PATH: '/home/u/.config/manicode/mbanucu-freebuff',
      PATH: '/usr/bin',
    }
    const childEnv = herdrChildEnv(env)
    expect(childEnv.LD_PRELOAD).toBeUndefined()
    expect(childEnv.LD_LIBRARY_PATH).toBeUndefined()
    expect(childEnv.HERDR_ENV).toBe('1')
    expect(childEnv.HERDR_PANE_ID).toBe('w1:p1')
    expect(childEnv.HERDR_SOCKET_PATH).toBe('/tmp/herdr.sock')
    expect(childEnv.PATH).toBe('/usr/bin')
    expect(env.LD_PRELOAD).toBeDefined()
  })
})
