import { afterEach, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { SITE_MAX_ASSET_BYTES, SITE_MAX_INLINE_BYTES } from '../assets'
import { SitesClientError } from '../errors'
import { bundleSite } from '../local-files'
import { nextInstallInvocation } from '../next-prepare'
import {
  operationFailureCode,
  operationFailureMessage,
  operationFailureReason,
  packageInvocation,
  parseSitePreparationOutput,
  parseSiteProjectIssue,
  prepareSiteLocally,
  publishSite,
  sitePreparationScript,
  type SitePreparationResult,
} from '../publish'
import { SitesClient } from '../client'
import {
  readSitePublishStream,
  sitePublishFailureReason,
  sitePublishAutoFixable,
  sitePublishName,
  sitePublishReasonToken,
  sitePublishResponse,
  type SitePublishEvent,
  type SitePublishFailureCode,
} from '../publish-events'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  )
})
async function project(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), 'freebuff-publish-'))
  roots.push(root)
  for (const [path, content] of Object.entries(files)) {
    await mkdir(join(root, path, '..'), { recursive: true })
    await writeFile(join(root, path), content)
  }
  return root
}

const SITE = '8d0f7c62-4a5e-4b8a-9c1d-2e3f4a5b6c7d'
const prepared = (
  result: Partial<SitePreparationResult> = {},
): SitePreparationResult => ({
  kind: 'static',
  manifestPath: 'freebuff-sites-build/manifest.json',
  usesAuth: false,
  storage: { d1: [], r2: [] },
  ...result,
})
function fakeSites(
  environment: Record<string, unknown> = {},
  deploy: Record<string, unknown> = {
    operation: { id: 'op', state: 'succeeded', result: { url: 'https://new.freebuff.page' } },
  },
) {
  const calls: [string, Record<string, unknown>][] = []
  let ids = 0
  const details = {
    url: 'https://env.freebuff.page',
    bindings: [],
    auth: null,
    deployed_at: null as string | null,
    ...environment,
  }
  return {
    calls,
    id: () => `id-${++ids}`,
    tool: async (name: string, args: Record<string, unknown>) => {
      calls.push([name, args])
      if (name === 'sites_inspect')
        return {
          environment: { ...details },
          activity: { operations: [] },
        }
      if (name === 'sites_deploy') {
        details.deployed_at = '2026-10-21T00:00:00Z'
        return deploy
      }
      if (name === 'sites_set_published') {
        Object.assign(details, { published: true, unpublished_at: null })
        return { operation: { id: 'publication', state: 'succeeded' } }
      }
      if (name === 'sites_add_storage') return { operation: { id: 's', state: 'succeeded' } }
      if (name === 'sites_prepare_next')
        return { manifestPath: 'freebuff-sites-build/manifest.json' }
      return { ok: true }
    },
  }
}

test('a published Next.js environment can fail at runtime after a successful receipt', async () => {
  const run = async (
    kind: 'next' | 'static',
    environment: 'production' | 'preview',
    status: 500 | 502 | undefined,
  ) => {
    const sites = fakeSites({ url: 'https://live.freebuff.site' })
    return readSitePublishStream(sitePublishResponse(async (onEvent) => {
      await publishSite({
        environment,
        tool: sites.tool,
        prepare: async () => prepared({ kind }),
        nextRootFailure: async (url) =>
          url === 'https://live.freebuff.site' ? status : undefined,
        onEvent,
      })
    }, new AbortController().signal))
  }
  for (const environment of ['production', 'preview'] as const) {
    for (const status of [500, 502] as const) {
      const failure = await run('next', environment, status)
      expect(failure).toMatchObject({
        type: 'error',
        code: 'runtime_failed',
        reason: `next_root_${status}`,
      })
      // Shipped Desktop bridges forward the message without the reason.
      expect(failure.type === 'error' && sitePublishFailureReason(failure.message))
        .toBe(`next_root_${status}`)
      // The upload already committed. An automatic second deployment could
      // create another site on a first publish.
      expect(sitePublishAutoFixable(failure)).toBe(false)
    }
    expect((await run('next', environment, undefined)).type).toBe('done')
    expect((await run('static', environment, 500)).type).toBe('done')
  }
})

test('publishing a new project creates its site, then deploys it with no agent', async () => {
  const sites = fakeSites()
  const events: SitePublishEvent[] = []
  const result = await publishSite({
    environment: 'preview',
    siteName: '  My project  ',
    tool: sites.tool,
    prepare: async () => prepared(),
    onEvent: (event) => events.push(event),
    id: sites.id,
  })
  expect(result).toEqual({
    type: 'done',
    siteId: 'id-1',
    environment: 'preview',
    url: 'https://new.freebuff.page',
  })
  expect(sites.calls.map(([name]) => name)).toEqual([
    'sites_create',
    'sites_inspect',
    'sites_deploy',
    'sites_inspect',
  ])
  expect(sites.calls[0]![1]).toEqual({ siteId: 'id-1', name: 'My project' })
  expect(sites.calls[2]![1]).toEqual({
    siteId: 'id-1',
    environment: 'preview',
    requestId: 'id-2',
    manifestPath: 'freebuff-sites-build/manifest.json',
  })
  expect(events.map((event) => (event.type === 'stage' ? event.stage : event.type))).toEqual([
    'building',
    'deploying',
    'done',
  ])
})

test('an existing site gets auth, declared storage and republishing, never a duplicate', async () => {
  const sites = fakeSites({
    unpublished_at: '2026-10-19T00:00:00Z',
    bindings: [{ name: 'DB', kind: 'd1' }],
  })
  const result = await publishSite({
    environment: 'production',
    siteId: SITE,
    tool: sites.tool,
    prepare: async () =>
      prepared({ kind: 'next', manifestPath: undefined, usesAuth: true, storage: { d1: ['DB'], r2: ['FILES'] } }),
    onEvent: () => {},
    id: sites.id,
  })
  expect(result.type).toBe('done')
  expect(sites.calls.map(([name]) => name)).toEqual([
    'sites_prepare_next',
    'sites_inspect',
    'sites_enable_auth',
    'sites_add_storage',
    'sites_deploy',
    'sites_inspect',
    'sites_set_published',
    'sites_inspect',
  ])
  expect(sites.calls[3]![1]).toMatchObject({ kind: 'r2', name: 'FILES', siteId: SITE })
  expect(sites.calls[6]![1]).toMatchObject({ published: true, environment: 'production' })
})

test('a refused tool call or a rejected deployment ends with an explanation', async () => {
  const refused = await publishSite({
    environment: 'preview',
    tool: async () => ({ error: 'sites_request_failed', message: 'Your free hosting allowance includes 20 published sites.' }),
    prepare: async () => prepared(),
    onEvent: () => {},
  })
  expect(refused).toEqual({ type: 'error', code: 'deploy_rejected', reason: 'sites_request_failed', message: 'Your free hosting allowance includes 20 published sites.' })

  const rejected = fakeSites({}, {
    operation: {
      id: 'op',
      state: 'failed',
      result: { error: 'cloudflare_rejected', provider: { codes: [10021], stage: 'worker_upload', status: 400 } },
    },
  })
  const result = await publishSite({
    environment: 'preview',
    siteId: SITE,
    tool: rejected.tool,
    prepare: async () => prepared(),
    onEvent: () => {},
  })
  expect(result.type === 'error' && result.message).toContain('failed startup validation')
  expect(result).toMatchObject({ code: 'cloudflare_startup_failed', reason: 'cf_worker_upload_10021' })

  const broken = await publishSite({
    environment: 'preview',
    tool: rejected.tool,
    prepare: async () => {
      throw new Error('/home/user/secret-path exploded')
    },
    onEvent: () => {},
    errorMessage: () => undefined,
  })
  expect(broken).toEqual({ type: 'error', code: 'unknown', message: 'Publishing failed. Try again, or ask the agent to publish.' })

  // A Next.js build that fails is a build failure, not a refused Sites request.
  const nextBuild = await publishSite({
    environment: 'preview',
    tool: async (name) =>
      name === 'sites_prepare_next'
        ? { error: 'next_prepare_failed', message: 'Next.js preparation failed while building Next.js for Workers. Inspect freebuff-sites-build/build.log for the build error.' }
        : { ok: true },
    prepare: async () => prepared({ kind: 'next', manifestPath: undefined }),
    onEvent: () => {},
  })
  expect(nextBuild).toMatchObject({ type: 'error', code: 'build_failed' })
})

test('a failure reason names the step in Publish’s own messages and nothing else', () => {
  expect(sitePublishFailureReason('Next.js preparation failed while building Next.js for Workers. Inspect freebuff-sites-build/build.log for the build error.')).toBe('next_failed_build')
  expect(sitePublishFailureReason('Next.js preparation needs Node.js 20.19 or newer in the workspace PATH.')).toBe('next_no_node')
  expect(sitePublishFailureReason("Error invoking remote method 'hosted-workspace:sites-publish': Error: Workspace closed during the request")).toBe('workspace_closed')
  expect(sitePublishFailureReason('Publishing failed while doing something new. Inspect freebuff-sites-build/build.log for the build error.')).toBe('failed_other_step')
  expect(sitePublishFailureReason('Something nobody has written yet.')).toBe('other')
})

test('a Sites refusal read from its message alone names the code publishSite would send', async () => {
  // An installed Desktop's Electron drops `reason`, so the sentence the client
  // writes for each code is all the page has: drive the client, not the strings.
  const refusedBy = async (error: string, status: number, message?: string) => {
    const client = new SitesClient({
      getToken: () => 'token',
      originApp: 'desktop',
      host: 'https://sites.example',
      fetcher: async () => Response.json({ error, message }, { status }),
      getRetryDelayMs: 0,
    })
    const failure = await client
      .setPublished(SITE, 'production', true, 'request-12345')
      .then(() => null, (e: Error) => e.message)
    return sitePublishFailureReason(failure!)
  }
  for (const [code, status, message] of [
    ['sites_usage_limit', 429, 'Sites paused: free requests limit reached. Upgrade'],
    ['published_site_limit', 429, 'Free plan: up to 20 published sites. Upgrade'],
    ['published_site_limit', 429, undefined],
    ['project_limit', 429, 'Free plan: up to 25 sites. Upgrade'],
    ['project_limit', 429, undefined],
    ['site_taken_down', 403, undefined],
    ['site_content_refused', 403, undefined],
    ['environment_busy', 409, 'An earlier deployment ended without Cloudflare confirming it.'],
    ['environment_busy', 409, undefined],
    ['operation_limit', 429, undefined],
    // The server sentence a current client now passes on, which names the wait.
    ['operation_limit', 429, 'This environment has used all 100 Sites changes allowed in any 24 hours. The window rolls rather than resetting at midnight: the next change frees in 3 hours.'],
    ['opennext_manifest_required', 409, undefined],
    ['idempotency_conflict', 409, undefined],
    ['project_id_unavailable', 409, undefined],
    // The server sentence a current client now passes on, which names a free
    // site id, because the caller minted the taken one itself.
    ['project_id_unavailable', 409, 'That site id is already held by another account, so it can never be used here. Create the site again with this id instead: 0199c0de-1111-4222-8333-444455556666'],
    ['invalid_request', 400, 'Invalid Sites request. modules.0.type: no'],
    ['invalid_request', 400, 'Invalid JSON body.'],
    ['invalid_request', 400, undefined],
    ['site_too_large', 400, undefined],
    ['site_too_large', 400, 'Worker code may be at most 10 MiB compressed.'],
    ['site_too_large', 400, 'Each site file may be at most 25 MiB.'],
    ['binding_limit', 429, undefined],
    ['variable_limit', 429, undefined],
    ['deploy_required', 409, undefined],
    ['binding_exists', 409, undefined],
    // The server sentence a current client now passes on, which names the
    // binding and what holds it.
    ['binding_exists', 409, 'This environment already uses the name DB for a database. Use it rather than creating another.'],
    ['site_deleting', 409, undefined],
    ['sites_upload_rate_limited', 429, undefined],
    ['site_files_not_inline', 400, undefined],
    ['opennext_binding_conflict', 409, undefined],
    ['opennext_cache_missing', 409, undefined],
    ['opennext_serving_not_configured', 503, undefined],
    ['realtime_binding_conflict', 409, undefined],
    ['realtime_serving_not_configured', 503, undefined],
    ['realtime_dispatcher_not_ready', 503, undefined],
    ['auth_binding_conflict', 409, undefined],
    ['auth_client_disabled', 409, undefined],
    ['auth_issuer_changed', 409, undefined],
    ['auth_registration_changed', 409, undefined],
    ['sites_auth_not_configured', 503, undefined],
    ['asset_config_not_inline', 400, undefined],
    ['asset_config_too_large', 400, undefined],
    ['invalid_asset_config', 400, undefined],
    ['body_too_large', 413, undefined],
    ['account_suspended', 403, undefined],
    ['account_deleting', 403, undefined],
  ] as const)
    expect(await refusedBy(code, status, message)).toBe(
      sitePublishReasonToken('sites', code.replace(/^sites_/, ''))!,
    )
})

test('the client passes on the server’s sentence for a taken binding name', async () => {
  // The reason token alone proves nothing here: the old fixed sentence maps to
  // `sites_binding_exists` too. Assert the sentence, then the token.
  const sentence =
    'This environment already uses the name DB for a database. Use it rather than creating another.'
  const client = new SitesClient({
    getToken: () => 'token',
    originApp: 'desktop',
    host: 'https://sites.example',
    fetcher: async () =>
      Response.json({ error: 'binding_exists', message: sentence }, { status: 409 }),
    getRetryDelayMs: 0,
  })
  const failure = await client
    .setPublished(SITE, 'production', true, 'request-12345')
    .then(() => null, (e: Error) => e.message)
  expect(failure).toBe(sentence)
  expect(sitePublishFailureReason(failure!)).toBe('sites_binding_exists')
})

test('a failed deployment’s receipt names its cause from the sentence alone', () => {
  // What an installed Desktop's Electron passes on: the sentence, no code or reason.
  const receipt = (op: Parameters<typeof operationFailureMessage>[0]) =>
    sitePublishFailureReason(operationFailureMessage(op))
  const failed = (result: NonNullable<Parameters<typeof operationFailureMessage>[0]['result']>) =>
    receipt({ id: 'a', state: 'failed', result })
  expect(receipt({ id: 'a', state: 'unknown' })).toBe('op_unknown')
  for (const error of ['cloudflare_outcome_unknown', 'request_interrupted', 'operation_deadline', 'sites_data_unavailable'])
    expect(failed({ error })).toBe(`op_${error}`)
  for (const code of [10021, 100324, 10068])
    expect(failed({ error: 'cloudflare_rejected', provider: { stage: 'worker_upload', codes: [code], status: 400 } })).toBe(`cf_worker_upload_${code}`)
  expect(failed({ error: 'cloudflare_rejected', provider: { status: 429 } })).toBe('cf_status_429')
  expect(failed({ error: 'cloudflare_rejected', provider: { stage: 'assets_upload', status: 500 } })).toBe('cf_unavailable')
  expect(failed({ error: 'opennext_manifest_required' })).toBe('sites_opennext_manifest_required')
  expect(failed({ error: 'site_content_refused' })).toBe('sites_site_content_refused')
  expect(failed({ error: 'cloudflare_rejected' })).toBe('cf_rejected')
})

test('a refused read of the build’s own files names the check that refused it', async () => {
  const worker = 'export default {fetch:()=>new Response("ok")}'
  const manifest = JSON.stringify({
    entrypoint: 'index.js',
    compatibilityDate: '2026-10-01',
    modules: [{ name: 'index.js', type: 'esm', path: 'worker.js' }],
    assetsDirectory: 'public',
  })
  const read = async (files: Record<string, string>, path = 'manifest.json') =>
    bundleSite(await project(files), path).then(
      () => 'bundled',
      (error: Error) => sitePublishFailureReason(error.message),
    )
  expect(await read({ 'worker.js': worker, 'manifest.json': manifest, 'public/index.html': 'hi' })).toBe('bundled')
  expect(await read({ 'worker.js': worker, 'manifest.json': '\uFEFF' + manifest, 'public/index.html': 'hi' })).toBe('bundled')
  expect(await read({ 'worker.js': worker, 'manifest.json': manifest, 'public/app.js.map': '{}' })).toBe('files_private')
  expect(await read({ 'manifest.json': manifest, 'public/index.html': 'hi' })).toBe('files_not_found')
  expect(await read({ 'manifest.json': '{' })).toBe('manifest_invalid')
  expect(await read({ 'manifest.json': '{}' })).toBe('manifest_invalid')
  expect(await read({ 'manifest.json': manifest }, '../manifest.json')).toBe('files_outside_workspace')

  // Desktop can send just the sentence. Keep the limit and discard the file name.
  const root = await project({ 'manifest.json': manifest, 'worker.js': worker, 'public/private-name.bin': '' })
  const sizeReason = () => bundleSite(root, 'manifest.json').then(
    () => 'bundled',
    (error: Error) => sitePublishFailureReason(error.message),
  )
  await truncate(join(root, 'public/private-name.bin'), SITE_MAX_ASSET_BYTES + 1)
  expect(await sizeReason()).toBe('files_asset_bytes')
  await truncate(join(root, 'public/private-name.bin'), 0)
  await truncate(join(root, 'worker.js'), SITE_MAX_INLINE_BYTES + 1)
  expect(await sizeReason()).toBe('files_inline_bytes')

  // Cloud sends `reason` itself: the same check, where the code alone says only invalid_site_request.
  const cloud = await publishSite({
    environment: 'preview',
    siteId: SITE,
    tool: async (name) =>
      name === 'sites_deploy'
        ? { error: 'invalid_site_request', message: 'Assets must contain only public build output: no hidden files, source maps, private keys, dependencies, or symlinks: dist/app.js.map' }
        : { environment: { url: 'https://env.freebuff.page', bindings: [] } },
    prepare: async () => prepared(),
    onEvent: () => {},
  })
  expect(cloud).toMatchObject({ code: 'deploy_rejected', reason: 'files_private' })
  // A Sites refusal keeps its server's code even when its sentence is one of these.
  const server = await publishSite({
    environment: 'preview',
    siteId: SITE,
    tool: async (name) =>
      name === 'sites_deploy'
        ? { error: 'sites_request_failed', serverCode: 'site_too_large', message: 'Each site file may be at most 25 MiB.' }
        : { environment: { url: 'https://env.freebuff.page', bindings: [] } },
    prepare: async () => prepared(),
    onEvent: () => {},
  })
  expect(server).toMatchObject({ code: 'deploy_rejected', reason: 'sites_site_too_large' })
})

test('each deploy_rejected failure publishSite decides itself names its own cause', () => {
  // The exact strings publishSite builds; a Sites refusal keeps its `sites_*`
  // token instead, and these three carried none, so all three read as `other`.
  expect(sitePublishFailureReason('Could not create the database APP_DB. Check deployment activity in Manage site.')).toBe('storage_not_created')
  expect(sitePublishFailureReason('Could not create the storage bucket FILES. Check deployment activity in Manage site.')).toBe('storage_not_created')
  expect(sitePublishFailureReason('Publication was not confirmed. Check deployment activity in Manage site.')).toBe('publication_unconfirmed')
  expect(sitePublishFailureReason('The deployment succeeded, but this environment is unpublished. Check Publication in Manage site.')).toBe('unpublished_after_deploy')
  // The one beside them that already had a token keeps it.
  expect(sitePublishFailureReason('The deployment is still running. Check deployment activity in Manage site.')).toBe('deploy_time_limit')
})

test('the message publishSite writes for each of those is the one the reason reads', async () => {
  // The mapping is by message, so a reword that is not made here would quietly
  // put the failure back in `other`: drive the real failures, not the strings.
  const storage = fakeSites()
  const refuseStorage = {
    ...storage,
    tool: async (name: string, args: Record<string, unknown>) =>
      name === 'sites_add_storage'
        ? { operation: { id: 's', state: 'failed' } }
        : storage.tool(name, args),
  }
  const storageFailed = await publishSite({
    environment: 'preview',
    siteId: SITE,
    tool: refuseStorage.tool,
    prepare: async () => prepared({ storage: { d1: ['APP_DB'], r2: [] } }),
    onEvent: () => {},
    id: storage.id,
  })
  expect(storageFailed).toMatchObject({ type: 'error', code: 'deploy_rejected' })
  expect(sitePublishFailureReason((storageFailed as { message: string }).message)).toBe('storage_not_created')

  // `sites_set_published` answers, but the environment reads back unpublished.
  const stuck = fakeSites({ unpublished_at: '2026-10-19T00:00:00Z' })
  const neverPublished = {
    ...stuck,
    tool: async (name: string, args: Record<string, unknown>) =>
      name === 'sites_set_published'
        ? { operation: { id: 'publication', state: 'succeeded' } }
        : stuck.tool(name, args),
  }
  const unpublished = await publishSite({
    environment: 'production',
    siteId: SITE,
    tool: neverPublished.tool,
    prepare: async () => prepared(),
    onEvent: () => {},
    id: stuck.id,
  })
  expect(unpublished).toMatchObject({ type: 'error', code: 'deploy_rejected' })
  expect(sitePublishFailureReason((unpublished as { message: string }).message)).toBe('unpublished_after_deploy')

  // The publication operation itself not succeeding.
  const refusedPublication = fakeSites({ unpublished_at: '2026-10-19T00:00:00Z' })
  const refuse = {
    ...refusedPublication,
    tool: async (name: string, args: Record<string, unknown>) =>
      name === 'sites_set_published'
        ? { operation: { id: 'publication', state: 'failed' } }
        : refusedPublication.tool(name, args),
  }
  const unconfirmed = await publishSite({
    environment: 'production',
    siteId: SITE,
    tool: refuse.tool,
    prepare: async () => prepared(),
    onEvent: () => {},
    id: refusedPublication.id,
  })
  expect(unconfirmed).toMatchObject({ type: 'error', code: 'deploy_rejected' })
  expect(sitePublishFailureReason((unconfirmed as { message: string }).message)).toBe('publication_unconfirmed')
})

test('a deployment still running is polled by its operation id', async () => {
  let polls = 0
  const result = await publishSite({
    environment: 'preview',
    siteId: SITE,
    tool: async (name) => {
      if (name === 'sites_deploy') return { operation: { id: 'op', state: 'running' } }
      if (name === 'sites_inspect')
        return {
          environment: { url: 'https://env.freebuff.page', bindings: [], published: true },
          activity: {
            operations: [
              { id: 'op', state: ++polls > 2 ? 'succeeded' : 'running', result: polls > 2 ? { url: 'https://done.page' } : null },
            ],
          },
        }
      return {}
    },
    prepare: async () => prepared(),
    onEvent: () => {},
    sleep: async () => {},
  })
  expect(result).toMatchObject({ type: 'done', url: 'https://done.page' })
})

// The deploy succeeds and hands over an address that answers 404 (web
// handler.ts sets this only where nothing else can answer `/`). Carrying it on
// the result is the only way anything downstream can say so.
test('a deploy whose upload has no document for the root carries that on its result', async () => {
  const deploy = async (result: Record<string, unknown>) =>
    publishSite({
      environment: 'preview',
      siteId: SITE,
      tool: async (name) => {
        if (name === 'sites_deploy')
          return { operation: { id: 'op', state: 'succeeded', result } }
        if (name === 'sites_inspect')
          return {
            environment: { url: 'https://env.freebuff.page', bindings: [], published: true },
            activity: { operations: [{ id: 'op', state: 'succeeded', result }] },
          }
        return {}
      },
      prepare: async () => prepared(),
      onEvent: () => {},
      sleep: async () => {},
    })
  expect(
    await deploy({ url: 'https://done.page', rootDocumentMissing: true }),
  ).toEqual({
    type: 'done',
    siteId: SITE,
    environment: 'preview',
    url: 'https://done.page',
    rootDocumentMissing: true,
  })
  // An older server sends no such field, and the result keeps its old shape.
  expect(await deploy({ url: 'https://done.page' })).toEqual({
    type: 'done',
    siteId: SITE,
    environment: 'preview',
    url: 'https://done.page',
  })
})

test('Publish can finish a running deployment outside the recent activity page and still checks publication', async () => {
  const op = crypto.randomUUID()
  const deploy = async (published: boolean) => {
    let deployed = false
    return publishSite({
      environment: 'preview',
      siteId: SITE,
      tool: async name => {
        if (name === 'sites_deploy') {
          deployed = true
          return { operation: { id: op, state: 'running' } }
        }
        return { environment: { published: true }, activity: { operations: [] } }
      },
      read: async parts => {
        const path = parts.join('/')
        if (path === SITE + '/environments/preview/operations/' + op)
          return { id: op, state: 'succeeded', result: { url: 'https://done.page' } }
        if (path === SITE + '/environments/preview') return { published: !deployed || published }
        throw new Error('Unexpected Sites read')
      },
      prepare: async () => prepared(),
      onEvent: () => {},
      sleep: async () => {},
    })
  }
  expect(await deploy(true)).toMatchObject({ type: 'done', url: 'https://done.page' })
  expect(await deploy(false)).toMatchObject({ type: 'error', code: 'deploy_rejected' })
})

test('publishing preserves a newer Unpublish made during the upload', async () => {
  const sites = fakeSites()
  let inspections = 0
  let publications = 0
  const result = await publishSite({
    environment: 'production',
    siteId: SITE,
    tool: async (name, args) => {
      if (name === 'sites_inspect')
        return {
          environment: {
            url: 'https://env.freebuff.page',
            deployed_at: '2026-10-21T00:00:00Z',
            // It was published initially, then unpublished during upload.
            published: ++inspections === 1,
          },
        }
      if (name === 'sites_set_published') {
        publications++
        return { error: 'sites_request_failed', message: 'Your free hosting allowance includes 20 published sites.' }
      }
      return sites.tool(name, args)
    },
    prepare: async () => prepared(),
    onEvent: () => {},
  })
  expect(inspections).toBe(2)
  expect(publications).toBe(0)
  expect(result).toEqual({ type: 'error', code: 'deploy_rejected', message: 'The deployment succeeded, but this environment is unpublished. Check Publication in Manage site.' })
})

test('publishing an unpublished environment reports the publication limit', async () => {
  const sites = fakeSites({ unpublished_at: '2026-10-20T00:00:00Z' })
  const result = await publishSite({
    environment: 'production',
    siteId: SITE,
    tool: async (name, args) => name === 'sites_set_published'
      ? { error: 'sites_request_failed', message: 'Your free hosting allowance includes 20 published sites.' }
      : sites.tool(name, args),
    prepare: async () => prepared(),
    onEvent: () => {},
  })
  expect(result).toEqual({ type: 'error', code: 'deploy_rejected', reason: 'sites_request_failed', message: 'Your free hosting allowance includes 20 published sites.' })
})

test('a refused or unreachable Sites request names its own code, never its message', async () => {
  const limited = await publishSite({
    environment: 'preview',
    tool: async () => ({ error: 'sites_request_failed', serverCode: 'sites_usage_limit', message: 'Your sites have reached a hosting allowance.' }),
    prepare: async () => prepared(),
    onEvent: () => {},
  })
  expect(limited).toMatchObject({ type: 'error', code: 'deploy_rejected', reason: 'sites_usage_limit' })

  const lost = await publishSite({
    environment: 'preview',
    tool: async () => ({ error: 'sites_connection_failed', message: 'Couldn’t reach Sites. Check your connection and try again.' }),
    prepare: async () => prepared(),
    onEvent: () => {},
  })
  expect(lost).toMatchObject({ type: 'error', code: 'deploy_rejected', reason: 'sites_connection_failed' })

  // A preparation failure keeps its step from the message (sitePublishFailureReason).
  const build = await publishSite({
    environment: 'preview',
    tool: async () => ({}),
    prepare: async () => {
      throw new SitesClientError(400, 'site_prepare_failed', 'The site build failed.')
    },
    onEvent: () => {},
  })
  expect(build).toEqual({ type: 'error', code: 'build_failed', message: 'The site build failed.' })
})

test('a failed deployment names Cloudflare’s stage and code, or the startup cause, as its reason', () => {
  expect(
    operationFailureReason({ id: 'a', state: 'failed', result: { provider: { stage: 'worker_upload', codes: [10021], startup: { cause: 'node_builtin' } } } }),
  ).toBe('startup_node_builtin')
  expect(
    operationFailureReason({ id: 'a', state: 'failed', result: { error: 'cloudflare_rejected', provider: { stage: 'asset upload', codes: [100324] } } }),
  ).toBe('cf_asset_upload_100324')
  expect(operationFailureReason({ id: 'a', state: 'failed', result: { provider: { status: 429 } } })).toBe('cf_status_429')
  expect(operationFailureReason({ id: 'a', state: 'failed', result: { error: 'operation_deadline' } })).toBe('op_operation_deadline')
  expect(operationFailureReason({ id: 'a', state: 'unknown' })).toBe('op_unknown')
  expect(operationFailureReason({ id: 'a', state: 'failed', result: {} })).toBeUndefined()
})

test('a failure Freebuff decided on its own is not reported as a Cloudflare rejection', () => {
  const code = (result: Parameters<typeof operationFailureCode>[0]['result']) =>
    operationFailureCode({ id: 'a', state: 'failed', result })
  // Ours: no Cloudflare answer at all, so the vendor is not the one refusing.
  for (const error of ['site_content_refused', 'sites_data_unavailable', 'opennext_manifest_required'])
    expect(code({ error })).toBe('deploy_rejected')
  // Cloudflare's, and still reported as such: its own error, or its diagnostics.
  expect(code({ error: 'cloudflare_rejected' })).toBe('cloudflare_rejected')
  expect(code({ error: 'cloudflare_upload_refused', provider: { status: 400 } })).toBe('cloudflare_rejected')
  expect(code({ error: 'site_content_refused', provider: { status: 400, stage: 'worker_upload' } })).toBe('cloudflare_rejected')
  expect(code({})).toBe('cloudflare_rejected')
  // The earlier branches still win over the new one.
  expect(code({ error: 'request_interrupted' })).toBe('cloudflare_unconfirmed')
  expect(code({ error: 'operation_deadline' })).toBe('timeout')
  expect(code({ error: 'cloudflare_rejected', provider: { status: 429 } })).toBe('cloudflare_rate_limited')
  expect(
    code({ error: 'cloudflare_rejected', provider: { stage: 'worker_upload', codes: [10021], status: 400 } }),
  ).toBe('cloudflare_startup_failed')
})

test('a Cloudflare 5xx is its own failure, not a verdict on the site', () => {
  const failed = (
    provider: NonNullable<
      NonNullable<Parameters<typeof operationFailureCode>[0]['result']>['provider']
    >,
  ) => ({ id: 'a', state: 'failed' as const, result: { error: 'cloudflare_rejected', provider } })
  // The stages a deploy actually fails at with a 5xx (2026-12-14, 7 days of
  // `freebuff_site_operation`): R2 bucket reads, the assets session and upload,
  // the cache upload, and the Worker upload itself.
  for (const provider of [
    { stage: 'resource', status: 500, codes: [10013] },
    { stage: 'assets_session', status: 500, codes: [10013] },
    { stage: 'assets_upload', status: 500, codes: [] },
    { stage: 'cache_upload', status: 503, codes: [10043] },
    { stage: 'worker_upload', status: 500, codes: [10013] },
  ]) {
    expect(operationFailureCode(failed(provider))).toBe('cloudflare_unavailable')
    const message = operationFailureMessage(failed(provider))
    expect(message).toContain('Publish again')
    expect(message).not.toContain('rejected the deployment')
  }
  // A 4xx is still Cloudflare refusing, and the named causes keep their own
  // message: a 5xx must not swallow them.
  expect(operationFailureCode(failed({ stage: 'worker_upload', status: 400, codes: [10021] }))).toBe(
    'cloudflare_startup_failed',
  )
  expect(operationFailureCode(failed({ stage: 'worker_upload', status: 429, codes: [] }))).toBe(
    'cloudflare_rate_limited',
  )
  expect(operationFailureCode(failed({ stage: 'worker_upload', status: 400, codes: [100324] }))).toBe(
    'cloudflare_rejected',
  )
  expect(operationFailureMessage(failed({ stage: 'worker_upload', status: 400, codes: [100324] }))).toContain(
    '`_redirects`',
  )
  // An outcome Cloudflare never confirmed is still unconfirmed, not a 5xx.
  expect(
    operationFailureCode({
      id: 'a',
      state: 'failed',
      result: { error: 'cloudflare_outcome_unknown', provider: { stage: 'worker_upload', status: 500 } },
    }),
  ).toBe('cloudflare_unconfirmed')
})

test('a content refusal says Freebuff refused it, naming no reason, not Cloudflare', () => {
  const message = operationFailureMessage({
    id: 'a',
    state: 'failed',
    result: { error: 'site_content_refused' },
  })
  expect(message).toContain('Freebuff hosting rules')
  expect(message).toContain('support@freebuff.com')
  expect(message).not.toContain('Cloudflare')
})

test('a successful publication receipt cannot announce done if the environment is now unpublished', async () => {
  const sites = fakeSites({ published: false, unpublished_at: '2026-10-20T00:00:00Z' })
  const events: SitePublishEvent[] = []
  const result = await publishSite({
    environment: 'preview',
    siteId: SITE,
    tool: async (name, args) => {
      if (name === 'sites_set_published')
        return { operation: { id: 'publication', state: 'succeeded' } }
      return sites.tool(name, args)
    },
    prepare: async () => prepared(),
    onEvent: (event) => events.push(event),
  })
  expect(result).toEqual({
    type: 'error',
    code: 'deploy_rejected',
    message: 'The deployment succeeded, but this environment is unpublished. Check Publication in Manage site.',
  })
  expect(events.some((event) => event.type === 'done')).toBe(false)
})

test('failure messages come from receipt codes, never vendor prose', () => {
  expect(operationFailureMessage({ id: 'a', state: 'unknown' })).toContain('did not confirm')
  expect(
    operationFailureMessage({ id: 'a', state: 'failed', result: { provider: { status: 429 } } }),
  ).toContain('rate limiting')
  expect(operationFailureMessage({ id: 'a', state: 'failed', result: {} })).toBe(
    'Cloudflare rejected the deployment.',
  )
  // Ours, not Cloudflare's: never reported as a rejection.
  for (const error of ['request_interrupted', 'operation_deadline', 'sites_data_unavailable'])
    expect(
      operationFailureMessage({ id: 'a', state: 'failed', result: { error } }),
    ).toContain('Publish again')
  expect(
    operationFailureMessage({
      id: 'a',
      state: 'failed',
      result: {
        error: 'cloudflare_rejected',
        provider: { status: 400, codes: [100324], stage: 'worker_upload' },
      },
    }),
  ).toContain('_redirects')
  expect(
    operationFailureMessage({
      id: 'a',
      state: 'failed',
      result: {
        error: 'cloudflare_rejected',
        provider: { status: 400, codes: [10068], stage: 'worker_upload' },
      },
    }),
  ).toContain('`fetch` handler')
})

test('a Next.js environment refusing an ordinary build names the tool that fixes it', () => {
  // The live refusal (client.ts) names `sites_prepare_next`; the receipt, which
  // is what the owner reads in Manage site afterwards, said only "publish the
  // Next.js project to it" and left a retry looking worth trying.
  const message = operationFailureMessage({
    id: 'a',
    state: 'failed',
    result: { error: 'opennext_manifest_required' },
  })
  expect(message).toContain('sites_prepare_next')
  expect(message).toContain('only a Next.js build')
  // It is not a transient: saying "publish again" would send 61 people a week
  // back to the same refusal.
  expect(message).not.toContain('Publish again')
})

test('a refused Worker startup says what to fix, from its label alone', () => {
  const startup = (label?: { cause?: string; nodeBuiltin?: string; moduleKind?: string }) =>
    operationFailureMessage({
      id: 'a',
      state: 'failed',
      result: {
        error: 'cloudflare_rejected',
        provider: { status: 400, codes: [10021], stage: 'worker_upload', startup: label },
      },
    })
  expect(startup({ cause: 'missing_module', nodeBuiltin: 'fs' })).toContain(
    'imports the Node.js module "fs"',
  )
  expect(startup({ cause: 'missing_module', nodeBuiltin: 'fs/promises' })).toContain('"fs/promises"')
  // Workers cannot run these whatever the flag says, so the fix stays "remove it".
  for (const builtin of ['fs', 'fs/promises', 'child_process', 'worker_threads', 'vm'])
    expect(startup({ cause: 'missing_module', nodeBuiltin: builtin })).toContain(
      'which Workers cannot load',
    )
  // A builtin `nodejs_compat` provides is one flag away, not a rewrite: never
  // tell the owner to delete an import Sites can simply turn on.
  for (const builtin of ['stream', 'async_hooks', 'crypto', 'events', 'buffer', 'os', 'util/types'])
    expect(startup({ cause: 'missing_module', nodeBuiltin: builtin })).toContain('`nodejs_compat`')
  expect(startup({ cause: 'missing_module', nodeBuiltin: 'stream' })).toContain(
    'imports the Node.js module "stream"',
  )
  expect(startup({ cause: 'missing_module', nodeBuiltin: 'stream' })).not.toContain(
    'Workers cannot load',
  )
  expect(startup({ cause: 'missing_module', nodeBuiltin: 'stream' })).toContain('2024-09-23')
  expect(startup({ cause: 'missing_module' })).toContain('not in the bundle')
  // A missing non-builtin module gets the fix for its shape.
  expect(startup({ cause: 'missing_module', moduleKind: 'file' })).toContain('not uploaded with it')
  expect(startup({ cause: 'missing_module', moduleKind: 'package' })).toContain('left out of the bundle')
  expect(startup({ cause: 'missing_module', moduleKind: 'static_manifest' })).toContain('env.ASSETS.fetch(request)')
  expect(startup({ cause: 'missing_module', moduleKind: 'cloudflare' })).toContain('`cloudflare:` module')
  // A shape this side doesn't know falls back to the general missing-module fix.
  expect(startup({ cause: 'missing_module', moduleKind: 'later' })).toContain('not in the bundle')
  for (const moduleKind of ['file', 'package', 'static_manifest', 'cloudflare'])
    expect(startup({ cause: 'missing_module', moduleKind })).toMatch(/^Cloudflare could not start the built Worker: .*publish again\.$/)
  expect(startup({ cause: 'syntax_error' })).toContain('syntax error')
  expect(startup({ cause: 'reference_error' })).toContain('request handler')
  expect(startup({ cause: 'global_scope_io' })).toContain('top level')
  expect(startup({ cause: 'startup_cpu' })).toContain('too much CPU')
  // Receipts from before the label, and labels this side doesn't know.
  const generic = 'it failed startup validation'
  expect(startup()).toContain(generic)
  expect(startup({ cause: 'unrecognized' })).toContain(generic)
  // Only a builtin-shaped name is ever quoted back.
  expect(startup({ cause: 'missing_module', nodeBuiltin: '"; rm -rf /' })).not.toContain('rm -rf')
  for (const label of ['missing_module', 'syntax_error', 'type_error', 'uncaught_other', 'startup_memory'])
    expect(startup({ cause: label })).toMatch(/^Cloudflare could not start the built Worker: .*publish again\.$/)
})

test('Windows package shims use only fixed words', () => {
  for (const action of ['install', 'installDev', 'build', 'wrangler'] as const) {
    const windows = packageInvocation('pnpm', action, 'win32')
    expect(windows.command).toBe('cmd.exe')
    expect(windows.args[3]).toMatch(/^[A-Za-z0-9@/_. -]+$/)
    expect(packageInvocation('bun', action, 'win32').command).toBe('bun')
  }
  expect(packageInvocation('yarn', 'build', 'linux').args).toEqual(['run', 'build'])
})

test.skipIf(process.platform === 'win32' || !Bun.which('node') || !Bun.which('npm'))(
  'Windows Publish can install and build with an exe-only package manager',
  async () => {
    // Run real, offline npm under the name of a native Windows launcher.
    // Only the preparation program sees win32. The child processes run normally.
    const root = await project({
      'deploy.json': JSON.stringify({
        entrypoint: 'worker.js',
        compatibilityDate: '2026-10-01',
        modules: [{ name: 'worker.js', type: 'esm', path: 'worker.js' }],
      }),
      'worker.js': 'export default {fetch: () => new Response("ok")}',
      'package.json': JSON.stringify({
        name: 'native-launcher',
        dependencies: { tool: 'file:./tool' },
        scripts: { build: 'node build.cjs' },
      }),
      '.npmrc': 'offline=true\naudit=false\n',
      'tool/package.json': JSON.stringify({ name: 'tool', version: '1.0.0' }),
      'build.cjs': "require('fs').writeFileSync('built', require('tool/package.json').version)",
    })
    const bin = join(root, 'Tools & Apps')
    await mkdir(bin)
    for (const tool of ['node', 'sh', 'npm']) {
      await symlink(Bun.which(tool)!, join(bin, tool === 'npm' ? 'npm.exe' : tool))
    }
    execFileSync(Bun.which('node')!, ['--input-type=module', '-'], {
      cwd: root,
      input: "const process = Object.create(globalThis.process, { platform: { value: 'win32' } });\n" + sitePreparationScript(),
      env: { HOME: root, PATH: bin },
      timeout: 10_000,
      stdio: 'pipe',
    })
    expect(await readFile(join(root, 'built'), 'utf8')).toBe('1.0.0')
  },
  15_000,
)

test('a static site is prepared from public files only and passes the upload checks', async () => {
  const root = await project({
    'index.html': '<h1>hi</h1>',
    'css/site.css': 'body{}',
    '.env': 'SECRET=1',
    'app.js.map': '{}',
    'freebuff-realtime/worker.js': 'private local-only helper',
  })
  const result = await prepareSiteLocally(root)
  expect(result).toMatchObject({ kind: 'static', manifestPath: 'freebuff-sites-build/manifest.json', usesAuth: false })
  const bundle = await bundleSite(root, result.manifestPath!)
  expect(bundle.entrypoint).toBe('worker.js')
  expect(bundle.assets?.map((asset) => asset.path)).toEqual(['/css/site.css', '/index.html'])
  expect(bundle.spa).toBe(false)
  expect(await readFile(join(root, '.gitignore'), 'utf8')).toContain('/freebuff-sites-build/')
})

test.skipIf(process.platform === 'win32')('invalid manifest fields and paths outside the workspace stop Publish before provisioning', async () => {
  const root = await project({
    'worker.js': 'export default {fetch: () => new Response("ok")}',
    'public/index.html': 'built',
  })
  const manifest = {
    entrypoint: 'index.js',
    compatibilityDate: '2026-10-01',
    modules: [{ name: 'index.js', type: 'esm', path: 'worker.js' }],
    assetsDirectory: 'public',
  }
  const file = join(root, 'deploy.json')
  const invalidManifests = [
    {},
    { ...manifest, compatibilityDate: 'private-detail' },
    { ...manifest, modules: [] },
    { ...manifest, modules: Array(101).fill(manifest.modules[0]) },
    { ...manifest, entrypoint: 'worker.js' }, // The local path is not the module name.
    { ...manifest, modules: [{ ...manifest.modules[0], type: 'text' }] },
    { ...manifest, modules: [...manifest.modules, { name: 'data.txt', type: 'text' }] },
    { ...manifest, assetsDirectory: ['private-detail'] },
    { ...manifest, cache: [] },
    { ...manifest, runtime: 'opennext', cache: {} },
    { ...manifest, runtime: 'opennext', cache: [{ key: `incremental-cache/build/${'a'.repeat(64)}.cache`, path: null }] },
  ]
  const invalidPaths = [
    { assetsDirectory: '.' },
    { assetsDirectory: 'public/../../private-detail' },
    { modules: [{ ...manifest.modules[0], path: '../private-detail.js' }] },
    { runtime: 'opennext', cache: [{ key: `incremental-cache/build/${'a'.repeat(64)}.cache`, path: '../private-detail.json' }] },
  ]
  for (const [content, reason] of [
    ['{"private-detail":', 'manifest_invalid'],
    ['\uFEFF\uFEFF' + JSON.stringify(manifest), 'manifest_invalid'],
    ...invalidManifests.map((input) => [JSON.stringify(input), 'manifest_invalid']),
    ...invalidPaths.map((change) => [
      JSON.stringify({ ...manifest, ...change }),
      'files_outside_workspace',
    ]),
    ...[
      { modules: [{ ...manifest.modules[0], path: './private-detail.js' }] },
      { modules: [
        { name: 'other.js', type: 'esm', path: 'worker.js' },
        { ...manifest.modules[0], path: 'private-detail/server.js' },
      ] },
      { assetsDirectory: './private-detail/client' },
    ].map((change) => [
      JSON.stringify({ ...manifest, ...change }),
      'files_not_found',
    ]),
  ]) {
    await writeFile(file, content)
    const result = await publishSite({
      environment: 'production',
      prepare: () => prepareSiteLocally(root),
      tool: async () => { throw new Error('Unexpected deployment') },
      onEvent: () => {},
    })
    expect(result).toMatchObject({
      type: 'error',
      code: 'deploy_rejected',
      reason,
    })
    expect(sitePublishAutoFixable(result)).toBe(false)
    expect(JSON.stringify(result)).not.toContain('private-detail')
  }
  for (const prefix of ['', '\uFEFF']) {
    await writeFile(file, prefix + JSON.stringify({ ...manifest, assetsDirectory: 'build/../public' }))
    const prepared = await prepareSiteLocally(root)
    const bundle = await bundleSite(root, prepared.manifestPath!)
    expect(bundle.assets?.map((asset) => asset.path)).toEqual(['/index.html'])
  }
})

test('oversized public files stop a first publish before staging or provisioning, without an automatic repair', async () => {
  const root = await project({ 'index.html': 'hi', 'media/clip.mp4': '' })
  const clip = join(root, 'media/clip.mp4')
  await truncate(clip, SITE_MAX_ASSET_BYTES + 1)
  const result = await publishSite({
    environment: 'production',
    prepare: () => prepareSiteLocally(root),
    tool: async () => { throw new Error('Unexpected deployment') },
    onEvent: () => {},
  })
  expect(result).toMatchObject({
    type: 'error',
    code: 'deploy_rejected',
    reason: 'files_asset_bytes',
  })
  expect(sitePublishAutoFixable(result)).toBe(false)
  const staged = join(root, 'freebuff-sites-build/assets/media/clip.mp4')
  expect(existsSync(staged)).toBe(false)
  await truncate(clip, SITE_MAX_ASSET_BYTES)
  await prepareSiteLocally(root)
  expect(statSync(staged).size).toBe(SITE_MAX_ASSET_BYTES)
})

test.skipIf(process.platform === 'win32')('a skipped home page cannot produce a successful static publish', async () => {
  const root = await project({ 'guide/index.html': 'public', '.private': 'private' })
  await symlink('.private', join(root, 'index.html'))
  const result = await publishSite({
    environment: 'production',
    prepare: () => prepareSiteLocally(root),
    tool: async () => { throw new Error('Unexpected deployment') },
    onEvent: () => {},
  })
  expect(result).toMatchObject({ type: 'error', code: 'precheck_failed' })
  if (result.type !== 'error') throw new Error('Expected a precheck failure')
  expect(result.reason ?? sitePublishFailureReason(result.message)).toBe('no_static_index')
  expect(existsSync(join(root, 'freebuff-sites-build/manifest.json'))).toBe(false)

  // A real redirect file can route / without exposing the linked file.
  await writeFile(join(root, '_redirects'), '/ /guide/ 302\n')
  const prepared = await prepareSiteLocally(root)
  const bundle = await bundleSite(root, prepared.manifestPath!)
  expect(bundle.assets?.map((asset) => asset.path).sort()).toEqual(['/_redirects', '/guide/index.html'])
})

test('Publish works beside an unrelated build folder without writing or serving its files', async () => {
  const root = await project({
    'index.html': 'public',
    'freebuff-sites-build/build.log': 'private notes',
    'freebuff-sites-build/assets/internal.txt': 'private data',
  })
  for (let i = 0; i < 2; i++) {
    const result = await prepareSiteLocally(root)
    const bundle = await bundleSite(root, result.manifestPath!)
    expect(bundle.assets?.map((asset) => asset.path)).toEqual(['/index.html'])
    expect(await readFile(join(root, 'freebuff-sites-build/build.log'), 'utf8')).toBe('private notes')
    expect(await readFile(join(root, 'freebuff-sites-build/assets/internal.txt'), 'utf8')).toBe('private data')
    expect(existsSync(join(root, 'freebuff-sites-build/.freebuff-generated'))).toBe(false)
  }
  const ignore = await readFile(join(root, '.gitignore'), 'utf8')
  expect(ignore.trim()).toBe('/freebuff-publish/freebuff-sites-build/')
})

test.skipIf(process.platform === 'win32')('Publish never follows a link to a fallback build folder', async () => {
  const root = await project({ 'index.html': 'public', 'freebuff-sites-build/notes': 'keep' })
  const elsewhere = await project({
    'freebuff-sites-build/.freebuff-generated': 'Freebuff Sites build output\n',
    'freebuff-sites-build/build.log': 'keep',
  })
  await symlink(elsewhere, join(root, 'freebuff-publish'))
  await expect(prepareSiteLocally(root)).rejects.toThrow('not created by Freebuff')
  expect(await readFile(join(elsewhere, 'freebuff-sites-build/build.log'), 'utf8')).toBe('keep')
})

test('a Vite app runs its build script and publishes dist as a single-page app', async () => {
  const root = await project({
    'index.html': '<div id="app"></div>',
    'node_modules/.keep': '',
    'package.json': JSON.stringify({
      name: '@me/cool-app',
      devDependencies: { vite: '^6.0.0', '@freebuff/auth': '1.0.0' },
      scripts: {
        build:
          "node -e \"const f=require('fs');f.mkdirSync('dist/.vite',{recursive:true});f.writeFileSync('dist/index.html','built');f.writeFileSync('dist/.vite/manifest.json','{}')\" # vite build",
      },
    }),
  })
  const result = await prepareSiteLocally(root)
  expect(result).toMatchObject({ kind: 'static', usesAuth: true, name: 'cool-app' })
  const bundle = await bundleSite(root, result.manifestPath!)
  expect(bundle.assets?.map((asset) => asset.path)).toEqual(['/index.html'])
  expect(bundle.spa).toBe(true)
})

// The original starter used an encoded URL as a disk path. Publishing must
// preserve the sibling, the source script and the Worker alongside the client.
test('a shipped starter in a folder with spaces stages only public client files', async () => {
  const cleanup = `// Strips files the Sites uploader refuses (hidden files and source maps)
// from the build output, so \`deploy.json\` can point straight at dist/.
import { readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

function clean(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (name.startsWith('.') || name.endsWith('.map')) {
      rmSync(path, { recursive: true, force: true })
      continue
    }
    if (statSync(path).isDirectory()) clean(path)
  }
}

clean(new URL('../dist', import.meta.url).pathname)
`
  const scripts = { build: 'vite build && node scripts/postbuild.mjs' }
  const pkg = { devDependencies: { vite: '8.3.0' }, scripts }
  const manifest = {
    entrypoint: 'index.js',
    compatibilityDate: '2026-09-29',
    modules: [{ name: 'index.js', type: 'esm', path: './dist/app/index.js' }],
    assetsDirectory: './dist/client',
    spa: true,
    realtime: true,
  }
  const root = await project({
    'My Site/package.json': JSON.stringify(pkg),
    'My Site/scripts/postbuild.mjs': cleanup,
    'My Site/deploy.json': JSON.stringify(manifest),
    'My Site/node_modules/vite/package.json': JSON.stringify({
      name: 'vite', bin: { vite: 'bin/vite.js' },
    }),
    'My Site/node_modules/vite/bin/vite.js': [
      "const fs = require('node:fs')",
      "fs.mkdirSync('dist/app',{recursive:true})",
      "fs.mkdirSync('dist/client',{recursive:true})",
      "fs.writeFileSync('dist/app/index.js','export default {}')",
      "fs.writeFileSync('dist/client/index.html','built')",
      "fs.writeFileSync('dist/client/app.js.map','private')",
      "fs.writeFileSync('dist/client/.env','private')",
    ].join('\n'),
    'My%20Site/dist/keep.map': 'keep',
    'My%20Site/dist/client/keep.map': 'keep',
  })
  const site = join(root, 'My Site')
  const prepared = await prepareSiteLocally(site)
  const bundle = await bundleSite(site, prepared.manifestPath!)
  expect(bundle).toMatchObject({ entrypoint: 'index.js', spa: true, realtime: true })
  expect(bundle.modules[0].contentBase64).toBe(Buffer.from('export default {}').toString('base64'))
  expect(bundle.assets?.map(asset => asset.path)).toEqual(['/index.html'])
  expect(await readFile(join(site, 'scripts/postbuild.mjs'), 'utf8')).toBe(cleanup)
  expect(await readFile(join(site, 'deploy.json'), 'utf8')).toBe(JSON.stringify(manifest))
  expect(await readFile(join(site, 'dist/client/app.js.map'), 'utf8')).toBe('private')
  expect(await readFile(join(root, 'My%20Site/dist/keep.map'), 'utf8')).toBe('keep')

  // The old Bedwars script targeted just the public subdirectory.
  const clientCleanup = cleanup.replace("'../dist'", "'../dist/client'").replaceAll('\n', '\r\n')
  await writeFile(join(site, 'scripts/postbuild.mjs'), clientCleanup)
  const client = await prepareSiteLocally(site)
  const staged = await bundleSite(site, client.manifestPath!)
  expect(staged.assets?.map(asset => asset.path)).toEqual(['/index.html'])
  expect(await readFile(join(root, 'My%20Site/dist/client/keep.map'), 'utf8')).toBe('keep')

  await writeFile(join(site, 'scripts/postbuild.mjs'), cleanup + 'process.exit(1)\n')
  const failure = await prepareSiteLocally(site).catch((error: Error) => sitePublishFailureReason(error.message))
  expect(failure).toBe('postbuild_path')
})

test('an older starter cannot clean a different project with a URL-encoded name', async () => {
  const postbuild = (dir: string) => [
    "import { rmSync } from 'node:fs'",
    "import { join } from 'node:path'",
    "import { fileURLToPath } from 'node:url'",
    'function clean(dir) {',
    "  rmSync(join(dir, 'test-output.map'), { force: true })",
    '}',
    'clean(' + dir + ')',
  ].join('\n')
  const root = await project({
    'My Site/index.html': '<main>Source</main>',
    'My Site/package.json': JSON.stringify({
      name: 'starter',
      devDependencies: { vite: 'file:./vendor/vite' },
      scripts: { build: 'vite build && node scripts/postbuild.mjs' },
    }),
    'My Site/.npmrc': 'offline=true\naudit=false\nfund=false\n',
    'My Site/vendor/vite/package.json': JSON.stringify({
      name: 'vite', version: '6.0.0', bin: { vite: 'build.cjs' },
    }),
    'My Site/vendor/vite/build.cjs': [
      '#!/usr/bin/env node',
      "const fs = require('fs')",
      "fs.mkdirSync('dist', { recursive: true })",
      "fs.writeFileSync('dist/index.html', 'built')",
      "fs.writeFileSync('dist/test-output.map', 'generated')",
    ].join('\n'),
    'My Site/scripts/postbuild.mjs': postbuild("new URL('../dist', import.meta.url).pathname"),
    'My%20Site/dist/test-output.map': 'keep',
  })
  const site = join(root, 'My Site')
  const sibling = join(root, 'My%20Site/dist/test-output.map')
  const failure = await prepareSiteLocally(site).catch((error: Error) => sitePublishFailureReason(error.message))
  expect(await readFile(sibling, 'utf8')).toBe('keep')
  expect(failure).toBe('postbuild_path')

  await writeFile(join(site, 'scripts/postbuild.mjs'), postbuild("fileURLToPath(new URL('../dist', import.meta.url))"))
  expect((await prepareSiteLocally(site)).kind).toBe('static')
  expect(existsSync(join(site, 'dist/test-output.map'))).toBe(false)
  expect(await readFile(sibling, 'utf8')).toBe('keep')
}, 20_000)

// npm can report success after saving a dev dependency it never installed.
// Keep each command's install options and supply a local package offline.
test.skipIf(process.platform === 'win32')(
  'npm installs the pinned build tools even when the project omits dev dependencies',
  async () => {
    for (const { command, args } of [
      nextInstallInvocation('npm', process.platform),
      packageInvocation('npm', 'wrangler', process.platform),
    ]) {
      const root = await project({
        'package.json': JSON.stringify({ name: 'build-tools', private: true }),
        '.npmrc': 'omit=dev\noffline=true\naudit=false\nfund=false\n',
        'tool/package.json': JSON.stringify({ name: 'wrangler', version: '1.0.0' }),
      })
      const options = args.filter((arg) => !arg.includes('@'))
      execFileSync(command, [...options, 'file:./tool'], { cwd: root, timeout: 10_000 })
      expect(existsSync(join(root, 'node_modules/wrangler/package.json'))).toBe(true)
    }
  },
  30_000,
)

test('the parallel Vue build restores its runner and still checks the project before publishing dist', async () => {
  const root = await project({
    'index.html': '<main>Source</main>',
    'dist/index.html': '<main>Stale</main>',
    'node_modules/.keep': '',
    '.npmrc': 'omit=dev\noffline=true\naudit=false\nfund=false\n',
    'vendor/vue/package.json': JSON.stringify({ name: 'vue', version: '3.5.0' }),
    'vendor/vite/package.json': JSON.stringify({ name: 'vite', version: '8.0.0' }),
    'vendor/runner/package.json': JSON.stringify({
      name: 'npm-run-all2', version: '9.1.0', bin: { 'run-p': 'run.cjs' },
    }),
    'vendor/runner/run.cjs': '#!/usr/bin/env node\n',
    'package.json': JSON.stringify({
      dependencies: { vue: 'file:./vendor/vue', vite: 'file:./vendor/vite' },
      devDependencies: { 'npm-run-all2': 'file:./vendor/runner' },
      scripts: {
        prebuild: 'node -e "process.exit(1)"',
        build: 'run-p type-check "build-only {@}" --',
        'build-only': 'vite build',
        'type-check': 'vue-tsc --build',
      },
    }),
  })
  const result = await prepareSiteLocally(root).catch((error: Error) =>
    sitePublishFailureReason(error.message),
  )
  expect(result).toBe('failed_build_script')
  expect(existsSync(join(root, 'node_modules/npm-run-all2/package.json'))).toBe(true)
})

test.skipIf(process.platform === 'win32' || !Bun.which('node') || !Bun.which('npm'))(
  'Publish builds a restored Vite app without an executable link, but never bypasses a project check',
  async () => {
    const pkg = { devDependencies: { vite: '^6' }, scripts: { build: 'vite build' } }
    const root = await project({
      'index.html': 'source',
      'package.json': JSON.stringify(pkg),
      'node_modules/vite/package.json': JSON.stringify({ name: 'vite', bin: { vite: 'bin/vite.js' } }),
      'node_modules/vite/bin/vite.js': [
        '#!/usr/bin/env node',
        "if (process.argv[2] !== 'build') process.exit(1)",
        "const fs = require('node:fs')",
        "fs.mkdirSync('dist', { recursive: true })",
        "fs.writeFileSync('dist/index.html', 'built')",
      ].join('\n'),
    })
    // Keep any unrelated Vite on the test runner's PATH out of this checkout.
    const bin = join(root, 'node_modules/.bin')
    await mkdir(bin)
    for (const tool of ['node', 'npm', 'sh'])
      await symlink(Bun.which(tool)!, join(bin, tool))
    await symlink('../vite/bin/vite.js', join(bin, 'vite'))
    const prepare = () => execFileSync(Bun.which('node')!, ['--input-type=module', '-'], {
      cwd: root,
      input: sitePreparationScript(),
      env: { HOME: root, PATH: bin },
      encoding: 'utf8',
      stdio: 'pipe',
    })
    const result = parseSitePreparationOutput(prepare())
    const bundle = await bundleSite(root, result.manifestPath!)
    expect(Buffer.from(bundle.assets![0]!.contentBase64, 'base64').toString()).toBe('built')
    const prebuild = `node -e "require('fs').writeFileSync('check', 'failed'); process.exit(1)"`
    await writeFile(join(root, 'package.json'), JSON.stringify({
      ...pkg, scripts: { ...pkg.scripts, prebuild },
    }))
    expect(prepare).toThrow()
    expect(await readFile(join(root, 'check'), 'utf8')).toBe('failed')

    // The project template gates Vite on tsc. A restored checkout may
    // have both packages but neither launcher, and a stale dist from before.
    const typedBuild = (build: string) => writeFile(join(root, 'package.json'), JSON.stringify({
      devDependencies: { ...pkg.devDependencies, typescript: '^5' },
      scripts: { build },
    }))
    const compiler = join(root, 'node_modules/typescript')
    await mkdir(join(compiler, 'bin'), { recursive: true })
    await writeFile(join(compiler, 'package.json'), JSON.stringify({
      name: 'typescript', bin: { tsc: './bin/tsc' },
    }))
    for (const [build, flag] of [
      ['tsc -b && vite build', '-b'],
      ['tsc --noEmit&&vite build', '--noEmit'],
      ['tsc --build && vite build', '--build'],
    ] as const) {
      await typedBuild(build)
      await writeFile(join(compiler, 'bin/tsc'),
        `if (process.argv[2] !== '${flag}' || !require('fs').existsSync('valid')) process.exit(1)`)
      expect(prepare).toThrow()
      await writeFile(join(root, 'valid'), '')
      await rm(join(root, 'dist'), { recursive: true })
      expect(parseSitePreparationOutput(prepare()).kind).toBe('static')
      await rm(join(root, 'valid'))
    }
    await writeFile(join(root, 'valid'), '')
    await typedBuild('tsc --build && vite build && node -e "process.exit(1)"')
    expect(prepare).toThrow()
  },
)

// Bun must restore its own link and run the whole build, including cleanup.
const starterBuilds = [
  'vite build',
  'vite build && bun scripts/build-worker.ts',
  'vite build && bun scripts/build-worker.ts && vite build --config vite.worker.config.ts',
]
test.each(starterBuilds)('restored Bun starter without a Vite link runs %s and cleanup', async (build) => {
  const worker = 'export default {fetch: (req, env) => env.ASSETS.fetch(req)}'
  const root = await project({
    'deploy.json': JSON.stringify({
      entrypoint: 'index.js',
      compatibilityDate: '2026-10-01',
      modules: [{ name: 'index.js', type: 'esm', path: 'worker.js' }],
      assetsDirectory: 'dist',
    }),
    ...(build === 'vite build'
      ? { 'worker.js': worker }
      : { 'scripts/build-worker.ts': `await Bun.write("worker.js", ${JSON.stringify(worker)})` }),
    'package.json': JSON.stringify({
      name: 'restored-starter',
      devDependencies: { vite: 'file:./vendor/vite' },
      scripts: { build: build + ' && node scripts/postbuild.mjs' },
    }),
    'vendor/vite/package.json': JSON.stringify({
      name: 'vite', version: '8.3.0', bin: { vite: 'bin/vite.js' },
    }),
    'vendor/vite/bin/vite.js': [
      '#!/usr/bin/env node',
      "const fs = require('node:fs')",
      "fs.mkdirSync('dist', { recursive: true })",
      "fs.writeFileSync('dist/index.html', 'built')",
      "fs.writeFileSync('dist/app.js.map', 'private')",
    ].join('\n'),
    'scripts/postbuild.mjs': "import { unlinkSync } from 'node:fs'; unlinkSync('dist/app.js.map')",
  })
  execFileSync('bun', ['install'], { cwd: root, stdio: 'pipe' })
  const lock = await readFile(join(root, 'bun.lock'), 'utf8')
  await rm(join(root, 'node_modules/.bin'), { recursive: true })
  // A Vite on the test runner's PATH would mask the missing launcher.
  await withoutInstalledBun(root, resolve(Bun.which('node')!, '..'), async () => {
    const result = await prepareSiteLocally(root)
    const bundle = await bundleSite(root, result.manifestPath!)
    expect(bundle.assets?.map((asset) => asset.path)).toEqual(['/index.html'])
    expect(await readFile(join(root, 'bun.lock'), 'utf8')).toBe(lock)
    await writeFile(join(root, 'scripts/postbuild.mjs'), 'process.exit(1)')
    await rm(join(root, 'node_modules/.bin'), { recursive: true })
    await expect(prepareSiteLocally(root)).rejects.toThrow('running the build script')
  })
})

// Use the real package managers with an offline build executable to exercise
// dev dependency selection and executable linking on a production-only checkout.
test.each([
  // pnpm isn't a prerequisite for the repo. Exercise its real lockfile where installed.
  ...(process.platform !== 'win32' && Bun.which('pnpm')
    ? [
        ['pnpm', 'vite build'],
        ['pnpm', 'pnpm exec vite build'],
        ['pnpm', 'pnpm build:client'],
      ]
    : []),
  ['bun', 'vite build'],
  ['bun', 'bun build:client'],
  ['npm', 'vite build'],
  ['npm', 'npm exec -- vite build'],
  ['npm', 'npm run build:client'],
  ['npm', 'npm run build:web'],
  ['npm', 'npm run build-only'],
  ['npm', 'tsc -b && npm run build:client'],
  ['npm', 'npx tsc -b && npm run build:client'],
  ['npm', 'tsc -b && vite build'],
  ['npm', 'tsc -b && npx vite build'],
  ['npm', 'tsc -b&&vite build&&node --version'],
  ['npm', 'tsc -b&&npm exec -- vite build&&node --version'],
  ['npm', 'tsc --noEmit -p tsconfig.app.json && vite build'],
  ['npm', 'vue-tsc --build --force && vite build'],
])('Publish restores missing %s dev dependencies for %s', async (manager, build) => {
  const vite = 'file:./vendor/vite'
  // The type check can carry a package runner (`npx tsc -b && ...`), so read
  // its name the way SITE_VITE_BUILD_SCRIPT and SITE_VITE_BUILD_ALIAS do.
  const targets: Record<string, string> = {
    'build:client': 'vite build',
    'build:web': 'tsc -b && vite build',
    'build-only': 'tsc -b && npm exec -- vite build',
  }
  const check = /^(?:(?:npx|npm\s+exec(?:\s+--)?|pnpm\s+exec|bunx)\s+)?(tsc|vue-tsc)\b/.exec(
    targets[build.replace(/^npm run /, '')] ?? build,
  )?.[1]
  const compiler = check === 'vue-tsc' ? 'vue-tsc' : 'typescript'
  const bin = compiler === 'typescript' ? 'tsc' : 'vue-tsc'
  const root = await project({
    'index.html': '<main>Source</main>',
    ...(manager === 'bun'
      ? { 'node_modules/.keep': '' }
      : manager === 'pnpm'
        ? { '.npmrc': 'offline=true\n' }
        : {
            '.npmrc': 'omit=dev\noffline=true\naudit=false\nfund=false\n',
            'node_modules/.package-lock.json': '{}',
          }),
    'package.json': JSON.stringify({
      name: 'partial-install',
      ...(manager === 'bun' ? { packageManager: 'bun@1.3.14' } : {}),
      ...(manager === 'pnpm'
        ? { dependencies: { typescript: 'file:./vendor/typescript' } }
        : {}),
      ...(check
        ? { dependencies: { vite }, devDependencies: { [compiler]: 'file:./vendor/typescript' } }
        : { devDependencies: { vite } }),
      scripts: { build, ...targets },
    }),
    'vendor/typescript/package.json': JSON.stringify({
      name: compiler, version: '5.9.3', bin: { [bin]: 'tsc.cjs' },
    }),
    'vendor/typescript/tsc.cjs': '#!/usr/bin/env node\n',
    'vendor/vite/package.json': JSON.stringify({
      name: 'vite',
      version: '6.0.0',
      bin: { vite: 'build.cjs' },
    }),
    'vendor/vite/build.cjs': [
      '#!/usr/bin/env node',
      "const fs = require('node:fs')",
      "fs.mkdirSync('dist', { recursive: true })",
      "fs.writeFileSync('dist/index.html', '<main>Built</main>')",
    ].join('\n'),
  })
  const lock = join(root, 'pnpm-lock.yaml')
  let original: string | undefined
  if (manager === 'pnpm') {
    execFileSync('pnpm', ['install', '--prod', '--offline', '--no-frozen-lockfile'], {
      cwd: root,
      timeout: 10_000,
    })
    original = await readFile(lock, 'utf8')
    expect(existsSync(join(root, 'node_modules/.bin/vite'))).toBe(false)
  }
  const result = await prepareSiteLocally(root)
  const bundle = await bundleSite(root, result.manifestPath!)
  if (original !== undefined) expect(await readFile(lock, 'utf8')).toBe(original)
  expect(bundle.assets?.map((asset) => asset.path)).toEqual(['/index.html'])
  expect(
    Buffer.from(bundle.assets![0]!.contentBase64, 'base64').toString(),
  ).toBe('<main>Built</main>')
  expect(existsSync(join(root, 'package-lock.json'))).toBe(false)
  expect(existsSync(join(root, 'bun.lock'))).toBe(false)
}, 30_000)

test('a Wrangler Worker is bundled with its assets and declared storage', async () => {
  const root = await project({
    'package.json': JSON.stringify({ name: 'edge', devDependencies: { wrangler: '4' } }),
    'src/index.ts':
      "import { answer } from './answer'\nexport default { fetch: (_req: Request, env: { ASSETS: { fetch(r: Request): Promise<Response> } }) => Response.json({ answer }) }\n",
    'src/answer.ts': 'export const answer: number = 42\n',
    'public/index.html': '<h1>assets</h1>',
    'wrangler.jsonc': `{
      // A comment the parser must tolerate.
      "name": "edge", "main": "src/index.ts", "compatibility_date": "2026-09-01",
      "compatibility_flags": ["nodejs_compat"],
      "assets": { "directory": "./public", "binding": "ASSETS" },
      "d1_databases": [{ "binding": "DB", "database_name": "x", "database_id": "00000000-0000-0000-0000-000000000000" }],
    }`,
  })
  // The monorepo's own Wrangler stands in for the project's installed one.
  await symlink(resolve(import.meta.dir, '../../../../node_modules'), join(root, 'node_modules'))
  const result = await prepareSiteLocally(root)
  expect(result).toMatchObject({ kind: 'worker', storage: { d1: ['DB'], r2: [] } })
  const bundle = await bundleSite(root, result.manifestPath!)
  expect(bundle.entrypoint).toBe('index.js')
  expect(bundle.compatibilityFlags).toEqual(['nodejs_compat'])
  expect(bundle.assets?.map((asset) => asset.path)).toEqual(['/index.html'])
}, 60_000)

test('an unbundled Wrangler Worker keeps its .mjs entry alongside imported modules', async () => {
  const root = await project({
    'package.json': JSON.stringify({ name: 'edge', devDependencies: { wrangler: '4' } }),
    'wrangler.json': JSON.stringify({
      name: 'edge',
      main: 'src/worker.mjs',
      compatibility_date: '2026-09-01',
      no_bundle: true,
      find_additional_modules: true,
      rules: [{ type: 'ESModule', globs: ['**/*.mjs'], fallthrough: true }],
    }),
    'src/worker.mjs': "import { answer } from './answer.mjs'; export default { fetch: () => Response.json(answer) }",
    'src/answer.mjs': 'export const answer = 42',
  })
  await symlink(resolve(import.meta.dir, '../../../../node_modules'), join(root, 'node_modules'))
  const result = await prepareSiteLocally(root)
  const bundle = await bundleSite(root, result.manifestPath!)
  expect(bundle.entrypoint).toBe('worker.mjs')
  expect(bundle.modules.map((module) => module.name).sort()).toEqual(['answer.mjs', 'worker.mjs'])
}, 60_000)

test('unsupported project diagnostics accept only known labels from VM output', () => {
  const marker = 'FREEBUFF_SITE_PROJECT_ISSUE:'
  expect(parseSiteProjectIssue(marker + 'vite_alias\n')).toBe('vite_alias')
  expect(parseSiteProjectIssue(marker + 'vite_alias/private/file')).toBeUndefined()
  expect(parseSiteProjectIssue(marker + 'constructor')).toBeUndefined()
})

test('a project with nothing to publish at its root names the folder that holds the site', async () => {
  const nested = await project({
    'README.md': '# notes\n',
    'web/package.json': JSON.stringify({ name: 'web', dependencies: { vite: '5' } }),
    'web/index.html': '<h1>site</h1>',
  })
  await expect(prepareSiteLocally(nested)).rejects.toThrow(
    'but web/ does: publish that folder instead',
  )
  const several = await project({
    'README.md': '# notes\n',
    'app/index.html': '<h1>app</h1>',
    'web/package.json': JSON.stringify({ name: 'web' }),
  })
  await expect(prepareSiteLocally(several)).rejects.toThrow(
    'These do: app/, web/ — publish one of them',
  )
  // The opening sentence is the wire token an installed Desktop passes on.
  expect(
    sitePublishFailureReason(
      'Freebuff could not find a supported website in this project. Publish supports static sites, Vite apps, Next.js and Cloudflare Workers projects. This folder has no package.json and no index.html, but web/ does: publish that folder instead.',
    ),
  ).toBe('unsupported_project')
}, 30_000)

test('a project with nothing to publish anywhere says so without naming a folder', async () => {
  const empty = await project({ 'README.md': '# notes\n', 'docs/notes.md': 'text\n' })
  await expect(prepareSiteLocally(empty)).rejects.toThrow(
    'This folder has no package.json and no index.html.',
  )
  // A folder name is the owner's own text: only a plain short name is echoed.
  const odd = await project({ 'README.md': '# notes\n', 'my site!/index.html': '<h1>x</h1>' })
  const refusal = await prepareSiteLocally(odd).then(
    () => '',
    (error: Error) => error.message,
  )
  expect(refusal).toContain('This folder has no package.json and no index.html.')
  expect(refusal).not.toContain('publish that folder instead')
}, 30_000)

test('every other unsupported shape names the one thing to change', async () => {
  // The opening sentence is the wire token (sitePublishFailureReason); the
  // detail after it is what tells the owner which of the shapes they are in.
  for (const [files, detail] of [
    [{ 'index.html': '<h1>x</h1>', 'package.json': JSON.stringify({ name: 'x', scripts: { build: 'tsc' } }) },
      'has an index.html, but its package.json has no vite build'],
    [{ 'package.json': JSON.stringify({ name: 'x', dependencies: { lodash: '4' } }) },
      'no Vite, Next.js or Cloudflare Workers setup, and no index.html beside it'],
    [{ 'package.json': JSON.stringify({ name: 'x', dependencies: { express: '4' } }) },
      'runs its own Node server (express)'],
    [{ 'package.json': JSON.stringify({ name: 'x', dependencies: { next: '15' }, scripts: { build: 'tsc' } }) },
      'neither its build nor its dev script runs next build'],
    [{ 'package.json': JSON.stringify({ name: 'x', devDependencies: { vite: '5' }, scripts: { build: 'vite build' } }) },
      'no index.html at this folder root for it to build from'],
    [{ 'index.html': '<h1>x</h1>', 'package.json': JSON.stringify({ name: 'x', devDependencies: { vite: '5' } }) },
      'package.json has no build script. Add "build": "vite build"'],
    [{ 'index.html': '<h1>x</h1>', 'package.json': JSON.stringify({ name: 'x', devDependencies: { vite: '5' }, scripts: { build: 'webpack' } }) },
      'the build script does not run vite build'],
  ] as const) {
    const refusal = await prepareSiteLocally(await project({ ...files })).then(
      () => '',
      (error: Error) => error.message,
    )
    expect(refusal).toContain('Freebuff could not find a supported website in this project.')
    expect(sitePublishFailureReason(refusal)).toBe('unsupported_project')
    expect(refusal).toContain(detail)
  }
}, 60_000)

test.skipIf(process.platform === 'win32')('Publish distinguishes a linked gitignore from a missing Worker package before deployment', async () => {
  const site = await project({ 'index.html': 'home', 'owner.txt': 'keep' })
  await symlink('owner.txt', join(site, '.gitignore'))
  const worker = await project({ 'wrangler.json': '{}' })
  for (const [root, reason] of [
    [site, 'gitignore_symlink'],
    [worker, 'worker_missing_package'],
  ] as const) {
    const result = await publishSite({
      environment: 'preview',
      prepare: () => prepareSiteLocally(root),
      tool: async () => { throw new Error('Unexpected deployment') },
      onEvent: () => {},
    })
    expect(result).toMatchObject({ type: 'error', code: 'precheck_failed' })
    if (result.type !== 'error') throw new Error('Expected a precheck failure')
    expect(result.reason ?? sitePublishFailureReason(result.message)).toBe(reason)
  }
  expect(await readFile(join(site, 'owner.txt'), 'utf8')).toBe('keep')
})

test('unsupported projects and Worker features are refused with a reason', async () => {
  await expect(
    prepareSiteLocally(await project({ 'package.json': JSON.stringify({ dependencies: { express: '4' } }) })),
  ).rejects.toThrow('could not find a supported website')
  const kv = await project({
    'package.json': JSON.stringify({ devDependencies: { wrangler: '4' } }),
    'src/index.js': 'export default { fetch: () => new Response("x") }\n',
    'wrangler.json': JSON.stringify({
      name: 'kv', main: 'src/index.js', compatibility_date: '2026-09-01',
      kv_namespaces: [{ binding: 'KV', id: 'abc' }],
    }),
  })
  await symlink(resolve(import.meta.dir, '../../../../node_modules'), join(kv, 'node_modules'))
  await expect(prepareSiteLocally(kv)).rejects.toThrow('KV namespaces')
}, 60_000)

test('automatic Worker publishing includes only the managed realtime binding and refuses custom Durable Objects', async () => {
  const binding = {
    name: 'REALTIME',
    class_name: 'FreebuffRealtime',
    script_name: 'freebuff-sites-realtime-local',
  }
  const config = {
    name: 'realtime-app',
    main: 'src/index.js',
    compatibility_date: '2026-10-01',
    durable_objects: { bindings: [binding] },
  }
  const root = await project({
    'package.json': JSON.stringify({
      name: 'realtime-app',
      devDependencies: { wrangler: '4' },
    }),
    'src/index.js': 'export default { fetch: () => new Response("ok") };\n',
    'wrangler.json': JSON.stringify(config),
  })
  await symlink(
    resolve(import.meta.dir, '../../../../node_modules'),
    join(root, 'node_modules'),
  )
  const result = await prepareSiteLocally(root)
  expect((await bundleSite(root, result.manifestPath!)).realtime).toBe(true)
  for (const invalid of [
    { ...binding, script_name: 'someone-elses-worker' },
    { ...binding, class_name: 'Custom' },
    { ...binding, name: 'CUSTOM' },
  ]) {
    await writeFile(
      join(root, 'wrangler.json'),
      JSON.stringify({ ...config, durable_objects: { bindings: [invalid] } }),
    )
    await expect(prepareSiteLocally(root)).rejects.toThrow(
      'custom Durable Objects',
    )
  }
}, 60_000)

test('Next.js is left to sites_prepare_next with its declared storage', async () => {
  const root = await project({
    'package.json': JSON.stringify({ name: 'n', dependencies: { next: '16.4.1' }, scripts: { build: 'next build' } }),
    'wrangler.toml': [
      'name = "n"',
      '[[d1_databases]]',
      'binding = "DB"',
      '[[r2_buckets]]',
      'binding = "NEXT_INC_CACHE_R2_BUCKET"',
      '[[r2_buckets]]',
      'binding = "FILES"',
    ].join('\n'),
  })
  expect(await prepareSiteLocally(root)).toMatchObject({
    kind: 'next',
    storage: { d1: ['DB'], r2: ['FILES'] },
  })
  await expect(readFile(join(root, '.gitignore'))).rejects.toThrow()

  await writeFile(
    join(root, 'wrangler.toml'),
    [
      'name = "n"',
      '  [[ d1_databases ]] # application database',
      "binding = 'APP_DB'",
      'database_name = "local-db"',
      '[[r2_buckets]]',
      'binding = "NEXT_INC_CACHE_R2_BUCKET"',
      'bucket_name = "cache"',
      '[[\tr2_buckets\t]]',
      'binding = "UPLOADS" # public uploads',
      'bucket_name = "local-files"',
      '[[ env.dev.d1_databases ]]',
      'binding = "DEV_DB"',
      'database_name = "dev-db"',
    ].join('\r\n'),
  )
  expect(await prepareSiteLocally(root)).toMatchObject({
    kind: 'next',
    storage: { d1: ['APP_DB'], r2: ['UPLOADS'] },
  })

  // An incomplete bucket entry cannot borrow a name from the next table.
  await writeFile(
    join(root, 'wrangler.toml'),
    '[[ r2_buckets ]]\nbucket_name = "files"\n[vars]\nbinding = "UNRELATED"\n',
  )
  expect((await prepareSiteLocally(root)).storage).toEqual({ d1: [], r2: [] })

  await writeFile(
    join(root, 'wrangler.toml'),
    [
      '[vars]',
      '# """ in a comment does not start a string',
      "LITERAL = '''",
      '[[d1_databases]]',
      'binding = "EXAMPLE_DB"',
      "'''",
      'EXAMPLE = """',
      '[[ r2_buckets ]]',
      'binding = "SPACED_EXAMPLE"',
      '[[r2_buckets]]',
      'binding = "COMPACT_EXAMPLE"',
      '"""',
      '[[ r2_buckets ]]',
      'binding = "UPLOADS"',
      'bucket_name = "my-uploads"',
      '[[d1_databases]]',
      'binding = "DB"',
    ].join('\n'),
  )
  expect((await prepareSiteLocally(root)).storage).toEqual({ d1: ['DB'], r2: ['UPLOADS'] })

  const openNextScript = await project({
    'package.json': '\uFEFF' + JSON.stringify({
      name: 'n-opennext',
      dependencies: { next: '16.4.1', '@opennextjs/cloudflare': '^1' },
      scripts: { build: 'opennextjs-cloudflare build' },
    }),
    'wrangler.jsonc': '\uFEFF// App bindings\r\n' + JSON.stringify({
      name: 'n-opennext',
      d1_databases: [{ binding: 'DB' }],
      r2_buckets: [{ binding: 'NEXT_INC_CACHE_R2_BUCKET' }, { binding: 'FILES' }],
    }),
  })
  expect(await prepareSiteLocally(openNextScript)).toMatchObject({
    kind: 'next',
    storage: { d1: ['DB'], r2: ['FILES'] },
  })

  const chainedNextBuild = await project({
    'package.json': JSON.stringify({
      name: 'n-chained',
      dependencies: { next: '16.4.1' },
      scripts: { build: 'next build&&echo done' },
    }),
  })
  expect(await prepareSiteLocally(chainedNextBuild)).toMatchObject({
    kind: 'next',
    storage: { d1: [], r2: [] },
  })
})

test('preparation output is validated before it is trusted', () => {
  expect(() =>
    parseSitePreparationOutput(
      'FREEBUFF_SITE_RESULT:' + JSON.stringify({ kind: 'static', usesAuth: false, storage: { d1: ['lower'], r2: [] }, manifestPath: 'm' }),
    ),
  ).toThrow()
})

// Projects allow 100 characters; installed Desktops' Electron and both Publish
// routes refuse a site name over 80, so a longer project could not publish.
test('a project name of up to 100 characters becomes a site name every Publish route accepts', () => {
  const names = {
    ['A'.repeat(79) + ' ' + 'B'.repeat(20)]: 'A'.repeat(79),
    ['x'.repeat(79) + '\u{1F600}' + 'y'.repeat(19)]: 'x'.repeat(79),
    ['  My project  ']: 'My project',
  }
  for (const [name, expected] of Object.entries(names)) {
    expect(name.length).toBeLessThanOrEqual(100)
    expect(sitePublishName(name)).toBe(expected)
  }
  expect(sitePublishName('   ')).toBeUndefined()
  expect(sitePublishName(undefined)).toBeUndefined()
})

test('the progress stream round-trips and a stream that ends early is an error', async () => {
  const events: SitePublishEvent[] = []
  const response = sitePublishResponse(async (onEvent) => {
    onEvent({ type: 'stage', stage: 'building' })
    onEvent({ type: 'done', siteId: SITE, environment: 'preview', url: 'https://x.page' })
  }, new AbortController().signal)
  expect(await readSitePublishStream(response, (event) => events.push(event))).toEqual({
    type: 'done', siteId: SITE, environment: 'preview', url: 'https://x.page',
  })
  expect(events[0]).toEqual({ type: 'stage', stage: 'building' })
  const early = sitePublishResponse(async () => {}, new AbortController().signal)
  expect((await readSitePublishStream(early)).type).toBe('error')
  const refused = Response.json({ error: 'This chat is already publishing.' }, { status: 409 })
  expect(await readSitePublishStream(refused)).toEqual({ type: 'error', code: 'refused', message: 'This chat is already publishing.' })
})

test('a refusal to replace another chat’s deploy reaches the button with what to confirm', async () => {
  const replace = { chatId: 'chat-0', chatTitle: 'Build MARAH', url: 'https://marah.freebuff.page' }
  const response = sitePublishResponse(async (onEvent) => {
    onEvent({ type: 'error', message: 'Replace?', replace })
  }, new AbortController().signal)
  expect(await readSitePublishStream(response)).toEqual({ type: 'error', message: 'Replace?', replace })
  const malformed = sitePublishResponse(async (onEvent) => {
    onEvent({ type: 'error', message: 'Replace?', replace: { chatId: 1 } as never })
  }, new AbortController().signal)
  expect(await readSitePublishStream(malformed)).toEqual({ type: 'error', message: 'Replace?' })
})

test('a failure’s reason token survives the stream; anything else is dropped', async () => {
  const response = sitePublishResponse(async (onEvent) => {
    onEvent({ type: 'error', code: 'deploy_rejected', reason: 'sites_usage_limit', message: 'Limit.' })
  }, new AbortController().signal)
  expect(await readSitePublishStream(response)).toEqual({ type: 'error', code: 'deploy_rejected', reason: 'sites_usage_limit', message: 'Limit.' })
  const prose = sitePublishResponse(async (onEvent) => {
    onEvent({ type: 'error', code: 'deploy_rejected', reason: 'Your key sk-123 was refused', message: 'Limit.' })
  }, new AbortController().signal)
  expect(await readSitePublishStream(prose)).toEqual({ type: 'error', code: 'deploy_rejected', message: 'Limit.' })
  expect(sitePublishReasonToken('cf_asset upload', 100324)).toBe('cf_asset_upload_100324')
  expect(sitePublishReasonToken('sites', 'x'.repeat(80))).toHaveLength(64)
})

test.skipIf(process.platform === 'win32')(
  'a Bun project builds locally even when Bun is not on PATH by using bundled FREEBUFF_BUN',
  async () => {
  const root = await project({
    'index.html': '<div id="app"></div>',
    'bun.lock': '',
    'node_modules/.keep': '',
    'package.json': JSON.stringify({
      name: 'bun-app',
      devDependencies: { vite: '^6.0.0' },
      scripts: {
        build:
          "node -e \"const f=require('fs');f.mkdirSync('dist',{recursive:true});f.writeFileSync('dist/index.html','bun-built')\" # vite build",
      },
    }),
  })
  const nodeExe = process.platform === 'win32' ? 'node.exe' : 'node'
  const nodeDir = resolve(
    process.env.PATH?.split(delimiter).find((dir) => {
      try {
        return dir && statSync(join(dir, nodeExe)).isFile()
      } catch {
        return false
      }
    }) ?? '/usr/local/bin',
  )
  await withoutInstalledBun(root, nodeDir, async () => {
    const result = await prepareSiteLocally(root)
    expect(result).toMatchObject({ kind: 'static', name: 'bun-app' })
    expect(await readFile(join(root, 'freebuff-sites-build/assets/index.html'), 'utf8')).toBe('bun-built')
  })
},
)

/** PATH is only `path`, and HOME has no ~/.bun: the Bun running this test is Desktop's bundled one. */
async function withoutInstalledBun(home: string, path: string, run: () => Promise<void>) {
  const keys = ['PATH', 'HOME', 'USERPROFILE', 'BUN_INSTALL'] as const
  const previous = keys.map((key) => process.env[key])
  Object.assign(process.env, { PATH: path, HOME: home, USERPROFILE: home })
  delete process.env.BUN_INSTALL
  try {
    await run()
  } finally {
    keys.forEach((key, index) => {
      if (previous[index] === undefined) delete process.env[key]
      else process.env[key] = previous[index]
    })
  }
}

test('Publish uses Desktop’s selected baseline Bun even for nested build commands', async () => {
  const root = await project({
    'index.html': '',
    'node_modules/.keep': '',
    'package.json': JSON.stringify({
      name: 'baseline-app', packageManager: 'bun@1.4.2', devDependencies: { vite: '6' },
      scripts: { build: 'bun build-site.js vite build' },
    }),
    'build-site.js': `import { mkdirSync, writeFileSync } from 'node:fs'
      mkdirSync('dist')
      writeFileSync('dist/index.html', process.execPath)`,
  })
  const bin = await project({})
  const ext = process.platform === 'win32' ? '.exe' : ''
  const baseline = join(bin, 'bun-baseline' + ext)
  await copyFile(process.execPath, baseline)
  // On a CPU without AVX2 the sibling bun.exe cannot run.
  await writeFile(join(bin, 'bun' + ext), 'incompatible')
  // Use Node for the preparation script. Bun's stdin runner can put its own
  // executable on PATH, hiding the failure when the build looks up Bun.
  const node = Bun.which('node')!
  const nodeBin = await project({})
  const localNode = join(nodeBin, 'node' + ext)
  if (process.platform === 'win32') await copyFile(node, localNode)
  else await symlink(node, localNode)
  const source = pathToFileURL(join(import.meta.dir, '../publish.ts')).href
  const proc = Bun.spawn([
    baseline, '--no-env-file', '-e',
    `import { prepareSiteLocally } from ${JSON.stringify(source)}; await prepareSiteLocally(process.cwd())`,
  ], {
    cwd: root,
    env: { SystemRoot: process.env.SystemRoot, TEMP: tmpdir(), HOME: root, USERPROFILE: root, PATH: nodeBin },
    stderr: 'pipe',
  })
  const error = await new Response(proc.stderr).text()
  expect(await proc.exited, error).toBe(0)
  const builtWith = await readFile(join(root, 'freebuff-sites-build/assets/index.html'), 'utf8')
  expect(builtWith).not.toBe(join(bin, 'bun' + ext))
  expect(existsSync(builtWith), builtWith).toBe(false)
}, 60_000)

test.skipIf(process.platform === 'win32')(
  'with no Node.js, Desktop’s Bun installs and builds an npm project and leaves its package files alone',
  async () => {
    const root = await project({
      'index.html': '<div id="app"></div>',
      'vendor/vite/package.json': JSON.stringify({ name: 'vite', version: '6.0.0' }),
      'package.json': JSON.stringify({
        name: 'npm-app',
        devDependencies: { vite: 'file:./vendor/vite' },
        scripts: {
          build:
            "node -e \"const f=require('fs');f.mkdirSync('dist',{recursive:true});f.writeFileSync('dist/index.html','npm-built')\" # vite build",
        },
      }),
    })
    const packageJson = await readFile(join(root, 'package.json'), 'utf8')
    await withoutInstalledBun(root, await project({}), async () => {
      expect(await prepareSiteLocally(root)).toMatchObject({ kind: 'static', name: 'npm-app' })
    })
    expect(await readFile(join(root, 'freebuff-sites-build/assets/index.html'), 'utf8')).toBe('npm-built')
    expect(statSync(join(root, 'node_modules/vite/package.json')).isFile()).toBe(true)
    expect(await readFile(join(root, 'package.json'), 'utf8')).toBe(packageJson)
    expect(existsSync(join(root, 'bun.lock'))).toBe(false)
  },
  60_000,
)

test.skipIf(process.platform === 'win32')(
  'with no Node.js, a Wrangler Worker is bundled on Desktop’s Bun',
  async () => {
    const root = await project({
      'package.json': JSON.stringify({ name: 'edge', devDependencies: { wrangler: '4' } }),
      'src/index.ts': 'export default { fetch: () => new Response("ok") }\n',
      'wrangler.jsonc': `{
        // A comment the parser must tolerate.
        "name": "edge", "main": "src/index.ts", "compatibility_date": "2026-09-01",
        "d1_databases": [{ "binding": "DB", "database_name": "x", "database_id": "00000000-0000-0000-0000-000000000000" }],
      }`,
    })
    await symlink(resolve(import.meta.dir, '../../../../node_modules'), join(root, 'node_modules'))
    await withoutInstalledBun(root, await project({}), async () => {
      const result = await prepareSiteLocally(root)
      expect(result).toMatchObject({ kind: 'worker', storage: { d1: ['DB'], r2: [] } })
      expect((await bundleSite(root, result.manifestPath!)).entrypoint).toBe('index.js')
    })
  },
  60_000,
)

test('a failing build records its failure detail in freebuff-sites-build/build.log', async () => {
  const root = await project({
    'index.html': '<div id="app"></div>',
    'node_modules/.keep': '',
    'package.json': JSON.stringify({
      name: 'broken-app',
      devDependencies: { vite: '^6.0.0' },
      scripts: { build: 'node -e "process.exit(1)" # vite build' },
    }),
  })
  const failure = await prepareSiteLocally(root).catch((error: Error) => error)
  expect(failure).toBeInstanceOf(Error)
  expect((failure as Error).message).toContain('running the build script')
  expect(sitePublishFailureReason((failure as Error).message)).toBe('failed_build_script')
  const log = await readFile(join(root, 'freebuff-sites-build/build.log'), 'utf8')
  expect(log).toContain('Publishing failed at running the build script')
  expect(log).toContain('command failed')
})

test('only the project’s own build or startup failing is handed to the agent to fix', () => {
  const error = (code: SitePublishFailureCode, message: string, reason?: string) =>
    ({ type: 'error' as const, code, message, ...(reason ? { reason } : {}) })
  expect(sitePublishAutoFixable(error('build_failed', 'Publishing failed while running the build script. Inspect freebuff-sites-build/build.log in the project.'))).toBe(true)
  expect(sitePublishAutoFixable(error('precheck_failed', 'Freebuff could not find a supported website in this project.'))).toBe(true)
  expect(sitePublishAutoFixable(error('cloudflare_startup_failed', 'The Worker failed startup validation.', 'startup_node_builtin'))).toBe(true)
  // A missing runtime or a time limit is not the code's to fix.
  expect(sitePublishAutoFixable(error('precheck_failed', 'This project installs with Bun, but Bun was not found on PATH.'))).toBe(false)
  expect(sitePublishAutoFixable(error('precheck_failed', 'Publishing needs Node.js 20.19 or newer in the workspace PATH.'))).toBe(false)
  expect(sitePublishAutoFixable(error('build_failed', 'Publishing was cancelled or the build exceeded its 15-minute limit.'))).toBe(false)
  // Refusals, limits, Cloudflare's own trouble and another chat's deploy never are.
  expect(sitePublishAutoFixable(error('deploy_rejected', 'Your free hosting allowance includes 20 published sites.', 'sites_usage_limit'))).toBe(false)
  expect(sitePublishAutoFixable(error('cloudflare_rate_limited', 'Cloudflare is rate limiting deployments.'))).toBe(false)
  expect(sitePublishAutoFixable({ type: 'error', code: 'other_chat_deploy', message: 'Replace?', replace: { chatId: 'c', chatTitle: 't', url: 'https://x.page' } })).toBe(false)
  expect(sitePublishAutoFixable({ type: 'error', message: 'No code from an older server.' })).toBe(false)
  expect(sitePublishAutoFixable({ type: 'done', siteId: SITE, environment: 'preview', url: 'https://x.page' })).toBe(false)
})


test('a refused custom domain keeps the server sentence that names the fix', async () => {
  // `invalid_domain` refused 527 requests from 237 distinct owners in the week
  // to 2026-12-23, every one `POST domains`, and the client dropped the
  // server's sentence for one fixed line that told the two biggest causes
  // (a root domain, another provider's domain) nothing they could act on.
  const refusedWith = async (message?: string) => {
    const client = new SitesClient({
      getToken: () => 'token',
      originApp: 'desktop',
      host: 'https://sites.example',
      fetcher: async () =>
        Response.json(
          { error: 'invalid_domain', ...(message ? { message } : {}) },
          { status: 400 },
        ),
      getRetryDelayMs: 0,
    })
    return await client
      .domainAction(SITE, 'production', { action: 'connect', hostname: 'example.com' }, 'request-12345')
      .then(() => null, (e: Error) => e.message)
  }
  for (const sentence of [
    'example.com is a root domain. Add a label in front of it, such as www.example.com.',
    "github.io is another provider's domain, so Freebuff cannot serve a name under it. Connect a domain you own.",
    'Enter the hostname on its own, such as www.example.com, with no https:// and no path.',
  ])
    expect(await refusedWith(sentence)).toBe(sentence)
  // An older server sends no sentence, so the client's own one still stands.
  expect(await refusedWith()).toBe(
    'Enter a subdomain such as www.example.com, without a URL or path. Root domains and platform domains are not supported.',
  )
})

test('a refusal for a missing deploy keeps the server sentence, and the funnel still reads it', async () => {
  // The server writes four sentences for `deploy_required`, each naming what
  // needed the deploy; the client's own fixed one names none of them. Passing
  // the server's on is only safe if the publish funnel still resolves it, so
  // both halves are asserted together.
  const refusedWith = async (message: string) => {
    const client = new SitesClient({
      getToken: () => 'token',
      originApp: 'desktop',
      host: 'https://sites.example',
      fetcher: async () =>
        Response.json({ error: 'deploy_required', message }, { status: 409 }),
      getRetryDelayMs: 0,
    })
    return await client
      .setPublished(SITE, 'production', true, 'request-12345')
      .then(() => null, (e: Error) => e.message)
  }
  for (const sentence of [
    'Deploy this environment before setting secrets.',
    'Deploy this environment before publishing it.',
    'Deploy Production before connecting a domain.',
    'Deploy Production first.',
  ]) {
    expect(await refusedWith(sentence)).toBe(sentence)
    expect(sitePublishFailureReason(sentence)).toBe('sites_deploy_required')
  }
  // An older server sends no sentence, so the client's own one still stands.
  expect(await refusedWith(undefined as unknown as string)).toBe(
    'Deploy this environment first.',
  )
})
