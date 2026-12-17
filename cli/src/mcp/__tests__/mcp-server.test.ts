import { describe, expect, it } from 'bun:test'

import {
  createProgressReporter,
  formatResult,
  handleCallTool,
} from '../../mcp-server'

import type { WorkerProgressUpdate, WorkerResult } from '../worker-agent'

function makeResult(overrides: Partial<WorkerResult> = {}): WorkerResult {
  return {
    status: 'completed',
    message: 'Updated target file.',
    target_files: ['a.ts'],
    tools: ['read_files', 'str_replace'],
    ignored_tools: [],
    tool_calls: ['read_files', 'str_replace'],
    policy_violations: [],
    out_of_scope_changes: [],
    duration_ms: 42,
    ...overrides,
  }
}

describe('formatResult', () => {
  it('formats a completed worker result with optional sections', () => {
    const text = formatResult(
      makeResult({
        ignored_tools: ['run_terminal_command'],
        policy_violations: ['write_file refused for other.ts'],
        out_of_scope_changes: ['M other.ts'],
      }),
    )

    expect(text).toContain('COMPLETED: Updated target file.')
    expect(text).toContain('tools: read_files, str_replace')
    expect(text).toContain('tool calls: read_files -> str_replace')
    expect(text).toContain('duration: 42ms')
    expect(text).toContain('ignored tools: run_terminal_command')
    expect(text).toContain('- write_file refused for other.ts')
    expect(text).toContain('- M other.ts')
  })
})

describe('handleCallTool', () => {
  it('rejects unknown tools', async () => {
    const res = await handleCallTool('other_tool', {})
    expect(res.isError).toBe(true)
    expect(res.content[0].text).toContain('Unknown tool: other_tool')
  })

  it('validates task, target_files, and allowed_tools', async () => {
    const missingTask = await handleCallTool('run_worker_task', {
      task: '   ',
      target_files: ['a.ts'],
    })
    expect(missingTask.isError).toBe(true)
    expect(missingTask.content[0].text).toContain('task must be a non-empty string')

    const missingTargets = await handleCallTool('run_worker_task', {
      task: 'do work',
      target_files: [],
    })
    expect(missingTargets.isError).toBe(true)
    expect(missingTargets.content[0].text).toContain('target_files must be a non-empty array')

    const badTools = await handleCallTool('run_worker_task', {
      task: 'do work',
      target_files: ['a.ts'],
      allowed_tools: ['read_files', 123],
    })
    expect(badTools.isError).toBe(true)
    expect(badTools.content[0].text).toContain('allowed_tools must be an array')
  })

  it('forwards valid arguments and optional signal to runTask and maps failed status to isError', async () => {
    let seenOpts: unknown
    let seenRunOpts: unknown
    const controller = new AbortController()
    const ok = await handleCallTool(
      'run_worker_task',
      {
        task: '  edit a.ts  ',
        target_files: ['a.ts'],
        allowed_tools: ['read_files'],
        max_steps: 4.9,
        cwd: '/repo',
      },
      async (opts, runOpts) => {
        seenOpts = opts
        seenRunOpts = runOpts
        return makeResult()
      },
      controller.signal,
    )

    expect(ok.isError).toBe(false)
    expect(seenOpts).toEqual({
      task: 'edit a.ts',
      targetFiles: ['a.ts'],
      allowedTools: ['read_files'],
      maxSteps: 4,
      cwd: '/repo',
    })
    expect(seenRunOpts).toEqual({ signal: controller.signal })

    const failed = await handleCallTool(
      'run_worker_task',
      { task: 'edit a.ts', target_files: ['a.ts'] },
      async () => makeResult({ status: 'failed', message: 'boom' }),
    )
    expect(failed.isError).toBe(true)
    expect(failed.content[0].text).toContain('FAILED: boom')
  })

  it('catches thrown errors from runTask', async () => {
    const res = await handleCallTool(
      'run_worker_task',
      { task: 'edit a.ts', target_files: ['a.ts'] },
      async () => {
        throw new Error('network down')
      },
    )
    expect(res.isError).toBe(true)
    expect(res.content[0].text).toBe('network down')
  })

  it('forwards onProgress alongside signal when options object is provided', async () => {
    const updates: WorkerProgressUpdate[] = []
    let seenRunOpts: unknown
    const controller = new AbortController()

    await handleCallTool(
      'run_worker_task',
      { task: 'edit a.ts', target_files: ['a.ts'] },
      async (_req, runOpts) => {
        seenRunOpts = runOpts
        await runOpts?.onProgress?.({ message: 'reading a.ts', progress: 1 })
        return makeResult()
      },
      {
        signal: controller.signal,
        onProgress: (update) => {
          updates.push(update)
        },
      },
    )

    expect(seenRunOpts).toEqual({
      signal: controller.signal,
      onProgress: expect.any(Function),
    })
    expect(updates).toEqual([{ message: 'reading a.ts', progress: 1 }])
  })
})

describe('createProgressReporter', () => {
  it('emits progress notifications (when token present) and logging messages without throwing on failures', async () => {
    const notifications: unknown[] = []
    const logs: unknown[] = []

    const reportWithToken = createProgressReporter({
      progressToken: 'tok-1',
      sendNotification: async (n) => {
        notifications.push(n)
      },
      sendLoggingMessage: async (l) => {
        logs.push(l)
      },
    })
    reportWithToken({ message: 'Session active', progress: 1, total: 6 })
    await Promise.resolve()

    expect(notifications).toEqual([
      {
        method: 'notifications/progress',
        params: {
          progressToken: 'tok-1',
          progress: 1,
          total: 6,
          message: 'Session active',
        },
      },
    ])
    expect(logs).toEqual([
      { level: 'info', logger: 'freebuff-worker', data: 'Session active' },
    ])

    const reportWithoutToken = createProgressReporter({
      sendNotification: async () => {
        throw new Error('should not be called')
      },
      sendLoggingMessage: async () => {
        throw new Error('disconnected')
      },
    })
    expect(() =>
      reportWithoutToken({ message: 'step 2', progress: 2, level: 'warning' }),
    ).not.toThrow()
  })
})
