import { gunzip, gzip } from 'node:zlib'

/**
 * zlib's async whole-buffer calls, sized to finish in one pass.
 *
 * Node's and Bun's `gzip`/`gunzip` write their output in `chunkSize` pieces,
 * 16 KB by default, and every piece is one trip to the thread pool and back
 * through the event loop. On a busy server each trip waits for a loop turn:
 * a Cloud runner request decoding to 3 MB took ~190 turns, so web's chat
 * completions route spent 0.5-0.65 s in its gunzip on the slow requests
 * (2026-12-12, 43% of all runner-request preparation time) for ~7 ms of
 * work. With the output sized to the whole result it is one trip.
 */

/** zlib's default piece: a guess never makes a call slower than before. */
const MIN_CHUNK_BYTES = 16 * 1024
/** A larger output takes a few trips rather than one huge allocation. */
const MAX_CHUNK_BYTES = 16 * 1024 * 1024

function chunkSize(expectedBytes: number): number {
  return Math.min(
    Math.max(Math.ceil(expectedBytes), MIN_CHUNK_BYTES),
    MAX_CHUNK_BYTES,
  )
}

/**
 * A one-piece result is a view of that piece, so one that fills little of it
 * is copied out: a piece sized to a wrong guess (compressed size, or the
 * trailer of a multi-member gzip body) is never held past the call.
 */
function exact(result: Buffer<ArrayBuffer>): Buffer<ArrayBuffer> {
  return result.buffer.byteLength > 2 * result.byteLength + MIN_CHUNK_BYTES
    ? Buffer.from(result)
    : result
}

/**
 * The size a gzip body says it decodes to: the last member's ISIZE (RFC 1952
 * §2.3.1, the length mod 2^32). Only a hint for the piece size: zlib checks
 * it against the decoded length and refuses a body where it is wrong.
 */
function gzipTrailerSize(input: Uint8Array): number {
  if (input.byteLength < 18) return 0
  const at = input.byteLength - 4
  return (
    input[at]! +
    input[at + 1]! * 2 ** 8 +
    input[at + 2]! * 2 ** 16 +
    input[at + 3]! * 2 ** 24
  )
}

/** Deflate's largest possible expansion, per zlib's documentation (1032:1). */
const MAX_DEFLATE_RATIO = 1032

/**
 * The output piece for gunzipping `input`. The trailer is the sender's word,
 * so it is believed only up to what `input` could possibly decode to: a short
 * body cannot reserve a 16 MB piece. An honest trailer is never cut, since
 * gzip's own best ratio stays under deflate's limit.
 */
export function gunzipPieceBytes(
  input: Uint8Array,
  maxOutputLength: number,
): number {
  const expected = Math.min(
    gzipTrailerSize(input),
    input.byteLength * MAX_DEFLATE_RATIO,
    maxOutputLength,
  )
  // One byte over: a piece filled exactly makes zlib ask for another.
  return chunkSize(expected + 1)
}

/**
 * `gunzip` in one pass for an honest trailer. `maxOutputLength` is checked
 * after each piece, so inflation stops within one piece of it.
 */
export function gunzipOnePass(
  input: Uint8Array,
  options: { maxOutputLength: number },
): Promise<Buffer<ArrayBuffer>> {
  const { maxOutputLength } = options
  return new Promise((resolve, reject) => {
    gunzip(
      input,
      { maxOutputLength, chunkSize: gunzipPieceBytes(input, maxOutputLength) },
      (error, result) => {
        if (error) reject(error)
        else resolve(exact(result))
      },
    )
  })
}

/**
 * `gzip` in one pass: compressed JSON is smaller than its input, and bytes
 * that do not compress grow by a few bytes per 16 KB block, which the margin
 * covers.
 */
export function gzipOnePass(
  input: Uint8Array,
  options: { level: number },
): Promise<Buffer<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    gzip(
      input,
      { level: options.level, chunkSize: chunkSize(input.byteLength + 1024) },
      (error, result) => {
        if (error) reject(error)
        else resolve(exact(result))
      },
    )
  })
}
