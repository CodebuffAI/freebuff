import { describe, expect, test } from 'bun:test'

import { buildMessageTree } from '../message-tree-utils'

import type { ChatMessage } from '../../types/chat'

const createMessage = (
  id: string,
  onParentIdRead: () => void,
  content = 'hello',
): ChatMessage => ({
  id,
  variant: 'ai',
  content,
  timestamp: '2026-01-01T00:00:00.000Z',
  get parentId() {
    onParentIdRead()
    return undefined
  },
})

const msg = (
  id: string,
  overrides: Partial<ChatMessage> = {},
): ChatMessage => ({
  id,
  variant: 'ai',
  content: 'hello',
  timestamp: '2026-01-01T00:00:00.000Z',
  ...overrides,
})

const hidden = (id: string): ChatMessage =>
  msg(id, {
    content: '',
    blocks: [{ type: 'sponsored-proposal' }] as ChatMessage['blocks'],
  })

const expectSameTree = (
  actual: ReturnType<typeof buildMessageTree>,
  expected: ReturnType<typeof buildMessageTree>,
) => {
  expect(actual.topLevelMessages).toHaveLength(expected.topLevelMessages.length)
  expected.topLevelMessages.forEach((message, index) => {
    expect(actual.topLevelMessages[index]).toBe(message)
  })
  expect([...actual.tree.keys()].sort()).toEqual(
    [...expected.tree.keys()].sort(),
  )
  for (const [parentId, children] of expected.tree) {
    const actualChildren = actual.tree.get(parentId) ?? []
    expect(actualChildren).toHaveLength(children.length)
    children.forEach((message, index) => {
      expect(actualChildren[index]).toBe(message)
    })
  }
}

describe('buildMessageTree', () => {
  test('updating one message does not walk the rest of a large transcript', () => {
    let parentIdReads = 0
    const messages = Array.from({ length: 3000 }, (_, index) =>
      createMessage(`message-${index}`, () => {
        parentIdReads += 1
      }),
    )

    const first = buildMessageTree(messages)
    const fullBuildReads = parentIdReads
    expect(fullBuildReads).toBeGreaterThanOrEqual(messages.length)

    const updated = [
      ...messages.slice(0, -1),
      createMessage(
        'message-2999',
        () => {
          parentIdReads += 1
        },
        'updated',
      ),
    ]

    parentIdReads = 0
    const next = buildMessageTree(updated, first)

    expect(next.topLevelMessages).toHaveLength(messages.length)
    expect(next.topLevelMessages.at(-1)?.content).toBe('updated')
    expect(parentIdReads).toBeLessThan(fullBuildReads / 10)
  })

  test('matches a full rebuild for duplicate references and edge cases', () => {
    const A = msg('A')
    const B = msg('B')
    const C = msg('C')
    const X = msg('X', { parentId: 'A' })
    const Y = msg('Y', { parentId: 'A' })
    const Z = msg('Z', { parentId: 'A' })

    const cases: Array<{
      initial: ChatMessage[]
      updates: ChatMessage[][]
    }> = [
      {
        initial: [A, B, A],
        updates: [
          [A, B],
          [A, B, C, A],
        ],
      },
      {
        initial: [A, X, Y, X],
        updates: [
          [A, X, Y],
          [A, X, Y, Z, X],
          [A, Y, X],
          [A, X, Y, X],
        ],
      },
      {
        initial: [A, B, C],
        updates: [
          [B, C],
          [B, A, C],
          [B, A, C, A],
          [B, C, A],
          [C, A],
          [C],
          [],
          [A],
          [A, B],
          [C, A, B],
        ],
      },
      {
        initial: [A, B, X],
        updates: [[A, B, msg('X', { parentId: 'B' })]],
      },
      {
        initial: [A, hidden('hidden-1'), B],
        updates: [
          [A, hidden('hidden-2'), B],
          [A, B],
          [hidden('hidden-3'), A, B],
          [A, B, hidden('hidden-4')],
        ],
      },
      {
        initial: [],
        updates: [[A], [msg('A', { content: 'updated' })], [], [A]],
      },
    ]

    for (const { initial, updates } of cases) {
      let snapshot = buildMessageTree(initial)
      expectSameTree(snapshot, buildMessageTree(initial))
      for (const next of updates) {
        snapshot = buildMessageTree(next, snapshot)
        expectSameTree(snapshot, buildMessageTree(next))
      }
    }
  })

  test('preserves tree identity when a full replacement has no child messages', () => {
    const A = msg('A')
    const B = msg('B')
    const C = msg('C')
    const first = buildMessageTree([A, B, C])
    const next = buildMessageTree([msg('A2'), B, msg('C2')], first)

    expect(next.tree).toBe(first.tree)
    expect(next.topLevelMessages.map((message) => message.id)).toEqual([
      'A2',
      'B',
      'C2',
    ])
  })

  test('skips holes in sparse message arrays', () => {
    const A = msg('A')
    const B = msg('B')
    const C = msg('C')

    const sparse: ChatMessage[] = new Array(3)
    sparse[0] = A
    sparse[2] = B
    const full = buildMessageTree(sparse)
    expect(full.topLevelMessages).toEqual([A, B])
    expect(full.tree.size).toBe(0)

    const filled: ChatMessage[] = new Array(3)
    filled[0] = A
    filled[1] = C
    filled[2] = B
    const incremental = buildMessageTree(filled, full)
    expectSameTree(incremental, buildMessageTree(filled))
    expect(incremental.topLevelMessages.map((message) => message.id)).toEqual([
      'A',
      'C',
      'B',
    ])

    const withHoleInSuffix: ChatMessage[] = new Array(4)
    withHoleInSuffix[0] = A
    withHoleInSuffix[1] = B
    withHoleInSuffix[3] = C
    const inserted: ChatMessage[] = new Array(5)
    inserted[0] = A
    inserted[1] = msg('D')
    inserted[2] = B
    inserted[4] = C
    const afterInsert = buildMessageTree(
      inserted,
      buildMessageTree(withHoleInSuffix),
    )
    expectSameTree(afterInsert, buildMessageTree(inserted))
    expect(afterInsert.topLevelMessages.map((message) => message.id)).toEqual([
      'A',
      'D',
      'B',
      'C',
    ])
  })
})
