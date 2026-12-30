import { describe, expect, test } from 'bun:test'

import { DOC_GUIDE } from './doc'
import {
  applyBlockEdit,
  cleanTabName,
  deleteTab,
  docTabs,
  moveTab,
  parseTabMarker,
  renameTab,
  splitBlocks,
  tabMarker,
  tabOfBlock,
  type TabChange,
} from './doc-tabs'

/** The blocks after a change's edits, each applied to what the last one left. */
function run(blocks: string[], change: TabChange): string[] {
  if ('error' in change) throw new Error(change.error)
  return change.edits.reduce<string[]>((current, edit) => {
    const next = applyBlockEdit(current, edit)
    if (!next) throw new Error(`edit refused: ${JSON.stringify(edit)}`)
    return next
  }, blocks)
}

const names = (blocks: string[]) => docTabs(blocks).map((tab) => tab.name)

// A doc body as stored before tabs existed (round 2): no marker, so exactly one tab.
const PRE_TABS_BODY = '## Goal\n\nShip it.\n\n<!-- a comment -->\n\n- [ ] one\n- [x] two\n\n| A | B |\n| --- | --- |\n| 1 | 2 |'

describe('tab markers', () => {
  test('parse the invisible comment form, quoted or in parentheses', () => {
    expect(parseTabMarker('[//]: # "tab: Launch notes"')).toBe('Launch notes')
    expect(parseTabMarker('[//]: # (tab: Notes)')).toBe('Notes')
    expect(parseTabMarker('[//]: #  "tab:   Spaced  "')).toBe('Spaced')
    expect(parseTabMarker('[//]: # "tab: "')).toBeNull()
    expect(parseTabMarker('[//]: # "a comment"')).toBeNull()
    expect(parseTabMarker('<!-- tab: Notes -->')).toBeNull()
    expect(parseTabMarker('Text\n[//]: # "tab: Notes"')).toBeNull()
  })

  test('a marker holds a clean one-line name', () => {
    expect(cleanTabName('  "Q3" \\ plan\n(draft) ')).toBe('Q3 plan draft')
    expect(cleanTabName('x'.repeat(80))).toHaveLength(60)
    expect(tabMarker('A "b"')).toBe('[//]: # "tab: A b"')
    expect(parseTabMarker(tabMarker('Round trip'))).toBe('Round trip')
  })
})

describe('docTabs', () => {
  test('a body without markers is exactly one tab holding every block', () => {
    const blocks = splitBlocks(PRE_TABS_BODY)
    expect(docTabs(blocks)).toEqual([{ id: 'tab-1', name: 'Tab 1', marker: null, start: 0, end: blocks.length }])
    expect(docTabs([])).toEqual([{ id: 'tab-1', name: 'Tab 1', marker: null, start: 0, end: 0 }])
  })

  test('blocks before the first marker are the unnamed first tab; ids are unique slugs', () => {
    const blocks = ['Intro', tabMarker('Notes'), 'a', 'b', tabMarker('Notes'), tabMarker('Q&A')]
    expect(docTabs(blocks)).toEqual([
      { id: 'tab-1', name: 'Tab 1', marker: null, start: 0, end: 1 },
      { id: 'notes', name: 'Notes', marker: 1, start: 2, end: 4 },
      { id: 'notes-2', name: 'Notes', marker: 4, start: 5, end: 5 },
      { id: 'q-a', name: 'Q&A', marker: 5, start: 6, end: 6 },
    ])
    expect(names([tabMarker('Only'), 'x'])).toEqual(['Only'])
    expect(tabOfBlock(docTabs(blocks), 1)?.id).toBe('notes')
    expect(tabOfBlock(docTabs(blocks), 3)?.id).toBe('notes')
  })
})

describe('tab changes', () => {
  test('rename replaces the marker, or gives the unnamed first tab one', () => {
    const blocks = ['Intro', tabMarker('Notes'), 'n']
    expect(run(blocks, renameTab(blocks, 'notes', 'Field notes'))).toEqual(['Intro', tabMarker('Field notes'), 'n'])
    expect(run(blocks, renameTab(blocks, 'tab-1', 'Overview'))).toEqual([tabMarker('Overview'), 'Intro', tabMarker('Notes'), 'n'])
    expect(renameTab(blocks, 'notes', '  ')).toEqual({ error: 'A tab needs a name.' })
    expect(renameTab(blocks, 'gone', 'x')).toEqual({ error: 'That tab is gone.' })
  })

  test('rename moves links to every tab whose id changed, never inside code', () => {
    const code = '```\n[x](#tab=notes)\n```'
    const blocks = ['See [a](#tab=notes) and [b](#tab=notes-2 "B").', code, tabMarker('Notes'), tabMarker('Notes'), '[c](#tab=notes)']
    expect(run(blocks, renameTab(blocks, 'notes', 'Log'))).toEqual([
      'See [a](#tab=log) and [b](#tab=notes "B").',
      code,
      tabMarker('Log'),
      tabMarker('Notes'),
      '[c](#tab=log)',
    ])
  })

  test('every tab change says where each tab id went, so the open tab stays open', () => {
    const blocks = [tabMarker('A'), tabMarker('Plan'), tabMarker('C')]
    const ids = (change: ReturnType<typeof renameTab>) => 'ids' in change && change.ids
    expect(ids(renameTab(blocks, 'a', 'Plan'))).toEqual({ a: 'plan', plan: 'plan-2', c: 'c' })
    expect(ids(moveTab(blocks, 'c', 0))).toEqual({ a: 'a', plan: 'plan', c: 'c' })
    expect(ids(deleteTab(blocks, 'a'))).toEqual({ plan: 'plan', c: 'c' })
    const twins = [tabMarker('Plan'), tabMarker('Plan')]
    expect(ids(moveTab(twins, 'plan-2', 0))).toEqual({ plan: 'plan-2', 'plan-2': 'plan' })
  })

  test('delete takes the marker and the content, and never the last tab', () => {
    const blocks = ['Intro', tabMarker('Notes'), 'n1', 'n2', tabMarker('End'), 'e']
    expect(run(blocks, deleteTab(blocks, 'notes'))).toEqual(['Intro', tabMarker('End'), 'e'])
    expect(run(blocks, deleteTab(blocks, 'tab-1'))).toEqual([tabMarker('Notes'), 'n1', 'n2', tabMarker('End'), 'e'])
    expect(deleteTab(['only'], 'tab-1')).toEqual({ error: 'A doc keeps at least one tab.' })
  })

  test('move cuts a whole tab and pastes it in place, naming an unnamed first tab', () => {
    const blocks = [tabMarker('A'), 'a', tabMarker('B'), 'b1', 'b2', tabMarker('C'), 'c']
    expect(names(run(blocks, moveTab(blocks, 'a', 2)))).toEqual(['B', 'C', 'A'])
    expect(run(blocks, moveTab(blocks, 'c', 0))).toEqual([tabMarker('C'), 'c', tabMarker('A'), 'a', tabMarker('B'), 'b1', 'b2'])
    expect(run(blocks, moveTab(blocks, 'b', 2))).toEqual([tabMarker('A'), 'a', tabMarker('C'), 'c', tabMarker('B'), 'b1', 'b2'])
    const change = moveTab(blocks, 'a', 1)
    expect('edits' in change && change.edits).toEqual([
      { index: 0, span: 2, before: `${tabMarker('A')}\n\na`, after: `${tabMarker('A')}\n\na`, moveTo: 3 },
    ])
    const unnamed = ['Intro', tabMarker('B'), 'b']
    expect(run(unnamed, moveTab(unnamed, 'b', 0))).toEqual([tabMarker('B'), 'b', tabMarker('Tab 1'), 'Intro'])
    expect(moveTab(blocks, 'a', 0)).toEqual({ edits: [], select: 'a' })
  })

  test('an edit whose source no longer matches is refused', () => {
    expect(applyBlockEdit(['a', 'b'], { index: 1, before: 'x', after: 'y' })).toBeNull()
    expect(applyBlockEdit(['a'], { index: 2, span: 0, before: '', after: 'y' })).toBeNull()
  })
})

test('the guide says what a tab line is, and offers no way to add one', () => {
  expect(DOC_GUIDE).toContain('[//]: # "tab: Launch notes"')
  expect(DOC_GUIDE).not.toContain('addTab')
})
