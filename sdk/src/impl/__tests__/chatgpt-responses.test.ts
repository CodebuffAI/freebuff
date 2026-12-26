import { expect, test } from 'bun:test'

import { chatCompletionsStream } from '../chatgpt-responses'

test('cancelling a Responses conversion cancels its pending upstream read', async () => {
  let source!: ReadableStreamDefaultController<Uint8Array>
  let reading!: () => void
  const pendingRead = new Promise<void>((resolve) => {
    reading = resolve
  })
  const reasons: unknown[] = []
  let pulls = 0
  const upstream = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        source = controller
      },
      pull(controller) {
        if (pulls++ === 0) {
          controller.enqueue(
            new TextEncoder().encode(
              'data: {"type":"response.output_text.delta","delta":"hello"}\n\n',
            ),
          )
        } else {
          reading()
        }
      },
      cancel(reason) {
        reasons.push(reason)
      },
    },
    { highWaterMark: 0 },
  )
  const reader = chatCompletionsStream(upstream).getReader()
  try {
    const first = await reader.read()
    expect(new TextDecoder().decode(first.value)).toContain('"content":"hello"')
    await pendingRead
    const reason = new Error('consumer stopped')
    await reader.cancel(reason)
    expect(reasons).toHaveLength(1)
    expect(reasons[0]).toBe(reason)
    expect(upstream.locked).toBe(false)
    expect(await reader.read()).toEqual({ done: true, value: undefined })
  } finally {
    if (upstream.locked) source.close()
    reader.releaseLock()
  }
})
