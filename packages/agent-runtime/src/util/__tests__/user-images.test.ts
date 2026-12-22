import { expect, test } from 'bun:test'

import { userMessage } from '@codebuff/common/util/messages'

import { capUserImageHistory } from '../user-images'

import type { Message } from '@codebuff/common/types/messages/codebuff-message'

test('a text follow-up sheds oversized user image history without changing the original uploads', () => {
  // The incident had 57 user images. Share one string so the test need not allocate 85 MiB.
  const photo = {
    type: 'image' as const,
    image: 'a'.repeat(1_600_000),
    mediaType: 'image/jpeg',
  }
  const text = { type: 'text' as const, text: 'Compare these pages' }
  const pdf = {
    type: 'file' as const,
    mediaType: 'application/pdf',
    data: 'pdf',
  }
  const first = userMessage({
    content: [text, photo, pdf],
    tags: ['USER_PROMPT'],
  })
  const latest = userMessage([photo, photo, photo, photo, photo, photo])
  const history: Message[] = [
    first,
    ...Array.from({ length: 50 }, () => userMessage(photo)),
    latest,
  ]
  const followUp = userMessage('What changed?')
  const trimmed = capUserImageHistory(history, [followUp])
  expect(trimmed.at(-1)).toBe(latest)
  expect(
    trimmed
      .slice(0, -1)
      .every((m) => m.content.every((p) => p.type !== 'image')),
  ).toBe(true)
  expect(trimmed[0]).toEqual({
    ...first,
    content: [text, expect.objectContaining({ type: 'text' }), pdf],
  })
  expect(trimmed[1]?.content).toHaveLength(1)
  expect(first.content[1]).toBe(photo)
  expect(capUserImageHistory(trimmed, [followUp])).toBe(trimmed)

  // Two six-photo messages exceed the byte budget even before the image count is high.
  const next = userMessage([photo, photo, photo, photo, photo, photo])
  const withNewUpload = capUserImageHistory(trimmed, [next])
  expect(withNewUpload.at(-1)?.content.every((p) => p.type === 'text')).toBe(
    true,
  )
  expect(next.content.filter((p) => p.type === 'image')).toHaveLength(6)
})
