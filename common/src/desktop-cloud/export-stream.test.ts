import { expect, test } from 'bun:test'

import {
  CLOUD_EXPORT_STREAM,
  readCloudExport,
  streamSlowExport,
} from './export-stream'
import { CLOUD_EXPORT_HEADERS } from './handback'

function pending<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

test('a slow export sends progress before the receipt and preserves binary data across arbitrary splits', async () => {
  const archive = new Uint8Array([31, 139, 0, 10, 255])
  const prepared = pending<Response>()
  const response = await streamSlowExport(prepared.promise, 2)
  const reader = response.body!.getReader()
  for (let i = 0; i < 2; i++)
    expect((await reader.read()).value).toEqual(new Uint8Array([10]))
  prepared.resolve(
    new Response(archive, {
      headers: {
        [CLOUD_EXPORT_HEADERS.runId]: 'current',
        [CLOUD_EXPORT_HEADERS.sha256]: 'f'.repeat(64),
        [CLOUD_EXPORT_HEADERS.bytes]: String(archive.length),
      },
    }),
  )
  const parts = []
  for (;;) {
    const chunk = await reader.read()
    if (chunk.done) break
    parts.push(chunk.value)
  }
  const bytes = Buffer.concat([Buffer.from('\n\n'), ...parts])
  // A packet can end inside the JSON, and the next one can include gzip bytes.
  const packets = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.subarray(0, 9))
      controller.enqueue(bytes.subarray(9))
      controller.close()
    },
  })
  const decoded = await readCloudExport(new Response(packets, response))
  expect(decoded.headers.get(CLOUD_EXPORT_HEADERS.runId)).toBe('current')
  expect(decoded.headers.get(CLOUD_EXPORT_HEADERS.sha256)).toBe('f'.repeat(64))
  expect(decoded.headers.get(CLOUD_EXPORT_HEADERS.bytes)).toBe(
    String(archive.length),
  )
  expect(new Uint8Array(await decoded.arrayBuffer())).toEqual(archive)
})

test('a late refusal retains the status and body, and a fast response stays unframed', async () => {
  const error = Response.json({ error: 'busy' }, { status: 409 })
  const fast = await streamSlowExport(Promise.resolve(error))
  expect(await readCloudExport(fast)).toBe(error)
  const prepared = pending<Response>()
  const slow = await streamSlowExport(prepared.promise, 2)
  prepared.resolve(error)
  const refusal = await readCloudExport(slow)
  expect(refusal.status).toBe(409)
  expect(await refusal.json()).toEqual({ error: 'busy' })
})

test('cancelling while waiting releases the eventual archive without consuming it', async () => {
  const prepared = pending<Response>()
  const response = await streamSlowExport(prepared.promise, 2)
  const reader = response.body!.getReader()
  await reader.read()
  await reader.cancel()
  const released = pending<boolean>()
  prepared.resolve(
    new Response(
      new ReadableStream({
        cancel() {
          released.resolve(true)
        },
      }),
    ),
  )
  expect(await released.promise).toBe(true)
})

test('invalid, truncated or unbounded receipts cannot turn a 202 into an archive', async () => {
  for (const prefix of ['\n{}\n', '\n{"ok":true', 'x'.repeat(4097)]) {
    const response = new Response(prefix, {
      status: 202,
      headers: { 'content-type': CLOUD_EXPORT_STREAM },
    })
    await expect(readCloudExport(response)).rejects.toThrow()
  }
})
