import { describe, expect, test } from 'bun:test'
import { z } from 'zod/v4'

import { SitesClient } from '../client'
import { shouldRetrySitesGet } from '../errors'
import { SITE_ARGS, SITE_RESERVED_BINDINGS, SITE_TOOL_SPECS } from '../tools'

/**
 * Reported 2026-10-14: "All of the `sites_*` tools are broken. Every model says
 * they see 'Could not prepare the Sites request' and can't create Sites."
 *
 * Two halves to that. The published input schemas said `z.string()` where the
 * client enforced a uuid, a binding regex or a length bound, so a model could
 * satisfy the schema and still be refused; and the refusal named nothing, so it
 * could not learn what to change and retried the same call.
 */
const client = new SitesClient({
  getToken: () => undefined,
  host: 'https://example.invalid',
  originApp: 'web',
  fetcher: async () => {
    throw new Error('no request should be attempted for an invalid argument')
  },
})

const run = (tool: string, args: unknown, mode = 'build') =>
  client.runToolWithContext(tool, args, '/workspace', mode) as Promise<{
    error?: string
    message?: string
  }>

test('Next.js preparation runs in the workspace without creating or deploying a site', async () => {
  const calls: unknown[] = []
  const result = {
    manifestPath: 'app/freebuff-sites-build/manifest.json',
    localWranglerConfigPath: 'app/freebuff.wrangler.jsonc',
    logPath: 'app/freebuff-sites-build/build.log',
    runtime: 'opennext' as const,
    nextVersion: '16.4.1',
    adapterVersion: '1.20.12',
  }
  const client = new SitesClient({
    getToken: () => undefined,
    host: 'https://example.invalid',
    originApp: 'desktop',
    fetcher: async () => {
      throw new Error('Preparation must not make hosting requests')
    },
    prepareNext: async (...args) => {
      calls.push(args)
      return result
    },
  })
  const signal = new AbortController().signal
  expect(
    await client.runToolWithContext(
      'sites_prepare_next',
      { projectDirectory: 'app' },
      '/workspace',
      'build',
      signal,
    ),
  ).toEqual(result)
  expect(calls).toEqual([['/workspace', 'app', signal]])
  expect(
    await client.runToolWithContext(
      'sites_prepare_next',
      {},
      '/workspace',
      'plan',
    ),
  ).toMatchObject({ error: 'invalid_site_request' })
  expect(calls).toHaveLength(1)
})

test('realtime preparation runs locally without credentials and Next passes the explicit capability', async () => {
  const calls: unknown[] = []
  const realtimeResult = {
    directory: 'app/freebuff-realtime',
    localWranglerConfigPath: 'app/freebuff-realtime/wrangler.jsonc',
    serverModulePath: 'app/freebuff-realtime/server.js',
    browserModulePath: 'app/freebuff-realtime/browser.js',
    readmePath: 'app/freebuff-realtime/README.md',
    created: [],
    preserved: [],
  }
  const local = new SitesClient({
    getToken: () => undefined,
    host: 'https://example.invalid',
    originApp: 'desktop',
    fetcher: async () => {
      throw new Error('No hosting request is permitted')
    },
    prepareRealtime: async (...args) => {
      calls.push(args)
      return realtimeResult
    },
    prepareNext: async (...args) => {
      calls.push(args)
      return {
        manifestPath: 'manifest.json',
        localWranglerConfigPath: 'wrangler.jsonc',
        logPath: 'build.log',
        runtime: 'opennext',
        nextVersion: '16.4.1',
        adapterVersion: '1.20.12',
      }
    },
  })
  const signal = new AbortController().signal
  expect(
    await local.runToolWithContext(
      'sites_prepare_realtime',
      { projectDirectory: 'app' },
      '/workspace',
      'build',
      signal,
    ),
  ).toEqual(realtimeResult)
  await local.runToolWithContext(
    'sites_prepare_next',
    { realtime: true },
    '/workspace',
    'build',
    signal,
  )
  expect(calls).toEqual([
    ['/workspace', 'app', signal],
    ['/workspace', '.', signal, { realtime: true }],
  ])
  expect(
    await local.runToolWithContext(
      'sites_prepare_realtime',
      {},
      '/workspace',
      'plan',
    ),
  ).toMatchObject({ error: 'invalid_site_request' })
  expect(
    await local.runToolWithContext(
      'sites_prepare_next',
      { realtime: false },
      '/workspace',
      'build',
    ),
  ).toMatchObject({ error: 'invalid_site_request' })
  expect(calls).toHaveLength(2)
})

describe('the published schema is the schema that is enforced', () => {
  // The drift itself: every constraint the client applies must be visible in
  // the JSON Schema the model reads, or a refusal is unexplainable by design.
  test('every spec serialises to JSON Schema with its arguments', () => {
    for (const spec of SITE_TOOL_SPECS) {
      const json = z.toJSONSchema(z.object(spec.shape), { io: 'input' }) as {
        properties?: Record<string, unknown>
      }
      expect(Object.keys(json.properties ?? {})).toEqual(
        Object.keys(spec.shape),
      )
    }
  })

  /**
   * The hosted runtime serializes each spec to JSON Schema, rehydrates it with
   * `zod-from-json-schema` and re-serializes for the provider. A shape that
   * THROWS on the way back is silently replaced by an empty schema, and a model
   * shown a tool with no arguments emits `{}` while the local parse still
   * demands them — every call then dead-ends with exactly the refusal this
   * file is about. Desktop's `harness/tools.test.ts` guards the same thing for
   * the thread tools it folds these into; this keeps the guard next to the
   * specs, so `common` cannot ship a schema that only Desktop's suite rejects.
   */
  test('every spec survives the hosted schema round-trip, keeping its patterns', async () => {
    const { convertJsonSchemaToZod } = await import('zod-from-json-schema')
    for (const spec of SITE_TOOL_SPECS) {
      const original = z.toJSONSchema(z.object(spec.shape), { io: 'input' })
      const roundTripped = z.toJSONSchema(
        convertJsonSchemaToZod(original as never) as never,
        { io: 'input' },
      ) as { properties?: Record<string, { pattern?: string }> }
      expect(Object.keys(roundTripped.properties ?? {})).toEqual(
        Object.keys(spec.shape),
      )
      // `format` and the length bounds do not survive; a pattern does, which is
      // why every constraint a model must satisfy is expressed as one.
      if ('siteId' in spec.shape)
        expect(roundTripped.properties?.siteId.pattern).toContain(
          '[0-9a-fA-F]{8}',
        )
      if (spec.name === 'sites_add_storage' || spec.name === 'sites_set_secret')
        expect(roundTripped.properties?.name.pattern).toBe(
          '^[A-Z][A-Z0-9_]{0,63}$',
        )
    }
  })

  test('siteId publishes the uuid format the client requires', () => {
    const json = z.toJSONSchema(SITE_ARGS.siteId, { io: 'input' }) as {
      format?: string
    }
    expect(json.format).toBe('uuid')
  })

  test('a binding name publishes its pattern, and the reserved list is in its description', () => {
    const json = z.toJSONSchema(SITE_ARGS.bindingName, { io: 'input' }) as {
      pattern?: string
    }
    expect(json.pattern).toBe('^[A-Z][A-Z0-9_]{0,63}$')
    for (const reserved of SITE_RESERVED_BINDINGS) {
      expect(SITE_ARGS.bindingName.description).toContain(reserved)
    }
    // A refinement is dropped by toJSONSchema, so it may never be the only
    // place a model could have learned the rule.
    expect(SITE_ARGS.bindingName.safeParse('ASSETS').success).toBe(false)
    expect(SITE_ARGS.bindingName.safeParse('DB').success).toBe(true)
    expect(SITE_ARGS.bindingName.safeParse('db').success).toBe(false)
  })

  test('a site name publishes its length bounds', () => {
    const json = z.toJSONSchema(SITE_ARGS.siteName, { io: 'input' }) as {
      minLength?: number
      maxLength?: number
    }
    expect(json).toMatchObject({ minLength: 1, maxLength: 80 })
    expect(SITE_ARGS.siteName.safeParse('x'.repeat(81)).success).toBe(false)
  })
})

describe('a rejected argument says which one', () => {
  test('sites_create with a slug for siteId names siteId', async () => {
    const result = await run('sites_create', {
      siteId: 'my-first-site',
      name: 'My Site',
    })
    expect(result.error).toBe('invalid_site_request')
    expect(result.message).toContain('siteId')
    expect(result.message).not.toContain('workspace files')
    // The value the model sent is never echoed back.
    expect(result.message).not.toContain('my-first-site')
  })

  test('sites_add_storage with a lowercase binding names name', async () => {
    const result = await run('sites_add_storage', {
      siteId: '11111111-1111-4111-8111-111111111111',
      environment: 'preview',
      requestId: 'request-0001',
      kind: 'd1',
      name: 'db',
    })
    expect(result.error).toBe('invalid_site_request')
    expect(result.message).toContain('name')
    expect(result.message).not.toContain('workspace files')
  })

  test('an unexpected extra argument is named rather than hidden', async () => {
    const result = await run('sites_create', {
      siteId: '11111111-1111-4111-8111-111111111111',
      name: 'My Site',
      environment: 'production',
    })
    expect(result.error).toBe('invalid_site_request')
    expect(result.message).toContain('environment (unrecognized_keys)')
  })

  test('arguments that are not an object say so instead of a bare check name', async () => {
    const result = await run(
      'sites_deploy',
      JSON.stringify({ siteId: '11111111-1111-4111-8111-111111111111' }),
    )
    expect(result.error).toBe('invalid_site_request')
    expect(result.message).toContain('the arguments object (invalid_type)')
    expect(result.message).not.toContain('11111111')
  })

  test('a Zod failure while preparing files is not blamed on the arguments', async () => {
    // Cloud's bundler parsed a VM refusal as `undefined` (2026-11-08):
    // "Sites rejected these arguments: invalid_type" for valid arguments.
    const requests: string[] = []
    const client = new SitesClient({
      getToken: () => 'token',
      host: 'https://example.invalid',
      originApp: 'web',
      fetcher: async (url) => {
        requests.push(url)
        return Response.json({})
      },
      files: {
        bundle: async () => z.object({}).parse(undefined) as never,
        read: async () => [],
        secret: async () => z.string().max(1).parse('too long'),
      },
    })
    const target = {
      siteId: 'e77a6cb3-0814-431c-83fe-60f8371253e2',
      environment: 'preview',
      requestId: '0f1d3c52-8a4b-4a3e-9d0e-6a8f1f0b7c21',
    }
    const deployed = (await client.runToolWithContext(
      'sites_deploy',
      { ...target, manifestPath: 'deploy/sites-manifest.json' },
      '/workspace',
      'build',
    )) as { error?: string; message?: string }
    expect(deployed.error).toBe('invalid_site_request')
    expect(deployed.message).not.toContain('rejected these arguments')
    expect(deployed.message).toContain('Could not read the site files')
    const secret = (await client.runToolWithContext(
      'sites_set_secret',
      { ...target, name: 'API_KEY', valueFile: '.secret' },
      '/workspace',
      'build',
    )) as { error?: string; message?: string }
    expect(secret.message).toContain('Could not read the secret file')
    expect(secret.message).not.toContain('too long')
    expect(requests).toEqual([])
  })

  test('plan mode and an unknown tool keep their own sentences', async () => {
    const planned = await run(
      'sites_create',
      { siteId: '11111111-1111-4111-8111-111111111111', name: 'My Site' },
      'plan',
    )
    expect(planned.message).toBe(
      'Sites mutations are unavailable in plan mode.',
    )

    const unknown = await run('sites_teleport', {
      siteId: '11111111-1111-4111-8111-111111111111',
      environment: 'preview',
      requestId: 'request-0001',
    })
    expect(unknown.message).toBe('Unknown Sites tool.')
  })

  test('server conflict and limit codes keep their actionable guidance instead of generic 409/429 copy', async () => {
    for (const [status, error, expected] of [
      [409, 'opennext_manifest_required', 'sites_prepare_next'],
      [409, 'opennext_binding_conflict', 'reserved Next.js binding'],
      [409, 'realtime_binding_conflict', 'reserved realtime binding'],
      [409, 'auth_binding_conflict', 'reserved auth variable'],
      [400, 'asset_config_too_large', '128 KiB'],
      [503, 'realtime_dispatcher_not_ready', 'Realtime routing'],
    ] as const) {
      const serverClient = new SitesClient({
        getToken: () => 'token',
        host: 'https://example.invalid',
        originApp: 'web',
        fetcher: async () =>
          Response.json({ error, message: 'server text' }, { status }),
      })
      const result = (await serverClient.runToolWithContext(
        'sites_list',
        {},
        '/workspace',
        'build',
      )) as { error?: string; message?: string }
      expect(result.error).toBe('sites_request_failed')
      expect(result.message).toContain(expected)
      expect(result.message).not.toContain('environment is busy')
    }
  })

  test('a page over the read cap says so, instead of the generic 502 retry copy', async () => {
    // The server answers 502 for every provider-read failure, so the status
    // alone says "temporarily unavailable, try again shortly". For this one
    // the page is simply too big: the same size on every retry.
    const client = (body: Record<string, unknown>) =>
      new SitesClient({
        getToken: () => 'token',
        host: 'https://example.invalid',
        originApp: 'web',
        getRetryDelayMs: 0,
        fetcher: async () => Response.json(body, { status: 502 }),
      })
    const read = async (c: SitesClient) =>
      (await c.runToolWithContext('sites_list', {}, '/workspace', 'build')) as {
        message?: string
      }

    const capped = await read(client({ error: 'sites_data_too_large' }))
    expect(capped.message).toContain('2 MB')
    expect(capped.message).not.toContain('Try again shortly')

    // The server's own sentence wins when it sends one.
    const named = await read(
      client({ error: 'sites_data_too_large', message: 'server text' }),
    )
    expect(named.message).toContain('server text')

    // Its sibling no longer falls through to the generic 502 copy either: a
    // failed traffic, table or storage read is not Sites being down, and
    // saying so told 127 owners in a week that their hosting had failed.
    const other = await read(client({ error: 'sites_data_unavailable' }))
    expect(other.message).not.toContain('Try again shortly')
    expect(other.message).toContain('Your site is unaffected')

    // Anything this map still does not name keeps the generic 502 copy.
    const unknown = await read(client({ error: 'something_else_entirely' }))
    expect(unknown.message).toContain('Try again shortly')
  })

  /**
   * The per-environment mutation cap counts a rolling 24 hours, so only the
   * server knows when it frees; the client's own copy said "Try again
   * tomorrow", which is wrong for a cap reached late in the day.
   * 2026-12-21: 992 refusals from 24 owners in a day, almost all
   * `POST deployments`.
   */
  test('the mutation cap keeps the server sentence that says when it frees', async () => {
    const refusing = (body: unknown) =>
      new SitesClient({
        getToken: () => 'token',
        host: 'https://example.invalid',
        originApp: 'desktop',
        getRetryDelayMs: 0,
        fetcher: async () =>
          Response.json(body, {
            status: 429,
            headers: { 'Retry-After': '85200' },
          }),
      })

    await expect(
      refusing({
        error: 'operation_limit',
        message:
          'This environment has used all 100 Sites changes allowed in any 24 hours. The window rolls rather than resetting at midnight: the next change frees in 23 hours 40 minutes.',
      }).request('/11111111-1111-4111-8111-111111111111/environments/preview/deployments', 'POST'),
    ).rejects.toMatchObject({
      status: 429,
      serverCode: 'operation_limit',
      message: expect.stringContaining('frees in 23 hours 40 minutes'),
      retryAfterMs: 85_200_000,
    })

    // Without a server sentence it still says what the cap is, never the
    // generic "Sites usage limit reached" 429 copy.
    await expect(
      refusing({ error: 'operation_limit' }).request(
        '/11111111-1111-4111-8111-111111111111/environments/preview/deployments',
        'POST',
      ),
    ).rejects.toMatchObject({
      status: 429,
      message: expect.stringContaining('100 Sites changes allowed in any 24 hours'),
    })
  })

  test('idempotent GET retries once on transient 502/503/504 or transport drop, never on mutations or timeouts', async () => {
    for (const failure of [
      () => new Response('<html>502 Bad Gateway</html>', { status: 502 }),
      () => Response.json({ error: 'sites_busy' }, { status: 503 }),
      () => new Response('', { status: 504 }),
      () => Promise.reject(new TypeError('ECONNRESET')),
    ]) {
      let calls = 0
      const retryClient = new SitesClient({
        getToken: () => 'token',
        host: 'https://example.invalid',
        originApp: 'desktop',
        getRetryDelayMs: 0,
        fetcher: async () => {
          calls++
          if (calls === 1) return failure()
          return Response.json({ sites: [] })
        },
      })
      expect(await retryClient.read([])).toEqual({ sites: [] })
      expect(calls).toBe(2)
    }

    // Non-JSON gateway errors preserve their HTTP status after retries exhaust.
    let exhaustedCalls = 0
    const exhaustedClient = new SitesClient({
      getToken: () => 'token',
      host: 'https://example.invalid',
      originApp: 'desktop',
      getRetryDelayMs: 0,
      fetcher: async () => {
        exhaustedCalls++
        return new Response('<html>504 Gateway Timeout</html>', { status: 504 })
      },
    })
    await expect(exhaustedClient.read([])).rejects.toMatchObject({
      status: 504,
      code: 'sites_request_failed',
      message: 'Sites timed out. Try again shortly.',
    })
    expect(exhaustedCalls).toBe(2)

    // Mutations and per-request timeouts must not retry.
    let postCalls = 0
    const postClient = new SitesClient({
      getToken: () => 'token',
      host: 'https://example.invalid',
      originApp: 'desktop',
      getRetryDelayMs: 0,
      fetcher: async () => {
        postCalls++
        return new Response('<html>502</html>', { status: 502 })
      },
    })
    await expect(
      postClient.request('/11111111-1111-4111-8111-111111111111', 'DELETE'),
    ).rejects.toMatchObject({ status: 502, code: 'sites_request_failed' })
    expect(postCalls).toBe(1)

    let timeoutCalls = 0
    const timeoutClient = new SitesClient({
      getToken: () => 'token',
      host: 'https://example.invalid',
      originApp: 'desktop',
      getRetryDelayMs: 0,
      fetcher: async () => {
        timeoutCalls++
        throw new DOMException('timed out', 'TimeoutError')
      },
    })
    await expect(timeoutClient.read([])).rejects.toMatchObject({
      status: 502,
      code: 'sites_connection_failed',
    })
    expect(timeoutCalls).toBe(1)

    // Caller aborts cancel in-flight reads immediately without retrying or
    // misreporting the cancellation as a 502 connection error.
    let abortCalls = 0
    const controller = new AbortController()
    const abortClient = new SitesClient({
      getToken: () => 'token',
      host: 'https://example.invalid',
      originApp: 'desktop',
      getRetryDelayMs: 0,
      fetcher: async (_url, init) => {
        abortCalls++
        return await new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener(
            'abort',
            () => reject(init.signal?.reason ?? new DOMException('aborted', 'AbortError')),
            { once: true },
          )
        })
      },
    })
    const pendingRead = abortClient.read([], undefined, controller.signal)
    controller.abort(new DOMException('caller timed out', 'AbortError'))
    await expect(pendingRead).rejects.toMatchObject({ name: 'AbortError' })
    expect(abortCalls).toBe(1)

    const abortedToolController = new AbortController()
    abortedToolController.abort(new DOMException('cancelled', 'AbortError'))
    const toolResult = await abortClient.runToolWithContext(
      'sites_list',
      {},
      '/workspace',
      'build',
      abortedToolController.signal,
    )
    expect(toolResult).toEqual({
      error: 'sites_cancelled',
      message: 'The Sites operation was cancelled.',
    })
  })

  test('a request id reused for a different change runs under a new one, once; a reused site id is refused', async () => {
    const used = 'deploy-preview-001'
    const keys: (string | null)[] = []
    let conflictsLeft = 1
    const client = new SitesClient({
      getToken: () => 'token',
      host: 'https://example.invalid',
      originApp: 'web',
      fetcher: async (_url, init) => {
        keys.push(new Headers(init.headers).get('Idempotency-Key'))
        if (conflictsLeft-- > 0)
          return Response.json({ error: 'idempotency_conflict' }, { status: 409 })
        return Response.json({ operation: { id: 'op-2', state: 'succeeded' } })
      },
    })
    const publish = () =>
      client.runToolWithContext(
        'sites_set_published',
        { siteId: '11111111-1111-4111-8111-111111111111', environment: 'preview', published: true, requestId: used },
        '/workspace',
        'build',
      )
    expect(await publish()).toEqual({ operation: { id: 'op-2', state: 'succeeded' } })
    expect(keys).toHaveLength(2)
    // A converging write's key carries its body's fingerprint (see scopedIdempotencyKey).
    expect(keys[0]).toMatch(new RegExp(`^${used}-[0-9a-f]{12}$`))
    expect(keys[1]).toMatch(/^[0-9a-f-]{36}$/)

    // Never a loop: a second conflict is reported.
    keys.length = 0
    conflictsLeft = 5
    expect(await publish()).toMatchObject({ serverCode: 'idempotency_conflict' })
    expect(keys).toHaveLength(2)

    // Creating a site sends no key: its conflict is the site id, which a retry cannot change.
    keys.length = 0
    await expect(client.request('', 'POST', { id: 's', name: 'A' })).rejects.toMatchObject({
      serverCode: 'idempotency_conflict',
    })
    expect(keys).toEqual([null])
  })

  test('only deploys and publication retry a reused request id; writes that create or replace something stay refused', async () => {
    const site = '11111111-1111-4111-8111-111111111111'
    const env = `/${site}/environments/preview`
    const calls: { path: string; key: string | null }[] = []
    const client = new SitesClient({
      getToken: () => 'token',
      host: 'https://example.invalid',
      originApp: 'web',
      fetcher: async (url, init) => {
        const key = new Headers(init.headers).get('Idempotency-Key')
        calls.push({ path: new URL(url).pathname, key })
        // A converging write sends `reused-request-1-<fingerprint>`; everything else sends the key itself.
        if (key?.startsWith('reused-request-1'))
          return Response.json({ error: 'idempotency_conflict' }, { status: 409 })
        return Response.json({ operation: { id: 'op-2', state: 'succeeded' } })
      },
    })
    const attempts = async (path: string, method: string, body?: unknown) => {
      calls.length = 0
      await client.request(path, method, body, 'reused-request-1').catch((error) => {
        expect(error).toMatchObject({ serverCode: 'idempotency_conflict' })
      })
      return calls.length
    }
    expect(await attempts(env + '/deployments', 'POST', {})).toBe(2)
    expect(await attempts(env + '/publication', 'PUT')).toBe(2)
    expect(await attempts(env + '/publication', 'DELETE')).toBe(2)
    for (const [path, method, body] of [
      [env + '/d1', 'POST', { name: 'DB' }],
      [env + '/r2', 'POST', { name: 'FILES' }],
      [env + '/kv', 'POST', { name: 'CACHE' }],
      [env + '/secrets/API_KEY', 'PUT', { value: 'v' }],
      [env + '/secrets/API_KEY', 'DELETE', undefined],
      [env + '/subdomain', 'POST', { subdomain: 'a' }],
      [env + '/domains', 'POST', { action: 'connect', hostname: 'a.example' }],
      [env + '/auth', 'POST', {}],
    ] as const)
      expect({ path, method, attempts: await attempts(path, method, body) }).toEqual({ path, method, attempts: 1 })
  })

  test('a reused request id over changed deploy contents lands on the first send, and an unchanged body keeps its key', async () => {
    const site = '11111111-1111-4111-8111-111111111111'
    const path = `/${site}/environments/preview/deployments`
    const keys: (string | null)[] = []
    const client = new SitesClient({
      getToken: () => 'token',
      host: 'https://example.invalid',
      originApp: 'web',
      fetcher: async (_url, init) => {
        keys.push(new Headers(init.headers).get('Idempotency-Key'))
        return Response.json({ operation: { id: 'op-1', state: 'succeeded' } })
      },
    })
    const deploy = (files: unknown) => client.request(path, 'POST', { files }, 'request-1')

    await deploy(['a.html'])
    // The next change under the same request id used to be refused and re-sent whole.
    expect(await deploy(['a.html', 'b.html'])).toEqual({ operation: { id: 'op-1', state: 'succeeded' } })
    expect(keys).toHaveLength(2)
    expect(new Set(keys).size).toBe(2)
    for (const key of keys) expect(key).toMatch(/^request-1-[0-9a-f]{12}$/)

    // Publish and unpublish send no body and differ only by method, which is how
    // Sites tells their operation kinds apart, so they ask under different keys.
    keys.length = 0
    const publication = `/${site}/environments/preview/publication`
    await client.request(publication, 'PUT', undefined, 'request-1')
    await client.request(publication, 'DELETE', undefined, 'request-1')
    expect(new Set(keys).size).toBe(2)

    // The same body under the same request id asks under the same key, so Sites replays
    // it instead of deploying twice.
    keys.length = 0
    await deploy(['a.html'])
    await deploy(['a.html'])
    expect(new Set(keys).size).toBe(1)
  })

  test('a renewed usage cooldown stays within the caller’s total wait budget', async () => {
    const publish = (seconds: number[], signal?: AbortSignal, mode?: string) => {
      const key = crypto.randomUUID()
      const client = new SitesClient({
        getToken: () => crypto.randomUUID(),
        host: 'https://example.invalid',
        originApp: 'web',
        preMutationRetryDelayMs: 0,
        fetcher: async (_url, init) => {
          // A converging write sends `<key>-<fingerprint>` (see scopedIdempotencyKey).
          if (!new Headers(init.headers).get('Idempotency-Key')?.startsWith(key))
            return Response.json({ error: 'unexpected_key' }, { status: 409 })
          const delay = seconds.shift()
          return delay === undefined
            ? Response.json({ operation: { state: 'succeeded' } })
            : Response.json(
                { error: 'sites_usage_unavailable' },
                { status: 503, headers: { 'Retry-After': String(delay) } },
              )
        },
      })
      if (mode)
        return client.runToolWithContext(
          'sites_set_published',
          {
            siteId: crypto.randomUUID(),
            environment: 'production',
            published: true,
            requestId: key,
          },
          '/workspace',
          mode,
          signal,
        )
      return client.request(
        '/site/environments/production/deployments',
        'POST',
        {},
        key,
        signal,
      )
    }
    const { signal } = new AbortController()
    const refused = { status: 503, serverCode: 'sites_usage_unavailable' }
    expect(await publish([43, 77], signal)).toEqual({
      operation: { state: 'succeeded' },
    })
    await expect(publish([43, 78], signal)).rejects.toMatchObject(refused)
    await expect(publish([0, 10], signal)).rejects.toMatchObject(refused)
    await expect(publish([10, 0], signal)).rejects.toMatchObject(refused)
    await expect(publish([10, 10, 10], signal)).rejects.toMatchObject(refused)
    await expect(publish([10, 10])).rejects.toMatchObject(refused)
    // A second provider throttle extended a 64-second wait by 83 seconds.
    expect(await publish([64, 83], signal, 'publish')).toEqual({
      operation: { state: 'succeeded' },
    })
    const deferred = { serverCode: 'sites_usage_unavailable' }
    expect(await publish([64, 83], signal, 'build')).toMatchObject(deferred)
    expect(await publish([64, 117], signal, 'publish')).toMatchObject(deferred)
    expect(await publish([30, 121], signal, 'publish')).toMatchObject(deferred)
  })

  test('mutations retry explicit pre-mutation 503s (sites_usage_unavailable, sites_busy) while never retrying bare 503s or other errors', async () => {
    const idempotencyKey = 'request-pre-mutation-1'
    const seenKeys: (string | null)[] = []
    let usageCalls = 0
    const usageClient = new SitesClient({
      getToken: () => 'token',
      host: 'https://example.invalid',
      originApp: 'web',
      preMutationRetryDelayMs: 0,
      fetcher: async (_url, init) => {
        usageCalls++
        seenKeys.push(new Headers(init.headers).get('Idempotency-Key'))
        if (usageCalls === 1)
          return Response.json(
            {
              error: 'sites_usage_unavailable',
              message: 'Hosting usage is being checked. Try again shortly.',
            },
            // The shared minute of backoff plus the owner's restart spread.
            { status: 503, headers: { 'Retry-After': '120' } },
          )
        return Response.json({ operation: { id: 'op-1', state: 'succeeded' } })
      },
    })
    expect(
      await usageClient.request(
        '/11111111-1111-4111-8111-111111111111/environments/preview/deployments',
        'POST',
        {},
        idempotencyKey,
        new AbortController().signal,
      ),
    ).toEqual({ operation: { id: 'op-1', state: 'succeeded' } })
    expect(usageCalls).toBe(2)
    // One key across both attempts, so the retry replays instead of deploying twice.
    expect(new Set(seenKeys).size).toBe(1)
    expect(seenKeys[0]).toMatch(new RegExp(`^${idempotencyKey}-[0-9a-f]{12}$`))

    // sites_busy retries up to twice (3 total attempts).
    let busyCalls = 0
    const busyClient = new SitesClient({
      getToken: () => 'token',
      host: 'https://example.invalid',
      originApp: 'desktop',
      preMutationRetryDelayMs: 0,
      fetcher: async () => {
        busyCalls++
        if (busyCalls < 3)
          return Response.json(
            { error: 'sites_busy', message: 'Sites is busy. Retry shortly.' },
            { status: 503 },
          )
        return Response.json({ id: 'site-1' }, { status: 201 })
      },
    })
    expect(await busyClient.request('', 'POST', { id: 's', name: 'A' })).toEqual(
      { id: 'site-1' },
    )
    expect(busyCalls).toBe(3)

    // Exhausting sites_usage_unavailable preserves the 503 SitesClientError.
    let exhaustedUsageCalls = 0
    const exhaustedClient = new SitesClient({
      getToken: () => 'token',
      host: 'https://example.invalid',
      originApp: 'web',
      preMutationRetryDelayMs: 0,
      fetcher: async () => {
        exhaustedUsageCalls++
        return Response.json(
          { error: 'sites_usage_unavailable' },
          { status: 503 },
        )
      },
    })
    await expect(
      exhaustedClient.request('', 'POST', { id: 's', name: 'A' }),
    ).rejects.toMatchObject({
      status: 503,
      code: 'sites_request_failed',
      serverCode: 'sites_usage_unavailable',
    })
    expect(exhaustedUsageCalls).toBe(2)

    // Bare gateway 503, non-retryable 503 codes, and long Retry-After never retry mutations.
    for (const makeResponse of [
      () => new Response('<html>503 Service Unavailable</html>', { status: 503 }),
      () =>
        Response.json({ error: 'sites_not_configured' }, { status: 503 }),
      () =>
        Response.json(
          { error: 'sites_busy' },
          { status: 503, headers: { 'Retry-After': '120' } },
        ),
      () =>
        Response.json(
          { error: 'sites_usage_unavailable' },
          { status: 503, headers: { 'Retry-After': '121' } },
        ),
    ]) {
      let calls = 0
      const noRetryClient = new SitesClient({
        getToken: () => 'token',
        host: 'https://example.invalid',
        originApp: 'web',
        preMutationRetryDelayMs: 0,
        fetcher: async () => {
          calls++
          return makeResponse()
        },
      })
      await expect(
        noRetryClient.request(
          '',
          'POST',
          { id: 's', name: 'A' },
          undefined,
          new AbortController().signal,
        ),
      ).rejects.toMatchObject({ status: 503, code: 'sites_request_failed' })
      expect(calls).toBe(1)
    }

    // Caller abort during retry backoff cancels immediately.
    const abortController = new AbortController()
    let abortRetryCalls = 0
    const abortRetryClient = new SitesClient({
      getToken: () => 'token',
      host: 'https://example.invalid',
      originApp: 'web',
      fetcher: async () => {
        abortRetryCalls++
        setTimeout(() => abortController.abort(new DOMException('stop', 'AbortError')), 5)
        return Response.json(
          { error: 'sites_usage_unavailable' },
          { status: 503, headers: { 'Retry-After': '90' } },
        )
      },
    })
    await expect(
      abortRetryClient.request(
        '',
        'POST',
        { id: 's', name: 'A' },
        undefined,
        abortController.signal,
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(abortRetryCalls).toBe(1)
  })
})

test('metered storage reads respect the usage check delay before retrying', () => {
  const deferred = Response.json(
    { error: 'sites_usage_unavailable' },
    { status: 503, headers: { 'Retry-After': '28' } },
  )
  const transient = new Response(null, { status: 503 })
  for (const path of [
    '/site/environments/preview/storage/DB/tables',
    '/site/environments/production/storage/DB/rows?table=orders&offset=50',
    '/site/environments/production/storage/FILES/objects?cursor=next',
  ]) {
    expect(shouldRetrySitesGet(path, deferred, 250)).toBe(false)
    expect(shouldRetrySitesGet(path, deferred, 300)).toBe(false)
    expect(shouldRetrySitesGet(path, deferred, 28_000)).toBe(true)
    expect(shouldRetrySitesGet(path, transient, 300)).toBe(true)
  }
})

/**
 * A 404 that names something the owner owns used to lose the server's sentence
 * and be shown as the generic "Sites is not enabled on this backend" text.
 * `environment_not_found` refused 1,053 requests from 149 owners in the three
 * days to 2026-12-21, almost all `GET environment` / `GET operations` polls.
 */
test('a missing site, environment or record says what is missing, not that Sites is off', async () => {
  const refusing = (body: unknown, status: number) =>
    new SitesClient({
      getToken: () => 'token',
      host: 'https://example.invalid',
      originApp: 'desktop',
      getRetryDelayMs: 0,
      fetcher: async () => Response.json(body, { status }),
    })

  await expect(
    refusing(
      { error: 'environment_not_found', message: 'Environment not found.' },
      404,
    ).request('/11111111-1111-4111-8111-111111111111/environments/preview'),
  ).rejects.toMatchObject({
    status: 404,
    serverCode: 'environment_not_found',
    message:
      'Freebuff could not find that site environment on your account. The site may have been deleted, or this project is pointing at a site from another account. Open Sites and reconnect the project.',
  })

  await expect(
    refusing({ error: 'site_not_found', message: 'Site not found.' }, 404).request(
      '/11111111-1111-4111-8111-111111111111',
    ),
  ).rejects.toMatchObject({
    status: 404,
    serverCode: 'site_not_found',
    message:
      'Freebuff could not find that site on your account. It may have been deleted. Open Sites to see your sites.',
  })

  // A 502 whose server sentence says what is still clearing is kept, because
  // the generic 502 text asks for an immediate retry that cannot work.
  await expect(
    refusing(
      {
        error: 'site_deletion_failed',
        message: 'An upload is still clearing from this site’s storage.',
      },
      502,
    ).request('/11111111-1111-4111-8111-111111111111', 'DELETE'),
  ).rejects.toMatchObject({
    status: 502,
    serverCode: 'site_deletion_failed',
    message: 'An upload is still clearing from this site’s storage.',
  })

  // Anything this map does not name still falls through to the status text.
  await expect(
    refusing({ error: 'route_not_found', message: 'Route not found.' }, 404).request(
      '/11111111-1111-4111-8111-111111111111',
    ),
  ).rejects.toMatchObject({
    status: 404,
    message: 'Sites is not enabled on this backend, or this site was not found.',
  })
})

/**
 * `sites_data_unavailable` is the Traffic panel, a D1 table page or a storage
 * listing failing to read. The client had no entry for it, so the server's
 * sentence was dropped for the generic 502 text, "Sites is temporarily
 * unavailable. Try again shortly." — which says the owner's hosting is down
 * when the site is serving normally and only the figures failed to load.
 * 1,721 refusals from 127 distinct owners in the seven days to 2026-12-23,
 * 1,712 of them `GET analytics`.
 */
test('a failed hosting-data read keeps the sentence that says the site is unaffected', async () => {
  const refusing = (body: unknown, status: number) =>
    new SitesClient({
      getToken: () => 'token',
      host: 'https://example.invalid',
      originApp: 'desktop',
      getRetryDelayMs: 0,
      fetcher: async () => Response.json(body, { status }),
    })

  const served =
    'Hosting data is being rate limited right now, so this page could not load. Your site is unaffected and is still serving as usual. Try again in about 60 seconds.'
  await expect(
    refusing({ error: 'sites_data_unavailable', message: served }, 502).request(
      '/11111111-1111-4111-8111-111111111111/environments/production/analytics',
    ),
  ).rejects.toMatchObject({
    status: 502,
    serverCode: 'sites_data_unavailable',
    message: served,
  })

  // An older server sends the code with no sentence: the fallback still says
  // the site is unaffected rather than that Sites is down.
  await expect(
    refusing({ error: 'sites_data_unavailable' }, 502).request(
      '/11111111-1111-4111-8111-111111111111/environments/production/analytics',
    ),
  ).rejects.toMatchObject({
    status: 502,
    message:
      'Freebuff could not load this page of hosting data just now. Your site is unaffected and is still serving as usual. Try again in a few minutes.',
  })
})

/**
 * A deploy that hosting refused, or did not confirm, carries
 * `cloudflare_rejected` / `cloudflare_outcome_unknown` on a 502. Neither code
 * had an entry here, so the server's sentence was dropped for the generic 502
 * text, "Sites is temporarily unavailable. Try again shortly." — which reads
 * as an outage to an owner whose deploy was in fact rejected on its own
 * merits. 58 `cloudflare_outcome_unknown` and 499 `cloudflare_rejected`
 * operations failed in the seven days to 2026-12-24.
 */
test('a refused or unconfirmed deploy keeps the sentence saying what happened', async () => {
  const refusing = (body: unknown) =>
    new SitesClient({
      getToken: () => 'token',
      host: 'https://example.invalid',
      originApp: 'desktop',
      getRetryDelayMs: 0,
      fetcher: async () => Response.json(body, { status: 502 }),
    })
  const path =
    '/11111111-1111-4111-8111-111111111111/environments/production/deployments'

  const refused =
    'Freebuff hosting refused this change. Its deployment status says what it was refused for; nothing in your account needs changing.'
  await expect(
    refusing({ error: 'cloudflare_rejected', message: refused }).request(path),
  ).rejects.toMatchObject({
    status: 502,
    serverCode: 'cloudflare_rejected',
    message: refused,
  })

  // An older server sends the code with no sentence: the fallback still says
  // the change was refused rather than that Sites is down.
  await expect(
    refusing({ error: 'cloudflare_outcome_unknown' }).request(path),
  ).rejects.toMatchObject({
    status: 502,
    message:
      'Freebuff hosting did not confirm this change, so it may not have been applied. Check the deployment’s status before sending it again.',
  })
})

/**
 * `sites_create` asks its caller to mint the site id, and an agent mints it
 * from a small memorised set, so the id it picks is often one another account
 * already holds: 595 refusals from 462 owners in the seven days to 2026-12-22.
 * The server now names a free id in the refusal; the client used to drop that
 * sentence for its own fixed "Choose a different site id."
 */
test('a site id held by another account passes the free id the server named', async () => {
  const refusing = (body: unknown) =>
    new SitesClient({
      getToken: () => 'token',
      host: 'https://example.invalid',
      originApp: 'desktop',
      getRetryDelayMs: 0,
      fetcher: async () => Response.json(body, { status: 409 }),
    })

  await expect(
    refusing({
      error: 'project_id_unavailable',
      message:
        'That site id is already held by another account, so it can never be used here. Create the site again with this id instead: 0199c0de-1111-4222-8333-444455556666',
    }).request('/', 'POST', {
      id: '123e4567-e89b-12d3-a456-426614174000',
      name: 'Site',
    }),
  ).rejects.toMatchObject({
    status: 409,
    serverCode: 'project_id_unavailable',
    message:
      'That site id is already held by another account, so it can never be used here. Create the site again with this id instead: 0199c0de-1111-4222-8333-444455556666',
  })

  // An older server sends no sentence; the client keeps its own.
  await expect(
    refusing({ error: 'project_id_unavailable' }).request('/', 'POST', {
      id: '123e4567-e89b-12d3-a456-426614174000',
      name: 'Site',
    }),
  ).rejects.toMatchObject({
    status: 409,
    message: 'Choose a different site id.',
  })
})
