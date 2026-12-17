import { describe, expect, test } from 'bun:test'

import {
  buildProgramStatusSequence,
  createProgramStatusReporter,
} from '../program-status'
import { wrapForMultiplexer } from '../terminal-io'

describe('OSC 7501 program status', () => {
  test('builds sequences with scoped id and blocked kind', () => {
    expect(buildProgramStatusSequence('idle')).toBe(
      '\x1b]7501;state=idle:id=freebuff:app=freebuff\x1b\\',
    )
    expect(buildProgramStatusSequence('blocked', { kind: 'auth' })).toBe(
      '\x1b]7501;state=blocked:id=freebuff:app=freebuff:kind=auth\x1b\\',
    )
    expect(buildProgramStatusSequence('working', { kind: 'auth' })).not.toContain(
      'kind=',
    )
  })

  test('dedupes, reports done after working, clear once', () => {
    const writes: string[] = []
    const reporter = createProgramStatusReporter({
      write: (s) => (writes.push(s), true),
    })
    reporter.report('idle')
    reporter.report('idle')
    reporter.report('working')
    reporter.report('blocked', 'question')
    reporter.report('working')
    reporter.report('idle')
    reporter.report('idle')
    reporter.clear()
    reporter.clear()
    const states = writes.map((w) => /state=(\w+)/.exec(w)?.[1])
    expect(states).toEqual([
      'idle',
      'working',
      'blocked',
      'working',
      'done',
      'idle',
      'clear',
    ])
  })

  test('blocked resolving to idle is not done', () => {
    const writes: string[] = []
    const reporter = createProgramStatusReporter({
      write: (s) => (writes.push(s), true),
    })
    reporter.report('blocked', 'auth')
    reporter.report('idle')
    expect(writes.map((w) => /state=(\w+)/.exec(w)?.[1])).toEqual([
      'blocked',
      'idle',
    ])
  })

  test('multiplexer passthrough', () => {
    const seq = buildProgramStatusSequence('working')
    expect(wrapForMultiplexer(seq, {})).toBe(seq)
    expect(wrapForMultiplexer(seq, { TMUX: '/tmp/t' })).toBe(
      `\x1bPtmux;${seq.replace(/\x1b/g, '\x1b\x1b')}\x1b\\`,
    )
    expect(wrapForMultiplexer(seq, { TERM: 'screen-256color' })).toBe(
      `\x1bP${seq}\x1b\\`,
    )
  })
})
