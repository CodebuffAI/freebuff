import { describe, expect, test } from 'bun:test'

import {
  CODEBUFF_SHUTDOWN_NOTICE,
  isCodebuffShutdown,
  runCodebuffShutdown,
} from '../codebuff-shutdown'

import type { ShutdownIo } from '../codebuff-shutdown'

const CODEBUFF_BINARY = { FREEBUFF_MODE: 'false', CODEBUFF_IS_BINARY: 'true' }
const FREEBUFF_BINARY = { FREEBUFF_MODE: 'true', CODEBUFF_IS_BINARY: 'true' }

describe('isCodebuffShutdown', () => {
  test('a Codebuff binary shuts down', () => {
    expect(isCodebuffShutdown(['codebuff', 'codebuff'], CODEBUFF_BINARY)).toBe(
      true,
    )
    expect(
      isCodebuffShutdown(['codebuff', 'codebuff', '--max', 'fix it'], {
        CODEBUFF_IS_BINARY: 'true',
      }),
    ).toBe(true)
  })

  test('a Freebuff binary and a source run keep the full CLI', () => {
    expect(isCodebuffShutdown(['freebuff', 'freebuff'], FREEBUFF_BINARY)).toBe(
      false,
    )
    expect(
      isCodebuffShutdown(['bun', 'src/entry.ts'], { FREEBUFF_MODE: 'false' }),
    ).toBe(false)
  })

  test('the release smoke probes still reach the full Codebuff CLI', () => {
    for (const flag of ['--smoke-tree-sitter', '--smoke-api-url']) {
      expect(
        isCodebuffShutdown(['codebuff', 'codebuff', flag], CODEBUFF_BINARY),
      ).toBe(false)
    }
  })
})

function harness(overrides: Partial<ShutdownIo> = {}, freebuffExitCode = 0) {
  const output: string[] = []
  const started: string[] = []
  const io: Partial<ShutdownIo> = {
    argv: ['codebuff', 'codebuff'],
    cwd: '/work/project',
    interactive: true,
    version: '1.0.689',
    write: (text) => output.push(text),
    ask: async () => '',
    startFreebuff: async (cwd) => {
      started.push(cwd)
      return freebuffExitCode
    },
    ...overrides,
  }
  return { io, output: () => output.join(''), started }
}

describe('runCodebuffShutdown', () => {
  test('an interactive user who accepts is handed to Freebuff in their project', async () => {
    const { io, output, started } = harness({}, 7)

    expect(await runCodebuffShutdown(io)).toBe(7)
    expect(output()).toContain(CODEBUFF_SHUTDOWN_NOTICE)
    expect(started).toEqual(['/work/project'])
  })

  test('--cwd carries over to Freebuff', async () => {
    for (const argv of [
      ['codebuff', 'codebuff', '--cwd', 'app'],
      ['codebuff', 'codebuff', '--cwd=app'],
    ]) {
      const { io, started } = harness({ argv, ask: async () => 'y' })
      await runCodebuffShutdown(io)
      expect(started).toEqual(['/work/project/app'])
    }
  })

  test('declining prints the install command and starts nothing', async () => {
    const { io, output, started } = harness({ ask: async () => 'n' })

    expect(await runCodebuffShutdown(io)).toBe(0)
    expect(output()).toContain('npm install -g freebuff')
    expect(started).toEqual([])
  })

  test('a non-interactive run prints the notice and fails without prompting', async () => {
    const { io, output, started } = harness({
      interactive: false,
      ask: async () => {
        throw new Error('must not prompt')
      },
    })

    expect(await runCodebuffShutdown(io)).toBe(1)
    expect(output()).toContain(CODEBUFF_SHUTDOWN_NOTICE)
    expect(output()).toContain('npm install -g freebuff')
    expect(started).toEqual([])
  })

  test('a missing npx falls back to the install command', async () => {
    const { io, output } = harness({
      startFreebuff: async () => new Error('spawn npx ENOENT'),
    })

    expect(await runCodebuffShutdown(io)).toBe(1)
    expect(output()).toContain('npm install -g freebuff')
  })

  test('--version still prints only the version', async () => {
    const { io, output, started } = harness({
      argv: ['codebuff', 'codebuff', '--version'],
    })

    expect(await runCodebuffShutdown(io)).toBe(0)
    expect(output()).toBe('1.0.689\n')
    expect(started).toEqual([])
  })
})
