import { expect, test } from 'bun:test'

import { claudeModelName, claudePickerModels } from './agents'

const row = (id: string, label = id) => ({ id, label, tagline: '' })
const labels = (rows: { label: string }[]) => rows.map((item) => item.label)

// Desktop's list before Claude Code answers (freebuff-desktop/src/shared/models.ts).
const FALLBACK = [
  row('claude-opus-5-5', 'Opus 5.5'),
  row('claude-fable-5-2', 'Fable 5.2'),
  row('claude-sonnet-5-5', 'Sonnet 5.5'),
  row('claude-haiku-5-5', 'Haiku 5.5'),
  row('claude-fable-5-1', 'Fable 5.1'),
  row('claude-opus-4-8', 'Opus 4.8'),
  row('claude-sonnet-5', 'Sonnet 5'),
]
// Claude Code's own answer: rows by family alone, its default first (claude-catalog.ts).
const CLI = [
  row('claude-sonnet-5-5', 'Sonnet'),
  row('claude-fable-5-2', 'Fable'),
  row('claude-opus-5-5', 'Opus'),
  row('claude-haiku-5-5', 'Haiku'),
]

test('the list before and after Claude Code answers is the same list', () => {
  const expected = ['Fable 5.2', 'Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5']
  expect(labels(claudePickerModels(FALLBACK))).toEqual(expected)
  expect(labels(claudePickerModels(CLI))).toEqual(expected)
  expect(claudePickerModels(CLI).map((item) => item.id)).toEqual(claudePickerModels(FALLBACK).map((item) => item.id))
})

test('older versions are left out unless a chat is on one', () => {
  const kept = claudePickerModels(FALLBACK, 'claude-sonnet-5')
  expect(labels(kept)).toEqual(['Fable 5.2', 'Opus 5.5', 'Sonnet 5.5', 'Sonnet 5', 'Haiku 5.5'])
  // The newest is never listed twice.
  expect(labels(claudePickerModels(FALLBACK, 'claude-opus-5-5'))).toEqual(['Fable 5.2', 'Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5'])
})

test('a row that is not a versioned Claude id keeps its name, last', () => {
  expect(labels(claudePickerModels([row('sonnet', 'Sonnet'), row('claude-opus-5-5', 'Opus'), row('claude-opus-5-5[1m]', 'Opus (1M context)')]))).toEqual([
    'Opus 5.5',
    'Sonnet',
    'Opus (1M context)',
  ])
})

test('a model is named by family and version', () => {
  expect(claudeModelName('claude-opus-5-5')).toBe('Opus 5.5')
  expect(claudeModelName('claude-sonnet-5')).toBe('Sonnet 5')
  expect(claudeModelName('claude-haiku-4-5-20251001')).toBe('Haiku 4.5')
  expect(claudeModelName('gpt-6-sol')).toBeNull()
  // A newer minor wins over an older one with the bigger number.
  expect(labels(claudePickerModels([row('claude-opus-5-10'), row('claude-opus-5-9')]))).toEqual(['Opus 5.10'])
})
