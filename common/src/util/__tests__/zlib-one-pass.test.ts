import { describe, expect, it } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { gunzipSync, gzipSync } from 'node:zlib'

import { gunzipOnePass, gzipOnePass } from '../zlib-one-pass'

// JSON-like text with incompressible base64 runs, as a Cloud request body.
function body(bytes: number): Buffer {
  const parts: string[] = []
  let size = 0
  for (let i = 0; size < bytes; i++) {
    const part =
      i % 3 === 0
        ? randomBytes(4096).toString('base64')
        : `{"role":"user","content":"step ${i} changed src/foo.ts"},`
    parts.push(part)
    size += part.length
  }
  return Buffer.from(parts.join('').slice(0, bytes))
}

const MAX = 64 * 1024 * 1024

describe('gunzipOnePass', () => {
  it('decodes bodies of every size exactly, past one piece too', async () => {
    for (const size of [0, 100, 300_000, 3_000_000, 20_000_000]) {
      const raw = body(size)
      const decoded = await gunzipOnePass(gzipSync(raw), {
        maxOutputLength: MAX,
      })
      expect(decoded.equals(raw)).toBe(true)
    }
  })

  it('refuses a body whose trailer misstates its size', async () => {
    const raw = body(100_000)
    for (const claimed of [0, 50_000, 16 * 1024 * 1024]) {
      const wire = gzipSync(raw)
      wire.writeUInt32LE(claimed, wire.byteLength - 4)
      await expect(
        gunzipOnePass(wire, { maxOutputLength: MAX }),
      ).rejects.toThrow()
    }
  })

  it('refuses past maxOutputLength', async () => {
    const bomb = gzipSync(Buffer.alloc(8 * 1024 * 1024))
    await expect(
      gunzipOnePass(bomb, { maxOutputLength: 1024 * 1024 }),
    ).rejects.toMatchObject({ code: 'ERR_BUFFER_TOO_LARGE' })
  })
})

describe('gzipOnePass', () => {
  it('round-trips bodies of every size', async () => {
    const text = Buffer.from('{"role":"user","content":"ok"},'.repeat(100_000))
    for (const raw of [body(2_000), body(3_000_000), body(20_000_000), text]) {
      const wire = await gzipOnePass(raw, { level: 6 })
      expect(gunzipSync(wire).equals(raw)).toBe(true)
    }
  })
})
