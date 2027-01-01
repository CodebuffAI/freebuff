/**
 * The preview's `tools` field is read by clients that ship apart from the
 * Cloud worker that writes it (COD-1820). A reader that predates the field must
 * still accept the frame, and a malformed one must not cost the text preview.
 */
import { expect, test } from 'bun:test'

import {
  cloudPreviewToolInputs,
  validCloudPreview,
  type CloudPreviewPart,
} from './live-preview'

const preview = {
  base: '12',
  attempt: '10',
  parts: [{ kind: 'text' as const, text: 'Writing it.' }],
}

test('a preview carrying calls being written still passes the parts check older readers run', () => {
  const withTools = {
    ...preview,
    tools: [{ id: 'p1', toolName: 'write_file', input: '{"path":"a' }],
  }
  expect(validCloudPreview(withTools)).toBe(true)
  expect(cloudPreviewToolInputs(withTools)).toEqual(withTools.tools)
})

test('malformed calls are dropped without touching the parts', () => {
  for (const tools of [
    'nope',
    [{ id: 'p1', toolName: 'write_file' }],
    [{ id: 'p1', toolName: 'write_file', input: 'x'.repeat(8 * 1024 + 1) }],
  ]) {
    const malformed = { ...preview, tools } as never
    expect(validCloudPreview(malformed)).toBe(true)
    expect(cloudPreviewToolInputs(malformed)).toEqual([])
  }
  expect(cloudPreviewToolInputs(preview)).toEqual([])
})

test('reasoning parts keep their agent and previews without one still validate', () => {
  const parts: CloudPreviewPart[] = [
    { kind: 'reasoning', text: 'ALPHA line 1', agentId: 'alpha' },
    { kind: 'reasoning', text: 'BRAVO line 1', agentId: 'bravo' },
    { kind: 'text', text: 'Done.' },
  ]
  expect(validCloudPreview({ ...preview, parts })).toBe(true)
  expect(validCloudPreview(preview)).toBe(true)
})

test('a non-string agentId rejects the preview', () => {
  for (const agentId of [1, null, true, {}, ['alpha']]) {
    const malformed = {
      ...preview,
      parts: [{ kind: 'reasoning', text: 'ALPHA line 1', agentId }],
    } as never
    expect(validCloudPreview(malformed)).toBe(false)
  }
})

test('malformed parts still reject the preview', () => {
  for (const parts of [
    'nope',
    [{ kind: 'tool', text: 'x' }],
    [{ kind: 'text', text: 1 }],
    [{ kind: 'text', text: 'x'.repeat(64 * 1024 + 1) }],
  ]) {
    expect(validCloudPreview({ ...preview, parts } as never)).toBe(false)
  }
})
