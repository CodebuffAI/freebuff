import { describe, expect, test } from 'bun:test'

import { cloudQuestionAnswerSchema } from './questions'
import { CLOUD_PROMPT_MAX_CHARS } from './runtime-move'

const accepts = (...answers: string[]) =>
  cloudQuestionAnswerSchema.safeParse({ skipped: false, answers: answers.map((answer) => [answer]) }).success

describe('cloudQuestionAnswerSchema', () => {
  test('takes a pasted answer as long as a message', () => {
    expect(accepts('a'.repeat(10_001))).toBe(true)
    expect(accepts('a'.repeat(CLOUD_PROMPT_MAX_CHARS))).toBe(true)
  })

  test('refuses answers that together pass what a message holds', () => {
    expect(accepts('a'.repeat(CLOUD_PROMPT_MAX_CHARS), 'b')).toBe(false)
  })
})
