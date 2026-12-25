import { describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

import {
  PROGRAM_STATUS_APP,
  PROGRAM_STATUS_ID,
  buildProgramStatusSequence,
  nextProgramStatusUpdate,
  reportProgramStatus,
} from '../program-status'

const ST = '\x1b\\'

function withTtyFile(run: (ttyPath: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), 'program-status-'))
  const ttyPath = join(directory, 'tty')
  writeFileSync(ttyPath, '')

  try {
    run(ttyPath)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

describe('program status', () => {
  test('builds the idle report for the running program', () => {
    expect(buildProgramStatusSequence('idle')).toBe(
      `\x1b]7501;state=idle:id=${PROGRAM_STATUS_ID}:app=${PROGRAM_STATUS_APP}${ST}`,
    )
  })

  test('adds the blocked kind only while blocked', () => {
    expect(buildProgramStatusSequence('blocked', { kind: 'question' })).toBe(
      `\x1b]7501;state=blocked:id=${PROGRAM_STATUS_ID}:app=${PROGRAM_STATUS_APP}:kind=question${ST}`,
    )
    expect(buildProgramStatusSequence('working', { kind: 'question' })).toBe(
      `\x1b]7501;state=working:id=${PROGRAM_STATUS_ID}:app=${PROGRAM_STATUS_APP}${ST}`,
    )
  })

  test('builds error reports', () => {
    expect(buildProgramStatusSequence('error')).toBe(
      `\x1b]7501;state=error:id=${PROGRAM_STATUS_ID}:app=${PROGRAM_STATUS_APP}${ST}`,
    )
  })

  test('builds clear reports for our own record only', () => {
    expect(buildProgramStatusSequence('clear')).toBe(
      `\x1b]7501;state=clear:id=${PROGRAM_STATUS_ID}:app=${PROGRAM_STATUS_APP}${ST}`,
    )
  })

  test('writes a report to a tty path', () => {
    withTtyFile((ttyPath) => {
      expect(reportProgramStatus('working', { ttyPath, env: {} })).toBe(true)
      expect(readFileSync(ttyPath, 'utf8')).toBe(
        buildProgramStatusSequence('working'),
      )
    })
  })

  test('wraps the report in a tmux passthrough', () => {
    withTtyFile((ttyPath) => {
      expect(
        reportProgramStatus('working', { ttyPath, env: { TMUX: '/tmp/tmux' } }),
      ).toBe(true)
      const report = buildProgramStatusSequence('working')
      expect(readFileSync(ttyPath, 'utf8')).toBe(
        `\x1bPtmux;${report.replace(/\x1b/g, '\x1b\x1b')}${ST}`,
      )
    })
  })

  test('wraps the report in a screen passthrough', () => {
    withTtyFile((ttyPath) => {
      expect(
        reportProgramStatus('done', {
          ttyPath,
          env: { TERM: 'screen-256color' },
        }),
      ).toBe(true)
      expect(readFileSync(ttyPath, 'utf8')).toBe(
        `\x1bP${buildProgramStatusSequence('done')}${ST}`,
      )
    })
  })

  test('returns false when the terminal cannot be opened', () => {
    expect(
      reportProgramStatus('done', {
        ttyPath: '/path/that/does/not/exist',
      }),
    ).toBe(false)
  })

  test('reports idle before the first turn', () => {
    expect(
      nextProgramStatusUpdate({
        isChainInProgress: false,
        isAsking: false,
        wasWorking: false,
        hasError: false,
      }),
    ).toEqual({ update: { state: 'idle' }, wasWorking: false })
  })

  test('reports working for a running turn', () => {
    expect(
      nextProgramStatusUpdate({
        isChainInProgress: true,
        isAsking: false,
        wasWorking: false,
        hasError: false,
      }),
    ).toEqual({ update: { state: 'working' }, wasWorking: true })
  })

  test('reports blocked while a question waits for the user', () => {
    expect(
      nextProgramStatusUpdate({
        isChainInProgress: true,
        isAsking: true,
        wasWorking: true,
        hasError: false,
      }),
    ).toEqual({
      update: { state: 'blocked', kind: 'question' },
      wasWorking: true,
    })
  })

  test('returns to working after the question is answered', () => {
    expect(
      nextProgramStatusUpdate({
        isChainInProgress: true,
        isAsking: false,
        wasWorking: true,
        hasError: false,
      }),
    ).toEqual({ update: { state: 'working' }, wasWorking: true })
  })

  test('reports done only on the transition out of a turn', () => {
    expect(
      nextProgramStatusUpdate({
        isChainInProgress: false,
        isAsking: false,
        wasWorking: true,
        hasError: false,
      }),
    ).toEqual({ update: { state: 'done' }, wasWorking: false })
    expect(
      nextProgramStatusUpdate({
        isChainInProgress: false,
        isAsking: false,
        wasWorking: false,
        hasError: false,
      }),
    ).toEqual({ update: { state: 'idle' }, wasWorking: false })
  })

  test('reports error when the finished turn failed', () => {
    expect(
      nextProgramStatusUpdate({
        isChainInProgress: false,
        isAsking: false,
        wasWorking: true,
        hasError: true,
      }),
    ).toEqual({ update: { state: 'error' }, wasWorking: false })
  })

  test('reports error when the failure lands after the chain was released', () => {
    expect(
      nextProgramStatusUpdate({
        isChainInProgress: false,
        isAsking: false,
        wasWorking: false,
        hasError: true,
      }),
    ).toEqual({ update: { state: 'error' }, wasWorking: false })
  })
})
