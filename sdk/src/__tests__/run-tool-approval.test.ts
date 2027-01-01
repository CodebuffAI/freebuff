import * as runtime from '@codebuff/agent-runtime/main-prompt'
import { afterEach, expect, mock, spyOn, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { CodebuffClient } from '../client'

import type { ToolResultOutput } from '@codebuff/common/types/messages/content-part'

import type { ToolApprovalHandler } from '../index'

const tempDirs: string[] = []

afterEach(() => {
  mock.restore()
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freebuff-approval-'))
  tempDirs.push(dir)
  return dir
}

/** Run one `write_file` through the real client, the real `handleToolCall`
 *  branch and the approval hook — only the agent loop is scripted. */
async function writeThroughRun(
  client: CodebuffClient,
  cwd: string,
  filePath: string,
  toolApproval?: ToolApprovalHandler | 'explicit-undefined',
  mcpConfig?: unknown,
): Promise<ToolResultOutput[]> {
  let output: ToolResultOutput[] = []
  spyOn(runtime, 'callMainPrompt').mockImplementation(async (params) => {
    const result = await params.requestToolCall({
      userInputId: params.promptId,
      toolName: 'write_file',
      toolCallId: 'call_write',
      input: { type: 'file', path: filePath, content: 'approved content' },
      ...(mcpConfig ? { mcpConfig: mcpConfig as never } : {}),
    })
    output = result.output
    throw new Error('scripted end of run')
  })
  await client.run({
    agent: 'base2',
    prompt: 'write the file',
    apiKeyUserId: 'test-user',
    cwd,
    ...(toolApproval === 'explicit-undefined'
      ? { toolApproval: undefined }
      : toolApproval
        ? { toolApproval }
        : {}),
  })
  return output
}

test('a denied write_file never touches disk and reports failure', async () => {
  const dir = tempDir()
  const target = path.join(dir, 'denied.txt')
  const seen: Array<{ toolName: string; toolCallId?: string }> = []
  const client = new CodebuffClient({
    apiKey: 'test-user-credential',
    toolApproval: (request) => {
      seen.push({ toolName: request.toolName, toolCallId: request.toolCallId })
      return 'deny'
    },
  })

  const output = await writeThroughRun(client, dir, target)

  expect(fs.existsSync(target)).toBe(false)
  expect(seen).toEqual([{ toolName: 'write_file', toolCallId: 'call_write' }])
  expect(JSON.stringify(output)).toContain('denied permission')
})

test('a handler that returns no decision denies the write', async () => {
  const dir = tempDir()
  const target = path.join(dir, 'no-decision.txt')
  const client = new CodebuffClient({
    apiKey: 'test-user-credential',
    // A JS host can return anything; only an explicit allow may run the tool.
    toolApproval: (() => undefined) as unknown as ToolApprovalHandler,
  })

  const output = await writeThroughRun(client, dir, target)

  expect(fs.existsSync(target)).toBe(false)
  expect(JSON.stringify(output)).toContain('denied permission')
})

test('a throwing handler denies the write', async () => {
  const dir = tempDir()
  const target = path.join(dir, 'thrown.txt')
  const client = new CodebuffClient({
    apiKey: 'test-user-credential',
    toolApproval: () => {
      throw new Error('host crashed')
    },
  })

  const output = await writeThroughRun(client, dir, target)

  expect(fs.existsSync(target)).toBe(false)
  expect(JSON.stringify(output)).toContain('could not be confirmed')
})

test('an allowed write_file writes the file', async () => {
  const dir = tempDir()
  const target = path.join(dir, 'allowed.txt')
  let asked = 0
  const client = new CodebuffClient({
    apiKey: 'test-user-credential',
    toolApproval: () => {
      asked += 1
      return 'allow'
    },
  })

  const output = await writeThroughRun(client, dir, target)

  expect(asked).toBe(1)
  expect(fs.readFileSync(target, 'utf8')).toBe('approved content')
  expect(JSON.stringify(output)).not.toContain('denied permission')
})

test('a per-run handler reaches the real write_file path', async () => {
  const dir = tempDir()
  const target = path.join(dir, 'per-run.txt')
  const seen: string[] = []
  const client = new CodebuffClient({ apiKey: 'test-user-credential' })

  const output = await writeThroughRun(client, dir, target, (request) => {
    seen.push(request.toolName)
    return 'deny'
  })

  expect(seen).toEqual(['write_file'])
  expect(fs.existsSync(target)).toBe(false)
  expect(JSON.stringify(output)).toContain('denied permission')
})

test('an explicitly undefined per-run handler keeps the client default', async () => {
  const dir = tempDir()
  const target = path.join(dir, 'explicit-undefined.txt')
  const client = new CodebuffClient({
    apiKey: 'test-user-credential',
    toolApproval: () => 'deny',
  })

  const output = await writeThroughRun(
    client,
    dir,
    target,
    'explicit-undefined',
  )

  expect(fs.existsSync(target)).toBe(false)
  expect(JSON.stringify(output)).toContain('denied permission')
})

test('a per-run handler overrides the client default', async () => {
  const dir = tempDir()
  const target = path.join(dir, 'override.txt')
  const client = new CodebuffClient({
    apiKey: 'test-user-credential',
    toolApproval: () => 'allow',
  })

  const output = await writeThroughRun(client, dir, target, () => 'deny')

  expect(fs.existsSync(target)).toBe(false)
  expect(JSON.stringify(output)).toContain('denied permission')
})

test('an MCP tool call is marked for the host', async () => {
  const dir = tempDir()
  const target = path.join(dir, 'mcp.txt')
  let sawMcp: boolean | undefined
  const client = new CodebuffClient({ apiKey: 'test-user-credential' })

  const output = await writeThroughRun(
    client,
    dir,
    target,
    (request) => {
      sawMcp = request.mcp
      return 'deny'
    },
    { mcpServers: {} },
  )

  expect(sawMcp).toBe(true)
  expect(fs.existsSync(target)).toBe(false)
  expect(JSON.stringify(output)).toContain('denied permission')
})
