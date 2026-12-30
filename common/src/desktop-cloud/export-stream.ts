import { z } from 'zod/v4'

import { CLOUD_EXPORT_HEADERS as headers } from './handback'

// Only clients that request this type can receive it. While the VM prepares the
// archive, each LF keeps the connection open. The first nonempty line carries
// the final status and receipt. Everything after its LF is the original body.
export const CLOUD_EXPORT_STREAM = 'application/vnd.freebuff.export-stream.v1'

const receipt = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    status: z.literal(200),
    runId: z.string().max(120),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    bytes: z.string().regex(/^[1-9][0-9]{0,15}$/),
  }),
  z.object({
    ok: z.literal(false),
    status: z.number().int().min(400).max(599),
  }),
])

/** Preserve the ordinary HTTP response for fast exports, including refusals. */
export async function streamSlowExport(
  result: Promise<Response>,
  intervalMs = 15_000,
): Promise<Response> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const wait = () =>
    Promise.race([
      result,
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), intervalMs)
      }),
    ]).finally(() => clearTimeout(timer))
  const ready = await wait()
  if (ready) return ready

  const pulse = new Uint8Array([10])
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let cancelled = false
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(pulse)
    },
    async pull(controller) {
      if (!reader) {
        const response = await wait()
        if (cancelled) return
        if (!response) return controller.enqueue(pulse)
        if (!response.body)
          throw new Error('Missing Cloud export response body')
        reader = response.body.getReader()
        const { status, ok } = response
        const line = ok
          ? {
              ok,
              status,
              runId: response.headers.get(headers.runId),
              sha256: response.headers.get(headers.sha256),
              bytes: response.headers.get(headers.bytes),
            }
          : { ok, status }
        controller.enqueue(
          new TextEncoder().encode(JSON.stringify(line) + '\n'),
        )
        return
      }
      const chunk = await reader.read()
      if (cancelled) return
      if (chunk.done) controller.close()
      else controller.enqueue(chunk.value)
    },
    async cancel(reason) {
      cancelled = true
      clearTimeout(timer)
      if (reader) {
        await reader.cancel(reason)
        return
      }
      // The client can leave before the VM is ready. Release the eventual
      // archive and its I/O fence even when no one ever reads the first byte.
      void result
        .then((response) => response.body?.cancel(reason))
        .catch(() => {})
    },
  })
  return new Response(body, {
    status: 202,
    headers: {
      'Content-Type': CLOUD_EXPORT_STREAM,
      'Cache-Control': 'private, no-store, no-transform',
    },
  })
}

/** Read only the prefix. Network chunks can split the receipt or contain the
 * first archive bytes alongside it. The normal size and hash checks still run. */
export async function readCloudExport(response: Response): Promise<Response> {
  if (
    response.status !== 202 ||
    response.headers.get('content-type') !== CLOUD_EXPORT_STREAM
  )
    return response
  if (!response.body) throw new Error('Missing Cloud export stream')
  const reader = response.body.getReader()
  const prefix = new Uint8Array(4096)
  let used = 0
  try {
    for (;;) {
      const chunk = await reader.read()
      if (chunk.done) throw new Error('Cloud export ended before the receipt')
      const data = chunk.value
      for (let i = 0; i < data.length; i++) {
        if (used === prefix.length)
          throw new Error('Cloud export receipt too large')
        if (data[i] !== 10) {
          prefix[used++] = data[i]!
          continue
        }
        if (!used) continue
        let meta: z.infer<typeof receipt>
        try {
          meta = receipt.parse(
            JSON.parse(new TextDecoder().decode(prefix.subarray(0, used))),
          )
        } catch {
          throw new Error('Invalid Cloud export receipt')
        }
        const result = new Headers()
        if (meta.ok) {
          result.set(headers.runId, meta.runId)
          result.set(headers.sha256, meta.sha256)
          result.set(headers.bytes, meta.bytes)
        }
        const first = data.subarray(i + 1)
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            if (first.length) controller.enqueue(first)
          },
          async pull(controller) {
            const next = await reader.read()
            if (next.done) controller.close()
            else controller.enqueue(next.value)
          },
          cancel(reason) {
            return reader.cancel(reason)
          },
        })
        return new Response(body, { status: meta.status, headers: result })
      }
    }
  } catch (error) {
    await reader.cancel(error).catch(() => {})
    throw error
  }
}
