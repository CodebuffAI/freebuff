import { afterEach, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
  SITE_INLINE_TOO_LARGE_MESSAGE,
  SITE_MAX_INLINE_BYTES,
  SITE_UPLOAD_CHUNK_FILES,
  SITE_UPLOAD_CHUNK_PATH_BYTES,
  SITE_UPLOAD_TARGET_BYTES,
  siteMissingAssetChunks,
  siteUploadChunks,
} from '../assets'
import { siteRequestTimeoutMs, SitesClient } from '../client'
import { bundleSiteFiles } from '../local-files'

const MiB = 1024 * 1024
const siteId = 'fb44f955-0d10-4f7c-9415-b378c9a5c67c'
const roots: string[] = []
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  )
})
const sha256 = (bytes: Buffer) =>
  createHash('sha256').update(bytes).digest('hex')

/** A site whose public files are `files` (path → bytes). */
async function site(files: Record<string, Buffer>) {
  const root = await mkdtemp(join(tmpdir(), 'site-assets-'))
  roots.push(root)
  await writeFile(join(root, 'worker.js'), 'export default {}')
  await writeFile(
    join(root, 'manifest.json'),
    JSON.stringify({
      entrypoint: 'worker.js',
      compatibilityDate: '2026-10-01',
      modules: [{ name: 'worker.js', type: 'esm', path: 'worker.js' }],
      assetsDirectory: 'public',
    }),
  )
  for (const [path, bytes] of Object.entries(files)) {
    await mkdir(join(root, 'public', path, '..'), { recursive: true })
    await writeFile(join(root, 'public', path), bytes)
  }
  return root
}

type Call = { path: string; body: any; key: string | null }
function hosting(
  answer: (call: Call) => Response | Promise<Response> = () =>
    Response.json({ operation: { id: 'receipt', state: 'succeeded' } }),
) {
  const calls: Call[] = []
  const client = new SitesClient({
    getToken: () => 'token',
    host: 'https://sites.test',
    originApp: 'desktop',
    fetcher: async (url, init) => {
      const call = {
        path: url.replace(
          `https://sites.test/api/v1/sites/${siteId}/environments/preview`,
          '',
        ),
        body: JSON.parse(String(init.body)),
        key: new Headers(init.headers).get('Idempotency-Key'),
      }
      calls.push(call)
      return answer(call)
    },
  })
  const deploy = (root: string, mode = 'build') =>
    client.runToolWithContext(
      'sites_deploy',
      {
        siteId,
        environment: 'preview',
        requestId: 'request-1234',
        manifestPath: 'manifest.json',
      },
      root,
      mode,
    )
  return { calls, deploy }
}

test('the bundle lists static files by hash and size, and carries asset rules inline', async () => {
  const root = await site({
    'index.html': Buffer.from('<title>Home</title>'),
    _headers: Buffer.from('/*\n  X-Frame-Options: DENY\n'),
  })
  const { deployment, assetsDirectory } = await bundleSiteFiles(
    root,
    'manifest.json',
  )
  expect(assetsDirectory).toBe('public')
  expect(deployment.assets).toEqual([
    {
      path: '/_headers',
      contentBase64: Buffer.from('/*\n  X-Frame-Options: DENY\n').toString(
        'base64',
      ),
    },
    {
      path: '/index.html',
      hash: sha256(Buffer.from('<title>Home</title>')),
      size: 19,
    },
  ])
})

test('large deploys get the upload deadline even when the whole site travels inline', () => {
  const path = '/site/environments/production'
  const body = 'a'.repeat(MiB)
  const deploy = path + '/deployments'
  expect(siteRequestTimeoutMs(deploy, 'POST', body)).toBe(300_000)
  expect(siteRequestTimeoutMs(deploy, 'POST', body.slice(1))).toBe(120_000)
  expect(siteRequestTimeoutMs(path + '/assets/upload', 'POST', '{}')).toBe(
    300_000,
  )
  expect(siteRequestTimeoutMs(path + '/assets', 'POST', body)).toBe(120_000)
})

test('a small site is still sent whole, in one deploy request', async () => {
  const root = await site({ 'index.html': Buffer.from('<h1>hi</h1>') })
  const { calls, deploy } = hosting()
  expect(JSON.stringify(await deploy(root))).toContain('receipt')
  expect(calls.map((call) => call.path)).toEqual(['/deployments'])
  expect(calls[0].body.assets).toEqual([
    {
      path: '/index.html',
      contentBase64: Buffer.from('<h1>hi</h1>').toString('base64'),
    },
  ])
})

test('a small asset can go by hash when the Worker and required inline files fill the deploy body', async () => {
  const html = Buffer.from('<title>Home</title>')
  const headers = Buffer.from('/*\n  X-Frame-Options: DENY\n')
  const binary = Buffer.from([42])
  const root = await site({
    'index.html': html,
    _headers: headers,
    'data.bin': binary,
  })
  const worker = join(root, 'worker.js')
  const capacity = SITE_MAX_INLINE_BYTES - headers.length - html.length
  await truncate(worker, capacity)
  const { deploy, calls } = hosting(({ path }) =>
    path === '/assets'
      ? Response.json({ missing: [], inline: ['/index.html'] })
      : Response.json({ operation: { id: 'receipt', state: 'succeeded' } }),
  )
  await deploy(root)
  const body = calls.find((call) => call.path === '/deployments')!.body
  expect(body.assets).toContainEqual({
    path: '/data.bin',
    hash: sha256(binary),
    size: binary.length,
  })
  expect(body.assets).toContainEqual({
    path: '/index.html',
    hash: sha256(html),
    size: html.length,
    contentBase64: html.toString('base64'),
  })
  expect(body.assets).toContainEqual({
    path: '/_headers',
    contentBase64: headers.toString('base64'),
  })

  // The page required by content review can never be dropped to make room.
  await truncate(worker, capacity + 1)
  expect(await deploy(root)).toEqual({
    error: 'invalid_site_request',
    message: SITE_INLINE_TOO_LARGE_MESSAGE,
  })
})

test('a large site uploads only the files hosting lacks, then deploys by hash with the inline files the server named', async () => {
  const big = (fill: string) => Buffer.alloc(6 * MiB, fill)
  const files = {
    'index.html': Buffer.from('<title>Home</title>'),
    'a.bin': big('a'),
    'b.bin': big('b'),
    'c.bin': big('c'),
    'kept.bin': big('k'),
  }
  const root = await site(files)
  const { calls, deploy } = hosting((call) => {
    if (call.path === '/assets')
      return Response.json({
        missing: ['/a.bin', '/b.bin', '/c.bin'],
        inline: ['/index.html'],
      })
    if (call.path === '/assets/upload')
      return Response.json({ uploaded: call.body.files.length })
    return Response.json({ operation: { id: 'receipt', state: 'succeeded' } })
  })
  expect(JSON.stringify(await deploy(root))).toContain('receipt')
  expect(calls.map((call) => call.path)).toEqual([
    '/assets',
    // All three files travel together, including the second read's bytes.
    '/assets/upload',
    '/deployments',
  ])
  // The check names every file by hash and sends no bytes.
  expect(calls[0].body.assets).toHaveLength(5)
  expect(JSON.stringify(calls[0].body)).not.toContain('contentBase64')
  const uploaded = calls
    .filter((call) => call.path === '/assets/upload')
    .flatMap((call) => call.body.files)
  expect(uploaded.map((file: { path: string }) => file.path)).toEqual([
    '/a.bin',
    '/b.bin',
    '/c.bin',
  ])
  expect(Buffer.from(uploaded[2].contentBase64, 'base64')).toEqual(
    files['c.bin'],
  )
  // Neither the check nor an upload is an operation.
  expect(calls.slice(0, -1).every((call) => call.key === null)).toBe(true)
  const deployment = calls.at(-1)!
  // The deploy's key carries the body's fingerprint (see scopedIdempotencyKey).
  expect(deployment.key).toMatch(/^request-1234-[0-9a-f]{12}$/)
  const assets = Object.fromEntries(
    deployment.body.assets.map((asset: { path: string }) => [
      asset.path,
      asset,
    ]),
  )
  expect(assets['/index.html']).toEqual({
    path: '/index.html',
    hash: sha256(files['index.html']),
    size: files['index.html'].length,
    contentBase64: files['index.html'].toString('base64'),
  })
  expect(assets['/kept.bin']).toEqual({
    path: '/kept.bin',
    hash: sha256(files['kept.bin']),
    size: 6 * MiB,
  })
})

test('a file that changes after it was hashed is not uploaded', async () => {
  const root = await site({
    'a.bin': Buffer.alloc(9 * MiB, 'a'),
  })
  const { calls, deploy } = hosting(async (call) => {
    if (call.path === '/assets') {
      // The build rewrites the file between the bundle and its upload.
      await writeFile(join(root, 'public', 'a.bin'), Buffer.alloc(9 * MiB, 'z'))
      return Response.json({ missing: ['/a.bin'], inline: [] })
    }
    throw new Error('nothing may be uploaded or deployed')
  })
  expect(await deploy(root)).toEqual({
    error: 'invalid_site_request',
    message: 'Site file changed during upload. Rebuild and retry.',
  })
  expect(calls.map((call) => call.path)).toEqual(['/assets'])
})

test('a backend without uploads gets the site whole; a briefly rate-limited upload waits and retries', async () => {
  const root = await site({ 'a.bin': Buffer.alloc(9 * MiB, 'a') })
  const old = hosting((call) =>
    call.path === '/assets'
      ? Response.json(
          { error: 'route_not_found', message: 'Sites route not found.' },
          { status: 404 },
        )
      : Response.json({ operation: { id: 'receipt', state: 'succeeded' } }),
  )
  expect(JSON.stringify(await old.deploy(root))).toContain('receipt')
  expect(old.calls.map((call) => call.path)).toEqual([
    '/assets',
    '/deployments',
  ])
  expect(old.calls[1].body.assets[0].contentBase64).toBeDefined()

  let refused = false
  const limited = hosting((call) => {
    if (call.path === '/assets')
      return Response.json({ missing: ['/a.bin'], inline: [] })
    if (call.path === '/assets/upload' && !refused) {
      refused = true
      return Response.json(
        { error: 'sites_upload_rate_limited', message: 'Too many.' },
        { status: 429, headers: { 'Retry-After': '1' } },
      )
    }
    if (call.path === '/assets/upload') return Response.json({ uploaded: 1 })
    return Response.json({ operation: { id: 'receipt', state: 'succeeded' } })
  })
  expect(JSON.stringify(await limited.deploy(root))).toContain('receipt')
  expect(limited.calls.map((call) => call.path)).toEqual([
    '/assets',
    '/assets/upload',
    '/assets/upload',
    '/deployments',
  ])
})

async function recoverUpload(interruption: 'timeout' | 'disconnect') {
  const files = {
    'a.bin': Buffer.alloc(2 * MiB, 'a'),
    'b.bin': Buffer.alloc(5 * MiB, 'b'),
    'c.bin': Buffer.alloc(3 * MiB, 'c'),
  }
  const root = await site(files)
  const staged = new Map<string, string>()
  const failures = interruption === 'timeout' ? 1 : 2
  let interrupted = 0
  let busy = interruption === 'timeout'
  const { deploy } = hosting(({ path, body }) => {
    if (path === '/assets')
      return Response.json({
        missing: ['/a.bin', '/b.bin', '/c.bin'],
        inline: [],
      })
    if (path === '/assets/upload') {
      const batch: { path: string; bytes: Buffer }[] = body.files.map(
        (file: { path: string; contentBase64: string }) => ({
          path: file.path,
          bytes: Buffer.from(file.contentBase64, 'base64'),
        }),
      )
      const size = batch.reduce((sum, file) => sum + file.bytes.length, 0)
      if (size > 5 * MiB) {
        if (interrupted >= failures)
          return Response.json({ error: 'body_too_large' }, { status: 413 })
        interrupted++
        if (interruption === 'disconnect')
          throw new TypeError('connection reset during upload')
        throw new DOMException('timed out', 'TimeoutError')
      }
      if (staged.size && busy) {
        busy = false
        return Response.json(
          { error: 'sites_busy' },
          { status: 503, headers: { 'Retry-After': '0.01' } },
        )
      }
      for (const file of batch) {
        if (staged.has(file.path))
          return Response.json({ error: 'duplicate' }, { status: 409 })
        staged.set(file.path, sha256(file.bytes))
      }
      return Response.json({ uploaded: batch.length })
    }
    const complete = body.assets.every(
      (file: { path: string; hash: string }) =>
        staged.get(file.path) === file.hash,
    )
    return Response.json({
      operation: { state: complete ? 'succeeded' : 'failed' },
    })
  })
  expect(await deploy(root, 'publish')).toMatchObject({
    operation: { state: 'succeeded' },
  })
  expect(interrupted).toBe(failures)
  expect(staged.size).toBe(3)
}

test('Publish recovers a timed-out staging batch on a slow link without resending accepted files', () =>
  recoverUpload('timeout'))

test(
  'Publish can finish staging after two lost connections on a large batch',
  () => recoverUpload('disconnect'),
  15_000,
)

test('a cut-off staging request shares the retry budget across both parts and never deploys a partial site', async () => {
  const root = await site({
    'a.bin': Buffer.alloc(5 * MiB, 'a'),
    'b.bin': Buffer.alloc(5 * MiB, 'b'),
  })
  const { deploy, calls } = hosting(({ path, body }) => {
    if (path === '/assets')
      return Response.json({ missing: ['/a.bin', '/b.bin'], inline: [] })
    if (path !== '/assets/upload')
      return Response.json({ operation: { state: 'succeeded' } })
    const headers = { 'Retry-After': '0.01' }
    if (body.files.length > 1)
      return Response.json(
        {
          error: 'invalid_request',
          message: 'The upload was cut off before it finished. Try again.',
        },
        { status: 400, headers },
      )
    if (body.files[0].path === '/a.bin') return Response.json({ uploaded: 1 })
    return Response.json({ error: 'sites_busy' }, { status: 503, headers })
  })
  expect(await deploy(root, 'publish')).toMatchObject({
    serverCode: 'sites_busy',
  })
  expect(calls.filter((call) => call.path === '/assets/upload')).toHaveLength(4)
  expect(calls.some((call) => call.path === '/deployments')).toBe(false)
})

test('missing files fit around large assets without spending an upload per file', () => {
  // In manifest order, eight images alternating with seven videos need
  // 15 uploads plus a check, enough to hit the per-minute limit.
  const files = Array.from({ length: 15 }, (_, i) => ({
    path: '/media/' + i,
    size: (i % 2 ? 17 : 1) * MiB,
  }))
  const chunks = siteMissingAssetChunks(Object.freeze(files))
  // All eight images fit with one video at exactly 25 MiB.
  expect(chunks).toHaveLength(7)
  expect(chunks.filter((chunk) => chunk.length === 1)).toHaveLength(6)
  expect(chunks.flat().sort((a, b) => a.path.localeCompare(b.path))).toEqual(
    [...files].sort((a, b) => a.path.localeCompare(b.path)),
  )
  const mixed = [10, 10, 6, 6].map((size, i) => ({
    path: '/f' + i,
    size: size * MiB,
  }))
  expect(siteMissingAssetChunks(mixed)).toHaveLength(2)
  // Fourteen 12 MiB files plus the check used to spend all 15 requests.
  const paired = Array.from({ length: 14 }, (_, i) => ({
    path: '/video' + i,
    size: 12 * MiB,
  }))
  expect(siteMissingAssetChunks(paired)).toEqual(
    Array.from({ length: 7 }, (_, i) => paired.slice(2 * i, 2 * i + 2)),
  )
  // No two neighbors fit. Pairing the smaller reads gets the check plus
  // all uploads under the 15-request minute without making a larger read.
  const alternating = Array.from({ length: 16 }, (_, i) => ({
    path: '/asset' + i,
    size: (i % 2 ? 16 : 10) * MiB,
  }))
  const uploads = siteMissingAssetChunks(alternating)
  expect(uploads).toHaveLength(12)
  expect(uploads.flat().map((file) => file.path).sort()).toEqual(
    alternating.map((file) => file.path).sort(),
  )
  for (const upload of uploads)
    expect(upload.reduce((sum, file) => sum + file.size, 0)).toBeLessThanOrEqual(
      24 * MiB,
    )
  // Ten 10+15 MiB pairs take 15 uploads at 24 MiB, plus the check.
  // The API accepts each pair in one request with two separate reads.
  const pairs = Array.from({ length: 20 }, (_, i) => ({
    path: '/pair' + i,
    size: (i % 2 ? 15 : 10) * MiB,
  }))
  expect(siteMissingAssetChunks(pairs)).toEqual(
    Array.from({ length: 10 }, (_, i) => pairs.slice(2 * i, 2 * i + 2)),
  )
  // Keep the smaller requests when using the last MiB saves no upload.
  const tie = [12, 13, 11].map((size, i) => ({
    path: '/t' + i,
    size: size * MiB,
  }))
  expect(siteMissingAssetChunks(tie)).toEqual([[tie[0]], tie.slice(1)])
  // Preserve plan order if repacking cannot improve it.
  const separate = paired.slice(0, 3).map((file) => ({
    ...file,
    size: 12.5 * MiB + 1,
  }))
  expect(siteMissingAssetChunks(separate)).toEqual(separate.map((file) => [file]))
})

test('equal read counts can still put a publish over the upload allowance', () => {
  // The check plus 16 alternating pairs exceeds 15 requests per minute.
  // Grouping the small files leaves room to send pairs of large files.
  const files = Array.from({ length: 32 }, (_, i) => ({
    path: '/media/' + i,
    size: (i % 2 ? 12 : 2) * MiB,
  }))
  const uploads = siteMissingAssetChunks(Object.freeze(files))
  expect(uploads).toHaveLength(12)
  expect(uploads.flatMap(siteUploadChunks)).toHaveLength(16)
  expect(uploads.flat().sort((a, b) => a.path.localeCompare(b.path))).toEqual(
    [...files].sort((a, b) => a.path.localeCompare(b.path)),
  )

  // Packing the largest files first leaves 15 uploads plus the check.
  // Reading small files first leaves room for the check in the same minute.
  const mixed = Array.from({ length: 48 }, (_, i) => ({
    path: '/mixed/' + i,
    size: [3, 4, 7][i % 3]! * MiB,
  }))
  const batches = siteMissingAssetChunks(Object.freeze(mixed))
  expect(batches.length + 1).toBeLessThanOrEqual(15)
  expect(batches.flatMap(siteUploadChunks).length).toBeLessThanOrEqual(16)
  expect(batches.flat().sort((a, b) => a.path.localeCompare(b.path))).toEqual(
    [...mixed].sort((a, b) => a.path.localeCompare(b.path)),
  )

  // Filling each 10 MiB read to 16 MiB took 16 uploads. Pairing two
  // 10 + 2 MiB reads leaves room for the check in the same minute.
  const clips = Array.from({ length: 42 }, (_, i) => ({
    path: '/clip/' + i,
    size: [2, 8, 10][i % 3]! * MiB,
  }))
  const paired = siteMissingAssetChunks(Object.freeze(clips))
  expect(paired.length + 1).toBeLessThanOrEqual(15)
  expect(paired.flatMap(siteUploadChunks).length).toBeLessThanOrEqual(21)
  expect(paired.flat().sort((a, b) => a.path.localeCompare(b.path))).toEqual(
    [...clips].sort((a, b) => a.path.localeCompare(b.path)),
  )

  // Fourteen sets of 3, 6 and 11 MiB took 18 uploads. Filling the paired
  // 6s first leaves seven 11 MiB reads to combine with seven 14 MiB reads.
  const media = Array.from({ length: 42 }, (_, i) => ({
    path: '/clip/' + i,
    size: [3, 6, 11][i % 3]! * MiB,
  }))
  // Adding thumbnails used to disable best fit at 257 files and take
  // the same publish back over the 15-request allowance.
  const thumbnails = Array.from({ length: 258 }, (_, i) => ({
    path: '/images/' + i + '.png',
    size: 4096,
  }))
  for (const files of [media, [...media, ...thumbnails]]) {
    const staged = siteMissingAssetChunks(Object.freeze(files))
    expect(staged.length + 1).toBeLessThanOrEqual(15)
    expect(staged.flatMap(siteUploadChunks).length).toBeLessThanOrEqual(21)
    expect(staged.flat().sort((a, b) => a.path.localeCompare(b.path))).toEqual(
      [...files].sort((a, b) => a.path.localeCompare(b.path)),
    )
  }
})

test('small files do not use up the upload allowance before the larger files fit', () => {
  // A manifest check and 15 uploads exceed the 15-request minute. The
  // small files alone fill three requests when packed in manifest order.
  const files = Array.from({ length: 9_100 }, (_, i) => ({
    path: '/media/' + String(i).padStart(24, '0'),
    size: i < 3_000 ? 640 : 32_000,
  }))
  const uploads = siteMissingAssetChunks(Object.freeze(files))
  expect(uploads).toHaveLength(12)
  expect(uploads.flat().sort((a, b) => a.path.localeCompare(b.path))).toEqual(
    files,
  )
  for (const upload of uploads) expect(siteUploadChunks(upload)).toHaveLength(1)
})

test('upload requests stay within their file, byte and path budgets', () => {
  const files = (count: number, size: number, path = (i: number) => `/f${i}`) =>
    Array.from({ length: count }, (_, i) => ({ path: path(i), size }))
  // A file larger than the target still goes, alone.
  expect(
    siteUploadChunks([
      { path: '/a', size: 1 },
      { path: '/big', size: 25 * MiB },
      { path: '/b', size: 1 },
    ]).map((chunk) => chunk.map((file) => file.path)),
  ).toEqual([['/a'], ['/big'], ['/b']])
  for (const chunk of siteMissingAssetChunks(files(2_500, 1)))
    expect(chunk.length).toBeLessThanOrEqual(SITE_UPLOAD_CHUNK_FILES)
  for (const chunk of siteUploadChunks(files(40, MiB)))
    expect(chunk.reduce((sum, file) => sum + file.size, 0)).toBeLessThanOrEqual(
      SITE_UPLOAD_TARGET_BYTES,
    )
  const long = siteMissingAssetChunks(
    files(400, 1, (i) => `/${'長'.repeat(100)}${i}`),
  )
  expect(long.length).toBeGreaterThan(1)
  for (const chunk of long)
    expect(
      chunk.reduce((sum, file) => sum + Buffer.byteLength(file.path), 0),
    ).toBeLessThanOrEqual(SITE_UPLOAD_CHUNK_PATH_BYTES)
  expect(siteUploadChunks([])).toEqual([])
  // One read per file exhausts the comparison budget. Keep the entire plan.
  const large = files(300, 9 * MiB)
  const uploads = siteMissingAssetChunks(large)
  expect(uploads).toHaveLength(150)
  expect(uploads.flat()).toEqual(large)
})
