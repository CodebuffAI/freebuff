import { expect, test } from 'bun:test'

import { StopSequenceHandler } from '../stop-sequence'

test('stops at the earliest sequence regardless of configuration order or chunking', () => {
  const text = 'answer<EARLY>hidden<LATE>tail'
  for (const stops of [
    ['<LATE>', '<EARLY>'],
    ['<EARLY>', '<LATE>'],
  ]) {
    for (let split = 0; split <= text.length; split++) {
      const handler = new StopSequenceHandler(stops)
      const first = handler.process(text.slice(0, split))
      const second = handler.process(text.slice(split))
      expect((first.text ?? '') + (second.text ?? '') + handler.flush()).toBe(
        'answer',
      )
      expect(second.endOfStream).toBe(true)
      expect(handler.process('more output')).toEqual({
        text: null,
        endOfStream: true,
      })
    }
  }
})
