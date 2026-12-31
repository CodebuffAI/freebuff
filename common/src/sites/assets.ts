import { createHash } from 'node:crypto'

/**
 * Static asset limits of a Sites deployment. A deploy names its files by
 * SHA-256 and size; only the files hosting lacks are uploaded, in requests of
 * at most SITE_UPLOAD_CHUNK_BYTES, before the deploy itself
 * (docs/freebuff-sites-backend.md, "Deployment payload").
 *
 * The count and per-file size are Cloudflare's own limits for one Worker
 * version's static assets on Workers Free (20,000 files, 25 MiB each).
 */
export const SITE_MAX_ASSETS = 20_000
export const SITE_MAX_ASSET_BYTES = 25 * 1024 * 1024
/** Worker modules, private cache records and inline files, decoded, in one deploy body. */
export const SITE_MAX_INLINE_BYTES = 32 * 1024 * 1024
/** Bound the work a small compressed upload can ask of the Sites API. */
export const SITE_UPLOAD_MAX_EXPANSION = 32
/** Whole pages and scripts the server can require in the inline body. */
export const SITE_MAX_INLINE_CONTENT_BYTES = 8 * 1024 * 1024
/** Worker modules after gzip: Cloudflare's Worker size limit. */
export const SITE_MAX_COMPRESSED_MODULE_BYTES = 10 * 1024 * 1024
/** Decoded bytes in one upload request; one file of SITE_MAX_ASSET_BYTES always fits. */
export const SITE_UPLOAD_CHUNK_BYTES = SITE_MAX_ASSET_BYTES
/** Target for one file read. A larger file is read on its own. */
export const SITE_UPLOAD_TARGET_BYTES = 16 * 1024 * 1024
/** Prefer smaller requests when the last MiB would not save a session. */
const PREFERRED_UPLOAD_BYTES = 24 * 1024 * 1024
export const SITE_UPLOAD_CHUNK_FILES = 1_000
/**
 * UTF-8 bytes of paths in one upload request. Cloud reads a request's files
 * with one VM command that carries their paths, and Linux caps one argument
 * at 128 KiB.
 */
export const SITE_UPLOAD_CHUNK_PATH_BYTES = 32 * 1024

export const SITE_TOO_MANY_FILES_MESSAGE =
  'A site may contain at most 20,000 files.'
export const SITE_FILE_TOO_LARGE_MESSAGE =
  'Each site file may be at most 25 MiB.'
export const siteFileTooLargeMessage = (path: string) =>
  `Each site file may be at most 25 MiB: ${path}`
export const SITE_INLINE_TOO_LARGE_MESSAGE =
  'Worker code and Next.js cache files may total at most 32 MiB.'
export const SITE_WORKER_TOO_LARGE_MESSAGE =
  'Worker code may be at most 10 MiB compressed.'
export const SITE_FILE_CHANGED_MESSAGE =
  'Site file changed during upload. Rebuild and retry.'

/** One static file of a deployment, by content. */
export type SiteAssetEntry = { path: string; hash: string; size: number }

export const sha256Hex = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex')

/**
 * Asset rules Cloudflare reads as configuration, never as served files. They
 * always travel inline with the deploy.
 */
export const SITE_ASSET_CONFIG_PATHS = ['/_headers', '/_redirects'] as const
export const isSiteAssetConfig = (path: string) =>
  (SITE_ASSET_CONFIG_PATHS as readonly string[]).includes(path)

/**
 * Groups files into reads in their order. Each read holds at
 * most SITE_UPLOAD_CHUNK_FILES files and SITE_UPLOAD_CHUNK_PATH_BYTES of
 * paths, and SITE_UPLOAD_TARGET_BYTES decoded unless one file alone is larger.
 */
export function siteUploadChunks<T extends { path: string; size: number }>(
  files: readonly T[],
): T[][] {
  const chunks: T[][] = []
  let chunk: T[] = []
  let bytes = 0
  let pathBytes = 0
  for (const file of files) {
    const length = Buffer.byteLength(file.path, 'utf8')
    if (
      chunk.length &&
      (chunk.length >= SITE_UPLOAD_CHUNK_FILES ||
        bytes + file.size > SITE_UPLOAD_TARGET_BYTES ||
        pathBytes + length > SITE_UPLOAD_CHUNK_PATH_BYTES)
    ) {
      chunks.push(chunk)
      chunk = []
      bytes = 0
      pathBytes = 0
    }
    chunk.push(file)
    bytes += file.size
    pathBytes += length
  }
  if (chunk.length) chunks.push(chunk)
  return chunks
}

function smallestFirst<T extends { size: number }>(items: readonly T[]) {
  return [...items].sort((a, b) => a.size - b.size)
}

// Take items from either end of an ascending list, filling the space
// around the largest remaining item with smaller ones.
// The caller checks the count and path budgets before accepting this order.
function packSorted<T extends { size: number }>(
  bySize: readonly T[],
  limit: number,
): T[] {
  const packed: T[] = []
  let low = 0
  let high = bySize.length - 1
  while (low <= high) {
    const largest = bySize[high--]!
    packed.push(largest)
    let room = limit - largest.size
    while (low <= high && bySize[low]!.size <= room) {
      const next = bySize[high]!.size <= room ? bySize[high--]! : bySize[low++]!
      packed.push(next)
      room -= next.size
    }
  }
  return packed
}

// Best fit decreasing: put each file into the fullest read with room.
// This only proposes an order. siteUploadChunks still applies the count,
// byte and path limits before we compare the cost of the two plans.
function bestFitOrder<T extends { size: number }>(ascending: readonly T[]) {
  const reads: { room: number; files: T[] }[] = []
  // Keep the worst case of 256 files each needing its own read. Hundreds
  // of thumbnails can fit within the same budget when reads are shared.
  let comparisonsLeft = (256 * 255) / 2
  for (let i = ascending.length - 1; i >= 0; i--) {
    if (reads.length > comparisonsLeft) return undefined
    comparisonsLeft -= reads.length
    const file = ascending[i]!
    let best: (typeof reads)[number] | undefined
    for (const read of reads) {
      if (read.room >= file.size && (!best || read.room < best.room))
        best = read
    }
    if (!best) {
      best = { room: SITE_UPLOAD_TARGET_BYTES, files: [] }
      reads.push(best)
    }
    best.files.push(file)
    best.room -= file.size
  }
  return reads.flatMap((read) => read.files)
}

function readCount(uploads: { path: string; size: number }[][]) {
  return uploads.reduce(
    (sum, upload) => sum + siteUploadChunks(upload).length,
    0,
  )
}

// Combine whole reads first. When a large read separates two that fit
// together, try packing the reads by size too.
function uploadsForReads<T extends { path: string; size: number }>(
  reads: T[][],
  minimum: number,
): T[][] {
  const groups = reads.map((read) => ({
    files: read,
    size: read.reduce((sum, file) => sum + file.size, 0),
    paths: read.reduce((sum, file) => sum + Buffer.byteLength(file.path), 0),
  }))
  const plan = (limit: number) => {
    const adjacent = combineReads(groups, limit)
    // If all reads could fit together, the first pass would already do it.
    if (adjacent.length < 3) return adjacent
    const packed = combineReads(packSorted(smallestFirst(groups), limit), limit)
    return packed.length < adjacent.length ? packed : adjacent
  }
  const preferred = plan(PREFERRED_UPLOAD_BYTES)
  if (preferred.length <= minimum) return preferred

  // At 25 MiB, base64 plus 1,000 files and 32 KiB of paths still fits
  // the 36 MiB JSON cap. Don't trade an upload for extra VM commands.
  const full = plan(SITE_UPLOAD_CHUNK_BYTES)
  return full.length < preferred.length &&
    readCount(full) <= readCount(preferred)
    ? full
    : preferred
}

/**
 * Each missing-file upload opens a separate hosting session. Only the
 * staging order is flexible. Keep the manifest and inline reads unchanged.
 */
export function siteMissingAssetChunks<
  T extends { path: string; size: number },
>(files: readonly T[]): T[][] {
  const ordered = siteUploadChunks(files)
  if (ordered.length < 2) return ordered
  let total = 0
  let paths = 0
  let large = 0
  for (const file of files) {
    total += file.size
    paths += Buffer.byteLength(file.path)
    // Two files larger than half the upload limit can never share a request.
    if (file.size > SITE_UPLOAD_CHUNK_BYTES / 2) large++
  }
  const byCountOrPath = Math.max(
    files.length / SITE_UPLOAD_CHUNK_FILES,
    paths / SITE_UPLOAD_CHUNK_PATH_BYTES,
  )
  const minimum = Math.ceil(
    Math.max(byCountOrPath, total / SITE_UPLOAD_CHUNK_BYTES, large),
  )
  if (ordered.length <= minimum) return ordered
  const ascending = ordered.length >= 3 ? smallestFirst(files) : undefined
  const packed =
    ascending &&
    siteUploadChunks(packSorted(ascending, SITE_UPLOAD_TARGET_BYTES))
  const reads = packed && packed.length < ordered.length ? packed : ordered
  let best = uploadsForReads(reads, minimum)
  if (best.length <= minimum) return best

  // Thousands of tiny files can fill the count or path budget while
  // larger files fill separate reads by bytes. Estimate the read count
  // and distribute large files across those reads, then check all three
  // limits again. Each resulting read is one upload, so beating the
  // existing upload count also saves VM commands.
  const stride = Math.ceil(
    Math.max(byCountOrPath, total / SITE_UPLOAD_TARGET_BYTES),
  )
  if (byCountOrPath > 1 && stride < best.length) {
    const sorted = [...files].sort((a, b) => b.size - a.size)
    const spread: T[] = []
    for (let i = 0; i < stride; i++) {
      for (let j = i; j < sorted.length; j += stride) spread.push(sorted[j]!)
    }
    const balanced = siteUploadChunks(spread)
    if (balanced.length < best.length) best = balanced
  }

  // Filling reads around the largest files can leave many reads too
  // large to pair. Reuse the sorted files to try the smallest first.
  // Compare the actual VM commands after combining reads in each order.
  const consider = (candidate: T[][]) => {
    const alternative = uploadsForReads(candidate, minimum)
    if (
      alternative.length < best.length &&
      readCount(alternative) <= readCount(best)
    )
      best = alternative
  }
  if (best.length > minimum && packed?.length === ordered.length)
    consider(packed)
  if (best.length > minimum && ascending) consider(siteUploadChunks(ascending))
  if (best.length > minimum && ascending) {
    const order = bestFitOrder(ascending)
    if (order) consider(siteUploadChunks(order))
  }
  // Two full 16 MiB reads cannot share a 25 MiB upload. Try grouping
  // files in pairs of half an upload before applying the usual read limits.
  if (best.length > minimum && ascending) {
    const paired = packSorted(ascending, SITE_UPLOAD_CHUNK_BYTES / 2)
    consider(siteUploadChunks(paired))
  }
  return best
}

function combineReads<T>(
  reads: readonly { files: T[]; size: number; paths: number }[],
  limit: number,
): T[][] {
  const uploads: T[][] = []
  let bytes = 0
  let pathBytes = 0
  for (const { files, size, paths } of reads) {
    const last = uploads.at(-1)
    if (
      last &&
      bytes + size <= limit &&
      last.length + files.length <= SITE_UPLOAD_CHUNK_FILES &&
      pathBytes + paths <= SITE_UPLOAD_CHUNK_PATH_BYTES
    ) {
      last.push(...files)
      bytes += size
      pathBytes += paths
    } else {
      uploads.push([...files])
      bytes = size
      pathBytes = paths
    }
  }
  return uploads
}
