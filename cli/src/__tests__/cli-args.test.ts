import { describe, test, expect } from 'bun:test'

import { parseArgs } from '../cli-args'

describe('CLI Argument Parsing', () => {
  test('accepts login as a command, not an unexpected argument', () => {
    const result = parseArgs({
      argv: ['node', 'freebuff', 'login'],
      version: '1.0.0',
    })

    expect(result.command).toBe('login')
  })

  test('allows cwd before the login command', () => {
    const result = parseArgs({
      argv: ['node', 'freebuff', '--cwd', '/tmp', 'login'],
      version: '1.0.0',
    })

    expect(result.cwd).toBe('/tmp')
    expect(result.command).toBe('login')
  })

  test('allows cwd after the login command', () => {
    const result = parseArgs({
      argv: ['node', 'freebuff', 'login', '--cwd', '/tmp'],
      version: '1.0.0',
    })

    expect(result.cwd).toBe('/tmp')
    expect(result.command).toBe('login')
  })

  test('parses --trust-agents and defaults it to false', () => {
    expect(
      parseArgs({
        argv: ['node', 'freebuff', '--trust-agents'],
        version: '1.0.0',
      }).trustAgents,
    ).toBe(true)
    expect(
      parseArgs({
        argv: ['node', 'freebuff'],
        version: '1.0.0',
      }).trustAgents,
    ).toBe(false)
  })

  test('parses --prompt and --print', () => {
    const promptOnly = parseArgs({
      argv: ['node', 'freebuff', '--prompt', 'hello'],
      version: '1.0.0',
    })
    expect(promptOnly.prompt).toBe('hello')
    expect(promptOnly.print).toBe(false)

    const printMode = parseArgs({
      argv: ['node', 'freebuff', '--print', '--prompt', 'hello'],
      version: '1.0.0',
    })
    expect(printMode.prompt).toBe('hello')
    expect(printMode.print).toBe(true)
  })

  test('rejects --print without --prompt', () => {
    expect(() =>
      parseArgs({
        argv: ['node', 'freebuff', '--print'],
        version: '1.0.0',
      }),
    ).toThrow('--print requires --prompt')
  })

  test('rejects an empty prompt', () => {
    expect(() =>
      parseArgs({
        argv: ['node', 'freebuff', '--prompt', '   '],
        version: '1.0.0',
      }),
    ).toThrow('--prompt requires a non-empty value')
  })

  test('rejects --prompt and --print with --continue', () => {
    expect(() =>
      parseArgs({
        argv: ['node', 'freebuff', '--prompt', 'hello', '--continue'],
        version: '1.0.0',
      }),
    ).toThrow('--prompt cannot be used with --continue')

    expect(() =>
      parseArgs({
        argv: [
          'node',
          'freebuff',
          '--print',
          '--prompt',
          'hello',
          '--continue',
        ],
        version: '1.0.0',
      }),
    ).toThrow('--prompt cannot be used with --continue')
  })

  test('rejects --prompt with a command', () => {
    expect(() =>
      parseArgs({
        argv: ['node', 'freebuff', 'login', '--prompt', 'hello'],
        version: '1.0.0',
      }),
    ).toThrow('--prompt and --print cannot be used with a command')
  })

  test('parses --continue with and without a conversation id', () => {
    const bare = parseArgs({
      argv: ['node', 'freebuff', '--continue'],
      version: '1.0.0',
    })
    expect(bare.continue).toBe(true)
    expect(bare.continueId).toBeNull()

    const withId = parseArgs({
      argv: ['node', 'freebuff', '--continue', 'abc123'],
      version: '1.0.0',
    })
    expect(withId.continue).toBe(true)
    expect(withId.continueId).toBe('abc123')
  })
})
