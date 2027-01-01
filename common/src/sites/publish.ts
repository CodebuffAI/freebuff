import { randomUUID } from 'node:crypto'
import { SITE_BUILD_DIRECTORY, SITE_PUBLISH_ASSET_CHECK } from './build-directory'
import { SITE_BUILD_LAUNCHER, SITE_PACKAGE_LAUNCHER } from './build-launcher'
import { SitesClientError } from './errors'
import {
  NEXT_WRANGLER_VERSION,
  runLocalPreparation,
  stopPreparation,
} from './next-prepare'
import {
  SITE_DEPLOY_MANIFEST_FILES,
  SITE_SERVER_PACKAGES,
  SITE_VITE_BUILD_ALIAS,
  SITE_VITE_BUILD_SCRIPT,
  SITE_VITE_BUILD_TARGET,
  SITE_VUE_BUILD_SCRIPTS,
} from './project-context'
import {
  sitePublishFailureReason,
  sitePublishName,
  sitePublishReasonToken,
  type SitePublishEvent,
  type SitePublishFailureCode,
  type SitePublishReplace,
  type SitePublishResult,
} from './publish-events'

/**
 * Deterministic publishing for the chat Publish button: no agent turn. The
 * preparation program builds the project and writes a deploy manifest, then
 * `publishSite` drives the same Sites tools an agent would (create, auth,
 * storage, deploy, publish). Anything it cannot handle is a clear error the
 * UI can hand to the agent instead.
 */
export const SITE_PREPARE_RESULT_PREFIX = 'FREEBUFF_SITE_RESULT:'
export const SITE_PREPARE_ERROR_PREFIX = 'FREEBUFF_SITE_ERROR:'

// A project can print anything to stdout. Only a fixed label can be logged,
// never a package name, command, path or arbitrary suffix from the VM.
const PROJECT_ISSUE_PREFIX = 'FREEBUFF_SITE_PROJECT_ISSUE:'
const PROJECT_ISSUES = [
  'no_package_or_index', 'next_command', 'server_framework', 'vite_no_index',
  'vite_no_build', 'vite_alias', 'vite_command', 'html_with_package', 'other_package',
] as const

export function parseSiteProjectIssue(output: string) {
  const line = output.split('\n').findLast((s) => s.startsWith(PROJECT_ISSUE_PREFIX))
  return PROJECT_ISSUES.find((issue) => line === PROJECT_ISSUE_PREFIX + issue)
}

/** Deployed with the same date Next.js preparation uses. */
export const SITE_COMPATIBILITY_DATE = '2026-10-01'
export const SITE_ALLOWED_COMPATIBILITY_FLAGS = [
  'nodejs_compat',
  'global_fetch_strictly_public',
  'disable_ctx_exports',
] as const

export type SitePreparationResult = {
  kind: 'manifest' | 'worker' | 'static' | 'next'
  /** Absent for Next.js, which `sites_prepare_next` prepares next. */
  manifestPath?: string
  usesAuth: boolean
  storage: { d1: string[]; r2: string[] }
  name?: string
  logPath?: string
}

type Manager = 'npm' | 'pnpm' | 'yarn' | 'bun'
type Invocation = {
  command: string
  args: string[]
  windowsVerbatimArguments: boolean
}

/** Only fixed package-manager words enter cmd.exe; project paths never do. */
export function packageInvocation(
  manager: Manager,
  action: 'install' | 'installDev' | 'build' | 'wrangler',
  platform: string,
): Invocation {
  if (!['npm', 'pnpm', 'yarn', 'bun'].includes(manager))
    throw new Error('Unsupported package manager')
  const args =
    action === 'install' || action === 'installDev'
      ? action === 'installDev' && manager === 'npm'
        ? ['install', '--include=dev', '--no-save']
        : action === 'installDev' && manager === 'pnpm'
          ? ['install', '--no-prod', '--frozen-lockfile', '--filter', '.']
          : ['install']
      : action === 'build'
        ? ['run', 'build']
        : manager === 'npm'
          ? ['install', '--include', 'dev', '--save-dev', '--save-exact', `wrangler@${NEXT_WRANGLER_VERSION}`]
          : manager === 'pnpm'
            ? ['add', '--save-dev', '--save-exact', `wrangler@${NEXT_WRANGLER_VERSION}`]
            : ['add', '--dev', '--exact', `wrangler@${NEXT_WRANGLER_VERSION}`]
  if (platform !== 'win32' || manager === 'bun')
    return { command: manager, args, windowsVerbatimArguments: false }
  return {
    command: 'cmd.exe',
    args: ['/d', '/s', '/c', `${manager}.cmd ${args.join(' ')}`],
    windowsVerbatimArguments: true,
  }
}

/** The credential-free program that runs in a local workspace and a Cloud VM alike. */
export function sitePreparationScript(): string {
  const managers: Manager[] = ['npm', 'pnpm', 'yarn', 'bun']
  const commands = Object.fromEntries(
    ['win32', 'posix'].map((platform) => [
      platform,
      Object.fromEntries(
        managers.map((manager) => [
          manager,
          Object.fromEntries(
            (['install', 'installDev', 'build', 'wrangler'] as const).map((action) => [
              action,
              packageInvocation(manager, action, platform),
            ]),
          ),
        ]),
      ),
    ]),
  )
  return (
    `const input = ${JSON.stringify({
      commands,
      manifestFiles: SITE_DEPLOY_MANIFEST_FILES,
      serverPackages: SITE_SERVER_PACKAGES,
      viteBuildAlias: SITE_VITE_BUILD_ALIAS.source,
      viteBuildScript: SITE_VITE_BUILD_SCRIPT.source,
      viteBuildTarget: SITE_VITE_BUILD_TARGET.source,
      vueBuildScripts: SITE_VUE_BUILD_SCRIPTS,
      compatibilityDate: SITE_COMPATIBILITY_DATE,
      allowedFlags: SITE_ALLOWED_COMPATIBILITY_FLAGS,
    })};\n` + SITE_PREPARATION_PROGRAM
  )
}

export function parseSitePreparationOutput(
  stdout: string,
): SitePreparationResult {
  const line = stdout
    .split('\n')
    .findLast((line) => line.startsWith(SITE_PREPARE_RESULT_PREFIX))
  if (!line) throw new Error('Site preparation did not return a result.')
  const value = JSON.parse(
    line.slice(SITE_PREPARE_RESULT_PREFIX.length),
  ) as SitePreparationResult
  const names = (list: unknown) =>
    Array.isArray(list) &&
    list.every(
      (name) => typeof name === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(name),
    )
  if (
    !['manifest', 'worker', 'static', 'next'].includes(value.kind) ||
    (value.kind !== 'next' && typeof value.manifestPath !== 'string') ||
    typeof value.usesAuth !== 'boolean' ||
    !names(value.storage?.d1) ||
    !names(value.storage?.r2)
  )
    throw new Error('Invalid site preparation result.')
  return value
}

/** Only the bounded, program-generated message may reach the user. */
export function parseSitePreparationError(output: string): string | undefined {
  return output
    .split('\n')
    .findLast((line) => line.startsWith(SITE_PREPARE_ERROR_PREFIX))
    ?.slice(
      SITE_PREPARE_ERROR_PREFIX.length,
      SITE_PREPARE_ERROR_PREFIX.length + 4096,
    )
    .trim()
}

const preparationFailed = (message?: string) =>
  new SitesClientError(
    400,
    'site_prepare_failed',
    message ??
      'The site build failed. Inspect freebuff-sites-build/build.log in the project.',
  )

/**
 * Run the preparation program in a local workspace, as `prepareNextSite` does.
 * Desktop ships Bun, not Node.js: with no `node` on PATH the program runs on
 * the Bun this process runs on, which then also installs and builds.
 */
export async function prepareSiteLocally(
  cwd: string,
  signal?: AbortSignal,
): Promise<SitePreparationResult> {
  // This program comes from stdin, not a file to bundle. Keep the native
  // import at runtime so Turbopack does not trace Node's flags as file paths.
  const { execFile, spawn } = await import(
    /* webpackIgnore: true */ /* turbopackIgnore: true */ 'node:child_process'
  )
  const buildSignal = AbortSignal.any([
    AbortSignal.timeout(15 * 60 * 1000),
    ...(signal ? [signal] : []),
  ])
  const cancelled = () =>
    preparationFailed(
      'Publishing was cancelled or the build exceeded its 15-minute limit.',
    )
  const noRuntime = () =>
    preparationFailed(
      'Publishing needs Node.js 20.19 or newer in the workspace PATH.',
    )
  // Resolves null when `command` is not installed.
  const attempt = (command: string, args: string[], env: NodeJS.ProcessEnv) =>
    new Promise<string | null>((resolve, reject) => {
      if (buildSignal.aborted) return reject(cancelled())
      // Stream the script over stdin (avoids Windows argv limits) and avoid
      // passing `signal` to spawn so stopPreparation can end the full tree first.
      const child = spawn(command, args, {
        cwd,
        detached: process.platform !== 'win32',
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
      })
      const stop = () => {
        if (child.pid)
          stopPreparation(child.pid, process.platform, {
            kill: process.kill.bind(process),
            taskkill: (pid, done) =>
              execFile(
                'taskkill',
                ['/PID', String(pid), '/T', '/F'],
                { windowsHide: true, timeout: 5_000 },
                () => done(),
              ),
            killRoot: () => child.kill(),
          })
        reject(cancelled())
      }
      buildSignal.addEventListener('abort', stop, { once: true })
      let output = ''
      child.stdout.on('data', (data: Buffer) => {
        output = (output + data.toString()).slice(-64 * 1024)
      })
      child.stderr.on('data', () => {})
      child.once('error', (error: NodeJS.ErrnoException) => {
        buildSignal.removeEventListener('abort', stop)
        if (buildSignal.aborted) reject(cancelled())
        else if (error.code === 'ENOENT') resolve(null)
        else reject(noRuntime())
      })
      child.once('close', (code) => {
        buildSignal.removeEventListener('abort', stop)
        if (buildSignal.aborted) return reject(cancelled())
        if (code === 0) resolve(output)
        else reject(preparationFailed(parseSitePreparationError(output)))
      })
      child.stdin.on('error', (error: NodeJS.ErrnoException) => {
        // A runtime that never started is reported by 'error' above.
        if (error.code === 'EPIPE' || !child.pid) return
        child.kill()
        reject(
          preparationFailed(
            'Could not send the site preparation program to its runtime.',
          ),
        )
      })
      child.stdin.end(sitePreparationScript())
    })
  const stdout = await runLocalPreparation(attempt)
  if (stdout === null) throw noRuntime()
  try {
    return parseSitePreparationOutput(stdout)
  } catch {
    throw preparationFailed()
  }
}

type ToolRefusal = {
  error: string
  /** The Sites API's own code behind `error` (client.ts runTool). */
  serverCode?: string
  message?: string
  url?: string
  deployedFromChat?: { id?: string; title?: string }
}
/** Cloud's refusal to deploy over another chat's live deploy (desktop-cloud/sites.ts). */
class OtherChatDeployError extends Error {
  constructor(public replace: SitePublishReplace) {
    super(
      `This site was last published from another chat in this project, "${replace.chatTitle}". Publishing here would replace it with this chat's version.`,
    )
  }
}
function refusal(value: unknown): ToolRefusal | null {
  const error = (value as { error?: unknown } | null)?.error
  return typeof error === 'string' ? (value as ToolRefusal) : null
}
type Operation = {
  id: string
  state: 'running' | 'succeeded' | 'failed' | 'unknown'
  result?: {
    url?: string
    /** The deploy landed with nothing that can answer `/` (web handler.ts). */
    rootDocumentMissing?: boolean
    error?: string
    provider?: {
      codes?: number[]
      stage?: string
      status?: number
      /** A refused startup's fixed label (web cloudflare.ts), never Cloudflare's text. */
      startup?: { cause?: string; nodeBuiltin?: string; moduleKind?: string }
    }
  } | null
}
type SiteEnvironment = {
  url: string
  published?: boolean
  deployed_at?: string | null
  unpublished_at?: string | null
  auth?: unknown
  bindings?: { name: string; kind: string }[]
}

// Older backends have the timestamps but no explicit publication field.
function isPublished(environment: SiteEnvironment): boolean {
  return (
    environment.published ??
    Boolean(environment.deployed_at && !environment.unpublished_at)
  )
}

/** `operationFailureMessage`'s branches as a stable analytics code. */
export function operationFailureCode(
  operation: Operation,
): SitePublishFailureCode {
  const result = operation.result
  if (
    operation.state === 'unknown' ||
    result?.error === 'cloudflare_outcome_unknown' ||
    result?.error === 'request_interrupted'
  )
    return 'cloudflare_unconfirmed'
  if (result?.error === 'operation_deadline') return 'timeout'
  const provider = result?.provider
  if (provider?.stage === 'worker_upload' && provider.codes?.includes(10021))
    return 'cloudflare_startup_failed'
  if (provider?.status === 429) return 'cloudflare_rate_limited'
  // Cloudflare's own failure, not a verdict on the deployment: nothing about
  // the site was judged, and the next publish usually lands.
  if (typeof provider?.status === 'number' && provider.status >= 500)
    return 'cloudflare_unavailable'
  // Cloudflare only when Cloudflare answered: a provider block, or one of its
  // own `cloudflare_*` errors. A failure Freebuff decided on its own — the
  // content check, a missing OpenNext manifest, usage data we could not read —
  // carries neither, and reporting it as `cloudflare_rejected` puts our own
  // refusals in the vendor's column.
  if (!provider && result?.error && !result.error.startsWith('cloudflare_'))
    return 'deploy_rejected'
  return 'cloudflare_rejected'
}

/**
 * What refused a failed deployment, as a `reason` token for analytics: a
 * refused startup's fixed cause, else Cloudflare's stage and first error code,
 * else the operation's own error code. Never Cloudflare's text.
 */
export function operationFailureReason(
  operation: Operation,
): string | undefined {
  const result = operation.result
  const provider = result?.provider
  if (provider?.startup?.cause)
    return sitePublishReasonToken('startup', provider.startup.cause)
  const code = provider?.codes?.[0]
  if (typeof code === 'number')
    return sitePublishReasonToken(`cf_${provider?.stage ?? 'unknown'}`, code)
  if (typeof provider?.status === 'number')
    return sitePublishReasonToken('cf_status', provider.status)
  if (result?.error) return sitePublishReasonToken('op', result.error)
  return operation.state === 'unknown' ? 'op_unknown' : undefined
}

/**
 * A `site_prepare_failed` or `next_prepare_failed` refusal's code, from the
 * messages this file, next-prepare.ts and their programs write: the build
 * itself failing, its time limit, or one of Publish's own checks on the
 * project and its output.
 */
export function preparationFailureCode(
  message: string,
): SitePublishFailureCode {
  if (
    message.startsWith('Publishing was cancelled or the build exceeded') ||
    message.startsWith('Next.js preparation was cancelled or exceeded')
  )
    return 'timeout'
  if (
    message.startsWith('Publishing failed while ') ||
    message.startsWith('Next.js preparation failed') ||
    message.startsWith('The site build failed') ||
    message.startsWith('The site build did not finish')
  )
    return 'build_failed'
  return 'precheck_failed'
}

const STARTUP_FIX: Record<string, string> = {
  missing_module:
    'it imports a module that is not in the bundle. Install the missing dependency or fix the import path, then publish again.',
  syntax_error:
    'its JavaScript has a syntax error. Fix the server code (or the build step that produced it), then publish again.',
  reference_error:
    'code that runs at startup uses something Workers do not have, often `window`, `document` or a Node.js global. Move it inside a request handler or guard it, then publish again.',
  type_error:
    'code that runs at startup threw a TypeError. Fix the code that runs when the server module is imported, then publish again.',
  global_scope_io:
    'it makes a request, sets a timer or generates random values at the top level, which Workers allow only inside a request handler. Move that code into a handler, then publish again.',
  startup_cpu:
    'it takes too much CPU to start. Do less work when the server module is imported, or make the bundle smaller, then publish again.',
  startup_memory:
    'it uses too much memory to start. Do less work when the server module is imported, or make the bundle smaller, then publish again.',
  uncaught_other:
    'code that runs at startup threw an error. Fix the code that runs when the server module is imported, then publish again.',
}

/** A missing module that is not a builtin, by the shape of its name. */
const MISSING_MODULE_FIX: Record<string, string> = {
  file: 'it imports a file that was not uploaded with it. Include every file the entry module imports in the deploy (or bundle the server code into one file), then publish again.',
  package:
    'it imports a package that was left out of the bundle. Bundle the server code together with its dependencies instead of leaving bare package imports, then publish again.',
  static_manifest:
    'it uses Workers Sites (`__STATIC_CONTENT_MANIFEST`, from @cloudflare/kv-asset-handler or a wrangler `[site]` config), which Freebuff Sites does not provide. Serve static files with `env.ASSETS.fetch(request)` instead, then publish again.',
  cloudflare:
    'it imports a `cloudflare:` module that this Worker cannot load. Remove that import (or the package that pulls it in), then publish again.',
}

/**
 * Node builtins Workers do provide, behind the `nodejs_compat` compatibility
 * flag Sites already accepts (contracts.ts). Cloudflare only reports
 * `No such module "node:x"` when the flag is off, so for these the fix is one
 * flag, not deleting the import — telling an owner to rip out `node:stream`
 * sends them to rewrite working code (32 of 35 such deploys, 27 of 30 people,
 * in the 30 days to 2026-12-15). A builtin missing from this list keeps the
 * old wording, which is right for `fs`, `child_process` and the rest Workers
 * cannot run whatever the flag says.
 */
const NODEJS_COMPAT_BUILTINS = new Set([
  'assert',
  'async_hooks',
  'buffer',
  'console',
  'constants',
  'crypto',
  'diagnostics_channel',
  'dns',
  'events',
  'module',
  'net',
  'os',
  'path',
  'process',
  'punycode',
  'querystring',
  'readline',
  'stream',
  'string_decoder',
  'timers',
  'tls',
  'url',
  'util',
  'zlib',
])

/** A refused Worker startup (10021), from its fixed label alone. */
function workerStartupMessage(startup?: {
  cause?: string
  nodeBuiltin?: string
  moduleKind?: string
}): string {
  const prefix = 'Cloudflare could not start the built Worker: '
  // The web side names only Node's own builtins; check the shape anyway.
  const builtin = startup?.nodeBuiltin
  if (
    startup?.cause === 'missing_module' &&
    builtin &&
    /^[a-z_]+(\/[a-z_]+)?$/.test(builtin)
  )
    return NODEJS_COMPAT_BUILTINS.has(builtin.split('/')[0]!)
      ? `${prefix}it imports the Node.js module "${builtin}", which Workers load only with Node compatibility turned on. Add \`nodejs_compat\` to the site's compatibility flags with a compatibility date of 2024-09-23 or later (in \`wrangler.jsonc\`), then publish again — or remove the import.`
      : `${prefix}it imports the Node.js module "${builtin}", which Workers cannot load. Remove that import (or the package that pulls it in) from the server code, then publish again.`
  const moduleFix =
    startup?.cause === 'missing_module' && startup.moduleKind
      ? MISSING_MODULE_FIX[startup.moduleKind]
      : undefined
  if (moduleFix) return prefix + moduleFix
  const fix = startup?.cause ? STARTUP_FIX[startup.cause] : undefined
  if (fix) return prefix + fix
  return `${prefix}it failed startup validation. This usually means code that cannot run on Workers, such as a Node.js-only module.`
}

/** Receipts keep only codes; say what each means without vendor prose. */
export function operationFailureMessage(operation: Operation): string {
  const result = operation.result
  if (operation.state === 'unknown')
    return 'Cloudflare did not confirm the deployment. Publish again in 10 minutes: Freebuff first checks with Cloudflare whether this one landed.'
  // Settled later from Cloudflare's state (web reconcile.ts) without landing.
  if (result?.error === 'cloudflare_outcome_unknown')
    return 'Cloudflare did not confirm the deployment. Publish again.'
  // The server stopped before recording a result, then settled it the same way.
  if (result?.error === 'request_interrupted')
    return 'Freebuff was interrupted before it recorded the deployment. Publish again.'
  // No upload starts 15 minutes into a deployment (web reconcile.ts).
  if (result?.error === 'operation_deadline')
    return 'The deployment ran out of time and was stopped before it went live. Publish again.'
  const provider = result?.provider
  if (provider?.stage === 'worker_upload' && provider.codes?.includes(10021))
    return workerStartupMessage(provider.startup)
  if (provider?.stage === 'worker_upload' && provider.codes?.includes(100324))
    return 'Cloudflare rejected the site\'s `_redirects` file (infinite redirect loop, cross-host target, or more than 100 dynamic rules). Fix or remove `_redirects` — for SPA fallback, Freebuff Sites handles it automatically for built apps (or set `assets.not_found_handling` to `"single-page-application"` in Wrangler) instead of `/* /index.html 200` — then publish again.'
  if (provider?.stage === 'worker_upload' && provider.codes?.includes(10068))
    return 'Cloudflare rejected the built Worker: its entry module exports no `fetch` handler. Export `default { fetch(request, env, ctx) { ... } }` from the Worker entry, then publish again.'
  if (provider?.status === 429)
    return 'Cloudflare is rate limiting deployments. Try again in a minute.'
  // A 5xx is Cloudflare failing, not Cloudflare refusing: nothing about the
  // site was judged, so "rejected" sends the owner looking for a fault in a
  // build that is fine (2026-12-14: 31 deployments from 28 people in 7 days).
  if (typeof provider?.status === 'number' && provider.status >= 500)
    return 'Cloudflare failed while taking the deployment, so nothing about this site was rejected. Publish again in a minute.'
  if (result?.error === 'sites_data_unavailable')
    return 'Cloudflare usage data was temporarily unavailable while preparing the deployment. Publish again in a minute.'
  // The live refusal for this names the tool that fixes it
  // (`client.ts`, `opennext_manifest_required`); the receipt said only "publish
  // the Next.js project to it", which is where the owner reads it afterwards in
  // Manage site. Say the same thing in both places, and say why the deploy
  // cannot land: the environment keeps the Next.js cache bucket, so a build
  // that is not Next.js is refused however many times it is retried (83 refused
  // deploys from 61 people in the 7 days to 2026-12-15; 33 of them never landed
  // another deploy on that environment, and 29 of those 33 made a new site).
  // Naming that escape is the point of the last sentence: the binding is kept
  // for the life of the environment and there is no route to remove it, so a
  // new environment is the only way to stop being a Next.js app.
  if (result?.error === 'opennext_manifest_required')
    return 'This environment is set up for a Next.js app, so only a Next.js build deploys to it: `sites_prepare_next` writes the manifest that deploy needs. Retrying a build that is not Next.js is refused the same way, so deploy a site that is no longer Next.js to a new environment instead.'
  // Freebuff's own check refused the content, and it names no reason: the same
  // sentence the Sites client already shows for `site_content_refused`.
  if (result?.error === 'site_content_refused')
    return 'This site was not published because it appears to break the Freebuff hosting rules. If you think this is a mistake, contact support@freebuff.com.'
  return 'Cloudflare rejected the deployment.'
}

export async function publishSite(options: {
  environment: 'preview' | 'production'
  /** The site to update; absent creates one for this project. */
  siteId?: string
  siteName?: string
  /** Runs one Sites tool with the caller's credentials and workspace. */
  tool: (name: string, args: Record<string, unknown>) => Promise<unknown>
  /** The button can read one resource directly. Tool-only callers still use sites_inspect. */
  read?: (parts: string[]) => Promise<unknown>
  /** Check the public root after confirming publication. */
  nextRootFailure?: (url: string) => Promise<500 | 502 | undefined>
  prepare: () => Promise<SitePreparationResult>
  onEvent: (event: SitePublishEvent) => void
  id?: () => string
  /** Waits between polls of a deployment still running. */
  sleep?: (ms: number) => Promise<void>
  /** A caller's own user-facing errors (Cloud workspace states); others stay generic. */
  errorMessage?: (error: unknown) => string | undefined
}): Promise<SitePublishResult> {
  const id = options.id ?? randomUUID
  const { environment } = options
  const sleep =
    options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)))
  const fail = (
    message: string,
    code: SitePublishFailureCode,
    reason?: string,
  ) => {
    const event = {
      type: 'error' as const,
      message,
      code,
      ...(reason ? { reason } : {}),
    }
    options.onEvent(event)
    return event
  }
  const call = async <T>(name: string, args: Record<string, unknown>) => {
    const value = await options.tool(name, args)
    const refused = refusal(value)
    const owner = refused?.deployedFromChat
    if (
      refused?.error === 'site_deployed_from_another_chat' &&
      typeof owner?.id === 'string' &&
      typeof refused.url === 'string'
    )
      throw new OtherChatDeployError({
        chatId: owner.id,
        chatTitle: owner.title ?? '',
        url: refused.url,
      })
    if (refused)
      throw new SitesClientError(
        400,
        refused.error,
        refused.message ?? 'The Sites request failed.',
        typeof refused.serverCode === 'string' ? refused.serverCode : undefined,
      )
    return value as T
  }
  try {
    options.onEvent({ type: 'stage', stage: 'building' })
    const prepared = await options.prepare()
    let manifestPath = prepared.manifestPath
    if (prepared.kind === 'next')
      manifestPath = (
        await call<{ manifestPath: string }>('sites_prepare_next', {})
      ).manifestPath
    if (!manifestPath) return fail('The build did not produce a deployment.', 'build_failed')

    options.onEvent({ type: 'stage', stage: 'deploying' })
    let siteId = options.siteId
    if (!siteId) {
      siteId = id()
      const name =
        sitePublishName(options.siteName ?? prepared.name) ?? 'My site'
      await call('sites_create', { siteId, name })
    }
    const target = { siteId, environment }
    const path = [siteId, 'environments', environment]
    const inspect = async () => options.read
      ? await options.read(path) as SiteEnvironment
      : (await call<{ environment: SiteEnvironment }>('sites_inspect', target)).environment
    const details = await inspect()
    if (prepared.usesAuth && !details.auth)
      await call('sites_enable_auth', target)
    const existing = new Set((details.bindings ?? []).map((b) => b.name))
    for (const kind of ['d1', 'r2'] as const)
      for (const name of prepared.storage[kind]) {
        if (existing.has(name)) continue
        const added = await call<{ operation?: Operation }>(
          'sites_add_storage',
          { ...target, requestId: id(), kind, name },
        )
        if (added.operation && added.operation.state !== 'succeeded')
          return fail(
            `Could not create the ${kind === 'd1' ? 'database' : 'storage bucket'} ${name}. Check deployment activity in Manage site.`,
            'deploy_rejected',
          )
      }

    const requestId = id()
    let operation = (
      await call<{ operation: Operation }>('sites_deploy', {
        ...target,
        requestId,
        manifestPath,
      })
    ).operation
    // Deployments normally settle in the request; a slow one is polled by key.
    for (let i = 0; operation.state === 'running' && i < 30; i++) {
      await sleep(2000)
      // The activity list holds just 50 operations. A busy site can push
      // this deploy off that page before it finishes.
      if (options.read) {
        const next = await options.read([...path, 'operations', operation.id]) as Operation
        if (next.id === operation.id) operation = next
      } else {
        const { activity } = await call<{
          activity?: { operations?: Operation[] }
        }>('sites_inspect', target)
        operation = activity?.operations?.find((op) => op.id === operation.id) ?? operation
      }
    }
    if (operation.state === 'running')
      return fail(
        'The deployment is still running. Check deployment activity in Manage site.',
        'timeout',
      )
    if (operation.state !== 'succeeded')
      return fail(
        operationFailureMessage(operation),
        operationFailureCode(operation),
        operationFailureReason(operation),
      )

    // A successful upload is not publication. Republish only when this request
    // started with an unpublished environment; preserve a newer Unpublish.
    let current = await inspect()
    if (!isPublished(current) && details.unpublished_at) {
      options.onEvent({ type: 'stage', stage: 'publishing' })
      const publication = await call<{ operation: Operation }>(
        'sites_set_published',
        {
          ...target,
          published: true,
          requestId: id(),
        },
      )
      if (publication.operation.state !== 'succeeded')
        return fail(
          'Publication was not confirmed. Check deployment activity in Manage site.',
          'deploy_rejected',
        )
      current = await inspect()
    }
    if (!isPublished(current))
      return fail(
        'The deployment succeeded, but this environment is unpublished. Check Publication in Manage site.',
        'deploy_rejected',
      )
    if (prepared.kind === 'next' && options.nextRootFailure) {
      const status = await options.nextRootFailure(current.url)
      if (status)
        return fail(
          `The site deployed, but the home page repeatedly returned HTTP ${status}. Check the Next.js server code and ${environment} bindings.`,
          'runtime_failed',
          `next_root_${status}`,
        )
    }
    const event = {
      type: 'done' as const,
      siteId,
      environment,
      url: operation.result?.url ?? details.url,
      // The deploy succeeded, so this is not a failure; but the address just
      // handed over answers 404, and nothing else says so.
      ...(operation.result?.rootDocumentMissing
        ? { rootDocumentMissing: true as const }
        : {}),
    }
    options.onEvent(event)
    return event
  } catch (error) {
    if (error instanceof OtherChatDeployError) {
      const event = {
        type: 'error' as const,
        message: error.message,
        code: 'other_chat_deploy' as const,
        replace: error.replace,
      }
      options.onEvent(event)
      return event
    }
    if (error instanceof SitesClientError) {
      const prepare =
        error.code === 'site_prepare_failed' ||
        error.code === 'next_prepare_failed'
      // Keep the bundler's classification and repair policy for early refusals.
      if (prepare) {
        const reason = sitePublishFailureReason(error.message)
        if (
          reason === 'files_asset_bytes' ||
          reason === 'files_not_found' ||
          reason === 'files_outside_workspace' ||
          reason === 'manifest_invalid'
        )
          return fail(error.message, 'deploy_rejected', reason)
      }
      // A refusal's (or a lost connection's) own code: the message alone reads as `other`.
      // Reading the build's files (no server code) says which check refused them,
      // which the code alone cannot: every one of them is `invalid_site_request`.
      const fileCheck =
        !error.serverCode && error.code === 'invalid_site_request'
          ? sitePublishFailureReason(error.message)
          : 'other'
      return fail(
        error.message,
        prepare ? preparationFailureCode(error.message) : 'deploy_rejected',
        prepare
          ? undefined
          : fileCheck !== 'other'
            ? fileCheck
            : sitePublishReasonToken(
                'sites',
                (error.serverCode ?? error.code).replace(/^sites_/, ''),
              ),
      )
    }
    const own = options.errorMessage?.(error)
    return own !== undefined
      ? fail(own, 'workspace_unavailable')
      : fail(
          'Publishing failed. Try again, or ask the agent to publish.',
          'unknown',
        )
  }
}

// Plain JavaScript deliberately: Cloud executes this program without the host's
// TypeScript loader, dependencies, filesystem or credentials. It mirrors the
// Next.js preparation program's output directory, log and safety rules.
const SITE_PREPARATION_PROGRAM = String.raw`
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir, readdir, realpath, lstat, copyFile, open, rm } from 'node:fs/promises';
import { accessSync, constants, existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, relative, join, dirname, basename, isAbsolute, sep, delimiter } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';

let stage = 'checking the project';
let logPath = 'freebuff-sites-build/build.log';
let log;
const safeError = (message) => Object.assign(new Error(message), { safe: true });
const within = (root, path) => { const rel = relative(root, path); return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel); };
const exists = async (path) => { try { await lstat(path); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } };
const readConfigText = async (path) => (await readFile(path, 'utf8')).replace(/^\uFEFF/, '');
const json = async (path) => JSON.parse(await readConfigText(path));
const slash = (path) => path.split(sep).join('/');
const record = (value) => value && typeof value === 'object' && !Array.isArray(value) ? value : {};
const bindingName = (value) => typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value);
const privateName = (part) => part.startsWith('.') || part === 'node_modules' || part === 'freebuff-sites-build' || part === 'freebuff-realtime' || /\.(map|pem|key|p12|pfx)$/i.test(part);
try {
  const root = await realpath(process.cwd());
  const project = root;
  const pkgPath = join(project, 'package.json');
  const pkg = await exists(pkgPath) ? await json(pkgPath) : null;
  const deps = { ...record(pkg?.dependencies), ...record(pkg?.devDependencies) };
  const has = (name) => typeof deps[name] === 'string';
  const scripts = record(pkg?.scripts);
  const build = typeof scripts.build === 'string' ? scripts.build : '';
  const usesAuth = has('@freebuff/auth');
  const first = async (names) => { for (const name of names) if (await exists(join(project, name))) return name; return null; };
  const manifestFile = await first(input.manifestFiles);
  const wranglerFile = await first(['wrangler.jsonc', 'wrangler.json', 'wrangler.toml']);
  const nextApp = !!pkg && has('next') && [build, scripts.dev].some((command) => typeof command === 'string' && /(?:^|[\s;&])(?:next\s+(?:build|dev)|opennextjs-cloudflare\s+build)(?:[\s;&]|$)/.test(command));
  const adapter = !!build && ['@opennextjs/cloudflare', '@sveltejs/adapter-cloudflare', '@astrojs/cloudflare', '@cloudflare/vite-plugin'].some(has);
  // Still recognize Vite embedded in longer scripts. Only infer which tools
  // to install when the script starts with Vite or a supported compiler.
  // Inspect the delegated command, but always run the original build so
  // a failing type check still stops the publish.
  const alias = new RegExp(input.viteBuildAlias).exec(build.trim());
  const vueBuild = has('vue') &&
    Object.entries(input.vueBuildScripts).every(([name, command]) => scripts[name] === command);
  const target = vueBuild ? scripts['build-only'] : alias && scripts[alias[2]];
  const match = typeof target === 'string' && new RegExp(input.viteBuildTarget).exec(target);
  const delegatedVite = has('vite') && !input.serverPackages.some(has) &&
    match && !(alias?.[1] && match[1]);
  const viteScript = new RegExp(input.viteBuildScript);
  const vite = viteScript.exec(delegatedVite ? target : build);
  const viteBuild = has('vite') && (vite !== null || /(?:^|\s)vite\s+build(?:\s|$)/.test(build));
  const hasIndex = await exists(join(project, 'index.html'));
  const staticSite = hasIndex && (!pkg || viteBuild);
  // Nothing at the published folder's root to build from. The project usually
  // has the site one folder down, and Publish already takes that folder, so
  // name the folders that do hold a package.json or an index.html rather than
  // only saying what is supported. A folder name is the owner's own text:
  // only a plain, short name is echoed, and only back to them.
  const rootEmptyDetail = async () => {
    const plain = ' This folder has no package.json and no index.html.';
    let entries;
    try { entries = await readdir(project, { withFileTypes: true }); } catch (error) { return plain; }
    const found = [];
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isDirectory() || privateName(entry.name)) continue;
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(entry.name)) continue;
      const folder = join(project, entry.name);
      if (await exists(join(folder, 'package.json')) || await exists(join(folder, 'index.html'))) found.push(entry.name + '/');
      if (found.length === 3) break;
    }
    if (found.length === 0) return plain;
    if (found.length === 1) return ' This folder has no package.json and no index.html, but ' + found[0] + ' does: publish that folder instead.';
    return ' This folder has no package.json and no index.html. These do: ' + found.join(', ') + ' — publish one of them.';
  };
  // Eight shapes refuse here and seven of them said only what Publish supports,
  // which never names the one thing to change: of 210 such refusals in the week
  // to 2026-12-27, 97 were a shape with no detail at all (html_with_package 35,
  // other_package 30, server_framework 20, the Vite three 12). One sentence
  // each, from what the checks above already read, with no extra filesystem
  // work. The package name echoed is one of our own list, never owner text.
  const issueDetail = (issue) => {
    const server = input.serverPackages.find(has);
    if (issue === 'next_command') return ' This project depends on Next.js, but neither its build nor its dev script runs next build. Add one and publish again.';
    if (issue === 'server_framework') return ' This project runs its own Node server' + (server ? ' (' + server + ')' : '') + '. Publish serves static files, Vite builds, Next.js apps and Cloudflare Workers, so build the site and publish that instead.';
    if (issue === 'html_with_package') return ' This folder has an index.html, but its package.json has no vite build, so it is not taken as a finished static site. Remove the package.json, or give it a build script that runs vite build.';
    if (issue === 'other_package') return ' This folder has a package.json with no Vite, Next.js or Cloudflare Workers setup, and no index.html beside it.';
    if (issue === 'vite_no_index') return ' Vite is set up here, but there is no index.html at this folder root for it to build from.';
    if (issue === 'vite_no_build') return ' Vite is set up and index.html is here, but package.json has no build script. Add "build": "vite build".';
    return ' Vite is set up here, but the build script does not run vite build.';
  };
  const kind = manifestFile ? 'manifest' : nextApp ? 'next' : wranglerFile || adapter ? 'worker' : staticSite ? 'static' : null;
  if (!kind) {
    const issue = !pkg ? 'no_package_or_index'
      : has('next') ? 'next_command'
      : input.serverPackages.some(has) ? 'server_framework'
      : !has('vite') ? (hasIndex ? 'html_with_package' : 'other_package')
      : !hasIndex ? 'vite_no_index'
      : !build.trim() ? 'vite_no_build'
      : alias ? 'vite_alias' : 'vite_command';
    process.stdout.write('${PROJECT_ISSUE_PREFIX}' + issue + '\n');
    throw safeError('Freebuff could not find a supported website in this project. Publish supports static sites, Vite apps, Next.js and Cloudflare Workers projects.' + (issue === 'no_package_or_index' ? await rootEmptyDetail() : issueDetail(issue)));
  }

  // Binding names only, from the user's own config; never provider ids or secrets.
  const declaredStorage = async () => {
    const storage = { d1: [], r2: [] };
    if (!wranglerFile) return storage;
    // Wrangler accepts a UTF-8 BOM. Missing it here silently drops the
    // application's storage bindings even when the Worker builds.
    let text = await readConfigText(join(project, wranglerFile));
    if (wranglerFile.endsWith('.toml')) {
      // A multiline example in [vars] can contain an entire storage
      // declaration. Only lines starting outside a string can declare one.
      if (/"""|'''/.test(text)) {
        let quote = '';
        text = text.split(/\r?\n/).filter((line) => {
          const outside = !quote;
          for (let i = 0; i < line.length; i++) {
            const c = line[i];
            if (quote) {
              if (quote[0] === '"' && c === '\\') i++;
              else if (line.startsWith(quote, i)) {
                i += quote.length - 1;
                // A multiline string can end in four or five quotes.
                if (quote.length === 3) while (line[i + 1] === c) i++;
                quote = '';
              }
            } else if (c === '#') break;
            else if (c === '"' || c === "'") {
              quote = line.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
              i += quote.length - 1;
            }
          }
          return outside;
        }).join('\n');
      }
      // TOML lines end at LF or CRLF. Keep Unicode separators inside
      // comments and values from starting a new line in the JS matchers.
      text = text.replace(/[\u2028\u2029]/g, '\uFFFD')
        .split(/^(?=[ \t]*\[)/m)
        .filter((block) => /^[ \t]*\[\[/.test(block))
        .join('')
        .replace(/^[ \t]*\[\[[ \t]*(d1_databases|r2_buckets)[ \t]*\]\][ \t]*(?=#|\r?$)/gm, '[[$1]]');
      for (const [section, list] of [['d1_databases', storage.d1], ['r2_buckets', storage.r2]]) {
        const blocks = text.split(/^\s*\[\[/m).filter((block) => block.startsWith(section + ']]'));
        for (const block of blocks) { const match = /^\s*binding\s*=\s*["']([A-Z][A-Z0-9_]{0,63})["']/m.exec(block); if (match) list.push(match[1]); }
      }
    } else {
      let config = {};
      try { config = JSON.parse(text.replace(/\/\*[\s\S]*?\*\/|("(?:\\.|[^"\\])*")|\/\/[^\n]*/g, (match, string) => string ?? '').replace(/,(\s*[}\]])/g, '$1')); } catch { return storage; }
      storage.d1 = (Array.isArray(config.d1_databases) ? config.d1_databases : []).map((b) => b?.binding).filter(bindingName);
      storage.r2 = (Array.isArray(config.r2_buckets) ? config.r2_buckets : []).map((b) => b?.binding).filter(bindingName);
    }
    // Sites provisions the OpenNext cache. Asking sites_add_storage for
    // this reserved binding would stop a first publish before deployment.
    storage.r2 = storage.r2.filter((name) => name !== 'NEXT_INC_CACHE_R2_BUCKET');
    return storage;
  };
  const emit = (result) => process.stdout.write('FREEBUFF_SITE_RESULT:' + JSON.stringify({ usesAuth, name: typeof pkg?.name === 'string' ? pkg.name.replace(/^@[^/]+\//, '') : undefined, ...result }) + '\n');
  // Next.js is built next by sites_prepare_next; only its hints are needed here.
  if (kind === 'next') emit({ kind, storage: await declaredStorage() });
  else {

  // A missing Vite launcher stops the first command, regardless of how
  // the starter generates assets or builds its Worker after that.
  const startsWithViteBuild = /^vite build(?:\s*&&|$)/.test(build);
  // Older starters clean a URL pathname as a disk path. In "My Site"
  // this can delete files in a sibling named "My%20Site" before a build
  // error can surface. Detect just those cleanup scripts before running them.
  const unsafeCleanup = () => safeError('The build cleanup could delete files in another folder. In scripts/postbuild.mjs, use fileURLToPath from node:url instead of .pathname for the output folder. Keep the cleanup step.');
  const stageStarterClient = async () => {
    if (!startsWithViteBuild || !/&&\s*node\s+scripts\/postbuild\.mjs(?:\s|&&|$)/.test(build)) return false;
    if (pathToFileURL(project).pathname === project) return false;
    const folder = join(project, 'scripts');
    const file = join(folder, 'postbuild.mjs');
    if (!await exists(folder) || !(await lstat(folder)).isDirectory() || !await exists(file)) return false;
    const stat = await lstat(file);
    if (!stat.isFile() || stat.size > 4096) return false;
    const lines = (await readFile(file, 'utf8')).split(/\r?\n/);
    if (!lines.includes('function clean(dir) {') || !lines.some(line => line.trimStart().startsWith('rmSync('))) return false;
    const dist = "new URL('../dist', import.meta.url).pathname";
    const unsafe = lines.includes('clean(' + dist + ')') ||
      lines.includes("clean(new URL('../dist/client', import.meta.url).pathname)") ||
      ['dist', 'distDir', 'distRoot'].some(name => lines.includes('const ' + name + ' = ' + dist));
    if (!unsafe) return false;
    // Before #15477–79 these scripts only stripped dotfiles and source maps.
    // Other starters also copy Workers or check the bundle. Never skip those.
    const cleanup = createHash('sha256').update(lines.join('\n')).digest('hex');
    const cleanupOnly = [
      '070f9bd655a308fe2db694f00cf3ba59f6822967605595b240ec6856ef5f58f0', // 117 starters
      '76118b03d0b939512df627c6dc4c2879e4bb082555f576b801f61cf5dd4782f5', // bedwars
      'efa6c324596221b4d9ac7006adae12293306ff892d42b0661c0c69251c188215', // json-api
      '3600771bf1300b3026f1089375e5b69c8122e37b6244620aa9cb719aa44eb641', // minicraft-skyward
      '35b6928772cdb5f213d9b121b26c6bc55c201e02172af00a7bfb6fe2453f4c16', // spokes
      '5e1b00aba5028692fc76d7e0fe5be2b4f0a671140e47347e9d96b71cd77a7203', // web-app
    ];
    if (manifestFile !== 'deploy.json' || !has('vite') || scripts.prebuild || scripts.postbuild ||
        build !== 'vite build && node scripts/postbuild.mjs' || !cleanupOnly.includes(cleanup))
      throw unsafeCleanup();
    return true;
  };
  const stageStarter = await stageStarterClient();
  const starterClient = async (beforeBuild) => {
    const dist = join(project, 'dist');
    const client = join(dist, 'client');
    for (const dir of [dist, client]) {
      if (beforeBuild && !await exists(dir)) break;
      if (!(await lstat(dir)).isDirectory()) throw unsafeCleanup();
    }
    return client;
  };

  const buildConflict = () => safeError('freebuff-sites-build already contains files not created by Freebuff. Rename that directory before publishing.');
${SITE_BUILD_DIRECTORY}
  logPath = slash(relative(root, join(out, 'build.log')));
  log = await open(join(out, 'build.log'), 'w', 0o600);
  const ignorePath = join(project, '.gitignore');
  if (await exists(ignorePath) && (await lstat(ignorePath)).isSymbolicLink()) throw safeError('The project .gitignore must be a regular file.');
  const ignore = await exists(ignorePath) ? await readFile(ignorePath, 'utf8') : '';
  const ignoreBuild = '/' + buildDirectory + '/';
  if (!ignore.split(/\r?\n/).includes(ignoreBuild)) await writeFile(ignorePath, ignore + (ignore.endsWith('\n') || !ignore ? '' : '\n') + ignoreBuild + '\n');

  const childEnv = Object.fromEntries(['PATH','HOME','USERPROFILE','USER','LOGNAME','SHELL','TMPDIR','TMP','TEMP','SystemRoot','ComSpec','PATHEXT','PNPM_HOME','BUN_INSTALL'].filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]));
  Object.assign(childEnv, { CI: '1', NEXT_TELEMETRY_DISABLED: '1', WRANGLER_SEND_METRICS: 'false' });
  const run = (command, args, windowsVerbatimArguments = false) => new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: project, env: childEnv, windowsVerbatimArguments, stdio: ['ignore', log.fd, log.fd] });
    child.once('error', reject);
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error('command failed')));
  });
  let manager = typeof pkg?.packageManager === 'string' ? pkg.packageManager.split('@')[0] : null;
  if (!manager) for (const [lock, name] of [['bun.lock','bun'], ['bun.lockb','bun'], ['pnpm-lock.yaml','pnpm'], ['yarn.lock','yarn'], ['package-lock.json','npm']]) if (await exists(join(project, lock))) { manager = name; break; }
  manager ||= 'npm';
  if (pkg && !['bun','npm','pnpm','yarn'].includes(manager)) throw safeError('Use npm, Bun, pnpm or Yarn to install this project.');
  // This program runs on Bun only when the computer has no Node.js (prepareSiteLocally), so npm, pnpm and
  // Yarn cannot run their builds: Bun installs and builds in their place. --no-save leaves package.json
  // alone, and the bun.lock Bun migrates from their lockfile anyway is removed.
  const standIn = !!pkg && !!process.versions.bun && manager !== 'bun';
  if (standIn) manager = 'bun';
  const bunLock = join(project, 'bun.lock');
  const hadBunLock = await exists(bunLock);
  let bun = 'bun';
  if (pkg && manager === 'bun') {
    const name = process.platform === 'win32' ? 'bun.exe' : 'bun';
    const isFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };
    if (!(childEnv.PATH || '').split(delimiter).some((dir) => dir && isFile(join(dir, name)))) {
      const homes = [process.env.USERPROFILE, process.env.HOME].filter(Boolean).map((home) => join(home, '.bun', 'bin', name));
      const found = [process.env.BUN_INSTALL && join(process.env.BUN_INSTALL, 'bin', name), ...homes, process.env.FREEBUFF_BUN].find((path) => path && isAbsolute(path) && basename(path).toLowerCase() === name && isFile(path));
      if (!found) throw safeError('This project installs with Bun, but Bun was not found on PATH or in ~/.bun/bin. Install Bun, then publish again.');
      bun = found;
      childEnv.PATH = childEnv.PATH ? childEnv.PATH + delimiter + dirname(found) : dirname(found);
    }
  }
${SITE_PACKAGE_LAUNCHER}
  const packageManager = async (action) => {
    const invocation = input.commands[commandPlatform][manager][action];
    const command = packageCommand(invocation);
    // A Bun checkout can already have a production-only install. Restore
    // its build tools without rewriting the project's package or lockfile.
    const noSave = (standIn && action !== 'build') || (manager === 'bun' && action === 'installDev');
    if (!noSave) return run(command, invocation.args, invocation.windowsVerbatimArguments);
    try { await run(command, [...invocation.args, '--no-save'], invocation.windowsVerbatimArguments); }
    finally { if (standIn && !hadBunLock) await rm(bunLock, { force: true }); }
  };
  // The runtime this program runs on, for the programs it starts itself.
  const runSelf = (args) => run(process.execPath, process.versions.bun ? ['--no-env-file', ...args] : args);
  // Walk node_modules directly on disk: calling createRequire().resolve before
  // Wrangler is installed poisons Node 20/24/26's resolution cache so the lookup
  // still fails after the install step succeeds.
  const packageRoot = (name) => {
    for (let directory = project; ; directory = dirname(directory)) {
      const candidate = join(directory, 'node_modules', name);
      if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
      if (dirname(directory) === directory) throw new Error('Package not found: ' + name);
    }
  };
  const installed = (name) => { try { return packageRoot(name); } catch { return null; } };
${SITE_BUILD_LAUNCHER}
  // A production-only install can omit either tool in a TypeScript
  // Vite build. Restore missing tools before running the script once.
  if (pkg) {
    const modules = join(project, 'node_modules');
    const hasModules = await exists(modules);
    const missing = async (name, bin) =>
      typeof pkg.devDependencies?.[name] === 'string' && !installed(name) &&
      (!hasModules || ((await lstat(modules)).isDirectory() &&
        !await exists(join(modules, '.bin', process.platform === 'win32' ? bin + '.cmd' : bin))));
    // A production install can include Vite but omit the Vue starter's
    // compiler or the run-p command that launches its two scripts.
    const parallelVue = kind === 'static' && vueBuild;
    const compiler = parallelVue ? 'vue-tsc' : vite?.[1] ?? (delegatedVite && alias?.[1]);
    // For an existing pnpm install, only restore from a project lockfile.
    // Filter to the current project so sibling workspaces don't run installs.
    const canRestore = manager === 'npm' ||
      (manager === 'bun' && hasModules) ||
      (manager === 'pnpm' && hasModules && await exists(join(project, 'pnpm-lock.yaml')));
    const needsDev = vite && canRestore &&
      (await missing('vite', 'vite') ||
        (compiler && await missing(compiler === 'tsc' ? 'typescript' : 'vue-tsc', compiler)) ||
        (parallelVue && (await missing('npm-run-all2', 'run-p') ||
          await missing('npm-run-all', 'run-p'))));
    if (!hasModules || needsDev) {
      stage = 'installing dependencies';
      await packageManager(needsDev ? 'installDev' : 'install');
    } else if (manager === 'bun' && !standIn && hadBunLock && !pkg.workspaces &&
        manifestFile === 'deploy.json' && has('vite') && startsWithViteBuild &&
        missingBuildLauncher('vite', false)) {
      // Restoring a starter can leave Vite installed but drop its .bin link.
      // Let Bun relink from the project's lock before the original build.
      // Leave existing Vite launchers and linked dependency folders alone.
      const bin = join(modules, '.bin');
      const binIsClear = async () => !await exists(bin) || (
        (await lstat(bin)).isDirectory() &&
        !(await readdir(bin)).some(name => /^vite(?:\.(?:bat|cmd|com|exe|bunx|ps1))?$/i.test(name))
      );
      if ((await lstat(bunLock)).isFile() && (await lstat(modules)).isDirectory() &&
          installed('vite') === join(modules, 'vite') && await binIsClear()) {
        stage = 'installing dependencies';
        await run(bun, ['install', '--frozen-lockfile', '--ignore-scripts', '--filter', '.']);
      }
    }
  }
  // Resolve every step before starting. Never retry a failed script, skip a
  // project hook or treat a Worker build as static.
  const viteCommands = async () => {
    if (!stageStarter && (kind !== 'static' || manager !== 'npm')) return null;
    const typed = /^tsc[ \t]+(-b|--build|--noEmit)[ \t]*&&[ \t]*vite[ \t]+build$/.exec(build.trim());
    if (typed) {
      // Only recover a missing pair. Leave working launchers (including
      // workspace overrides) alone, even if npm itself is missing.
      if (!has('typescript') || has('tsc') ||
          !missingBuildLauncher('tsc', false) || !missingBuildLauncher('vite', false)) return null;
    } else if (!stageStarter && (build.trim() !== 'vite build' || !missingBuildLauncher('vite'))) return null;
    // An install can have changed the project's scripts.
    const current = (await json(pkgPath)).scripts;
    if (current?.build !== build || current.prebuild || current.postbuild) return null;
    const dir = installed('vite');
    if (!dir) return null;
    const info = await json(join(dir, 'package.json'));
    const cli = join(dir, 'bin/vite.js');
    if (info.name !== 'vite' || info.bin?.vite !== 'bin/vite.js' || !existsSync(cli)) return null;
    const commands = [[cli, 'build']];
    if (typed) {
      const typescript = installed('typescript');
      if (!typescript) return null;
      const pkg = await json(join(typescript, 'package.json'));
      const tsc = join(typescript, 'bin/tsc');
      if (pkg.name !== 'typescript' || pkg.bin?.tsc !== './bin/tsc' || !existsSync(tsc)) return null;
      commands.unshift([tsc, typed[1]]);
    }
    return commands;
  };
  if (build) {
    stage = 'running the build script';
    const commands = await viteCommands();
    if (stageStarter) {
      // Installation can change the scripts. Never fall back to running
      // the unsafe cleanup if the Vite CLI or project shape has changed.
      if (!commands || !await stageStarterClient()) throw unsafeCleanup();
      await starterClient(true);
    }
    if (commands) {
      for (const args of commands) await runSelf(args);
    } else await packageManager('build');
  }

${SITE_PUBLISH_ASSET_CHECK}
  const copyPublic = async (source, target) => {
    await rm(target, { recursive: true, force: true });
    await mkdir(target, { recursive: true });
    let count = 0;
    let hasRoot = false;
    const walk = async (folder, depth) => {
      if (depth > 20) throw safeError('The site files are nested too deeply.');
      for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
        if (stageStarter) {
          if (entry.name.startsWith('.') || entry.name.endsWith('.map')) continue;
          if (privateName(entry.name) || !(entry.isFile() || entry.isDirectory())) throw unsafeCleanup();
        } else if (privateName(entry.name) || entry.isSymbolicLink()) continue;
        const path = join(folder, entry.name);
        if (entry.isDirectory()) { await walk(path, depth + 1); continue; }
        if (!entry.isFile()) continue;
        if (++count > 20000) throw safeError('A site may contain at most 20,000 files.');
        const file = relative(source, path);
        checkPublishAsset(path, '/' + slash(file));
        const destination = join(target, file);
        await mkdir(dirname(destination), { recursive: true });
        await copyFile(path, destination);
        if (depth === 0 && (entry.name === 'index.html' || entry.name === '_redirects')) hasRoot = true;
      }
    };
    await walk(source, 0);
    if (!count) throw safeError('The build produced no website files.');
    // A link or directory passed the initial existence check but cannot
    // serve /. Only plain static and Vite builds require a root page.
    if (kind === 'static' && !hasRoot) {
      throw safeError('The published files need a regular file named ' + (pkg ? 'dist/index.html' : 'index.html') + '. Check the spelling and capitalization. Publish skips symbolic links.');
    }
  };
  const staticWorker = async (assetsSource, spa) => {
    stage = 'collecting the website files';
    await copyPublic(assetsSource, join(out, 'assets'));
    await writeFile(join(out, 'worker.js'), 'export default { fetch(request, env) { return env.ASSETS.fetch(request); } };\n');
    return { entrypoint: 'worker.js', compatibilityDate: input.compatibilityDate, compatibilityFlags: [], modules: [{ name: 'worker.js', type: 'esm', path: 'worker.js' }], assetsDirectory: 'assets', spa };
  };
  const writeManifest = async (manifest) => {
    await writeFile(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    return slash(relative(root, join(out, 'manifest.json')));
  };

  if (kind === 'manifest') {
    // A first publish can create a site and storage before the bundler
    // sees these paths. Read only the finished root manifest. Leave links,
    // unreadable files and full validation to bundling.
    const readManifest = async () => {
      // A staged starter needs the manifest to preserve its Worker. On
      // Windows without O_NOFOLLOW, verify the opened file's identity
      // against the regular directory entry before reading any bytes.
      const verifyFile = stageStarter && process.platform === 'win32' && !constants.O_NOFOLLOW;
      if (!constants.O_NOFOLLOW && !verifyFile) return;
      const path = join(project, manifestFile);
      const entry = await lstat(path, { bigint: true });
      if (!entry.isFile()) return;
      const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const stat = await file.stat({ bigint: true });
        if (verifyFile && (!entry.ino || entry.ino !== stat.ino || entry.dev !== stat.dev)) return;
        const size = Number(stat.size);
        if (!stat.isFile() || size > 512 * 1024) return;
        const bytes = Buffer.alloc(size + 1);
        const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
        if (bytesRead !== size) return;
        const data = bytes.subarray(0, bytesRead);
        // Cloud also accepts UTF-16/32 JSON. Leave other encodings to its
        // byte reader. TextDecoder consumes a single leading UTF-8 BOM.
        if (data.includes(0)) return;
        return new TextDecoder('utf-8', { fatal: true }).decode(data);
      } finally { await file.close(); }
    };
    const text = await readManifest().catch(() => undefined);
    let manifest;
    if (text !== undefined) {
      try { manifest = JSON.parse(text); }
      catch { throw safeError('Invalid deploy manifest. Fix the JSON in ' + manifestFile + ' and publish again.'); }
      // The build can rewrite the manifest after project detection. Both
      // bundlers need these fields even when the project also has a valid
      // Wrangler config. Match the upload name, never the local filename.
      const problems = [];
      if (typeof manifest?.entrypoint !== 'string')
        problems.push('Set entrypoint to the name of an ESM module.');
      if (typeof manifest?.compatibilityDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(manifest.compatibilityDate))
        problems.push('Set compatibilityDate to a YYYY-MM-DD date.');
      const modules = manifest?.modules;
      if (!Array.isArray(modules) || modules.length < 1 || modules.length > 100)
        problems.push('List 1 to 100 entries in the modules array.');
      else if (typeof manifest.entrypoint === 'string' &&
          !modules.some(m => m?.type === 'esm' && m.name === manifest.entrypoint))
        problems.push('Set entrypoint to the name of a module with type "esm". Use the module name even if its file path differs.');
      // A module name identifies the upload. Never infer a local file from
      // it or from a cache key when the source path is missing.
      if (manifest?.assetsDirectory !== undefined && typeof manifest.assetsDirectory !== 'string')
        problems.push('Set assetsDirectory to a folder path or omit it.');
      if (manifest?.cache !== undefined && (manifest.runtime !== 'opennext' ||
          !Array.isArray(manifest.cache) || manifest.cache.length > 1000))
        problems.push('Only OpenNext manifests can include cache, an array of up to 1000 entries.');
      for (const field of ['modules', 'cache']) {
        const entries = manifest?.[field];
        if (!Array.isArray(entries)) continue;
        const index = entries.findIndex(entry => typeof entry?.path !== 'string');
        if (index !== -1) problems.push('Set ' + field + '[' + index + '].path to a build file path.');
      }
      if (problems.length)
        throw safeError('Invalid deploy manifest in ' + manifestFile + '. ' + problems.join(' '));
    }
    const outside = path => {
      // Absolute aliases may resolve inside the checkout on this computer.
      if (typeof path !== 'string' || isAbsolute(path)) return false;
      const target = resolve(project, path);
      return target === project || !within(project, target);
    };
    if (outside(manifest?.assetsDirectory))
      throw safeError('Site files must be inside this workspace. Set assetsDirectory to a dedicated public output folder below the project root.');
    for (const field of ['modules', 'cache']) {
      const entries = manifest?.[field];
      if (Array.isArray(entries) && entries.some(entry => outside(entry?.path)))
        throw safeError('Site files must be inside this workspace. Check the paths in the manifest’s ' + field + ' list. Each must point to a build file inside the project.');
    }
    if (manifest && !stageStarter) {
      // A successful build can still leave out the Worker or an entire
      // output folder. Only lstat a direct child, never walk a manifest
      // path through a link. Defer anything except a definite ENOENT.
      const checkOutput = async (path, field) => {
        if (!path || isAbsolute(path)) return;
        const child = relative(project, resolve(project, path)).split(sep)[0];
        if (!child || privateName(child) || child.includes(':')) return;
        const present = await exists(join(project, child)).catch(() => true);
        if (!present)
          throw safeError('Site file not found in this chat workspace. Check ' + field + ' in ' + manifestFile + ' and make sure the build produces that output.');
      };
      const entry = manifest.modules.findIndex(m => m.type === 'esm' && m.name === manifest.entrypoint);
      await checkOutput(manifest.modules[entry].path, 'modules[' + entry + '].path');
      await checkOutput(manifest.assetsDirectory, 'assetsDirectory');
    }
    let manifestPath = manifestFile;
    if (stageStarter) {
      // Stage only dist/client. Leave the real dist, the project manifest
      // and the encoded sibling alone. Keep the original server Worker.
      const module = manifest?.modules[0];
      if (manifest?.assetsDirectory !== './dist/client' || manifest.modules.length !== 1 ||
          !/^\.\/dist\/[A-Za-z0-9_-]+\/index\.js$/.test(module.path) ||
          module.path.toLowerCase() === './dist/client/index.js' || manifest.runtime !== undefined ||
          await realpath(out) !== out || !await stageStarterClient()) throw unsafeCleanup();
      const target = join(out, 'manifest.json');
      if (await exists(target)) {
        const stat = await lstat(target);
        if (!stat.isFile() || stat.nlink !== 1) throw buildConflict();
      }
      await copyPublic(await starterClient(false), join(out, 'assets'));
      const path = slash(relative(out, join(project, module.path)));
      manifestPath = await writeManifest({ ...manifest, assetsDirectory: 'assets', modules: [{ ...module, path }] });
    }
    await log.close(); log = undefined;
    emit({ kind, manifestPath, storage: await declaredStorage(), logPath });
  } else if (kind === 'static') {
    const source = pkg ? join(project, 'dist') : project;
    if (!await exists(join(source, 'index.html'))) throw safeError('The build did not produce dist/index.html. Freebuff publishes the default Vite output directory.');
    const manifestPath = await writeManifest(await staticWorker(source, !!pkg));
    await log.close(); log = undefined;
    emit({ kind, manifestPath, storage: { d1: [], r2: [] }, logPath });
  } else {
    stage = 'reading the Wrangler configuration';
    const requireFrom = () => createRequire(pkg ? pkgPath : join(project, 'package.json'));
    if (!installed('wrangler')) {
      if (!pkg) throw safeError('Add a package.json to this Workers project so Freebuff can install Wrangler.');
      stage = 'installing Wrangler';
      await packageManager('wrangler');
    }
    const wranglerRoot = packageRoot('wrangler');
    const configOptions = wranglerFile ? { config: join(project, wranglerFile) } : {};
    let config;
    if (process.versions.bun) {
      // Bun's resolver keeps node_modules as this run first saw it, so Wrangler installed above cannot be
      // imported here: a fresh Bun reads the configuration.
      const configPath = join(out, 'wrangler-config.json');
      await runSelf(['-e', 'const { createRequire } = await import("node:module"); const { writeFileSync } = await import("node:fs"); const { pathToFileURL } = await import("node:url");'
        + ' const { unstable_readConfig } = await import(pathToFileURL(createRequire(' + JSON.stringify(join(project, 'package.json')) + ').resolve("wrangler")).href);'
        + ' writeFileSync(' + JSON.stringify(configPath) + ', JSON.stringify(await unstable_readConfig(' + JSON.stringify(configOptions) + ')));']);
      config = JSON.parse(await readFile(configPath, 'utf8'));
      await rm(configPath, { force: true });
    } else {
      const { unstable_readConfig } = await import(pathToFileURL(requireFrom().resolve('wrangler')).href);
      config = await unstable_readConfig(configOptions);
    }
    const configDir = config.configPath ? dirname(config.configPath) : project;
    const count = (value) => Array.isArray(value) ? value.length : value && typeof value === 'object' ? Object.keys(value).length : 0;
    const unsupported = [
      ['kv_namespaces', 'KV namespaces'], ['queues', 'Queues'], ['services', 'service bindings'],
      ['analytics_engine_datasets', 'Analytics Engine'], ['vectorize', 'Vectorize'], ['hyperdrive', 'Hyperdrive'],
      ['workflows', 'Workflows'], ['dispatch_namespaces', 'dispatch namespaces'], ['mtls_certificates', 'mTLS certificates'],
      ['send_email', 'Email'], ['pipelines', 'Pipelines'], ['secrets_store_secrets', 'Secrets Store'], ['tail_consumers', 'tail consumers'],
    ].filter(([key]) => key === 'queues' ? count(config.queues?.producers) + count(config.queues?.consumers) > 0 : count(config[key]) > 0).map(([, label]) => label);
    const durableBindings = config.durable_objects?.bindings || [];
    const realtime = durableBindings.some((binding) => binding.name === 'REALTIME');
    if (durableBindings.some((binding) => binding.name !== 'REALTIME' || binding.class_name !== 'FreebuffRealtime' || binding.script_name !== 'freebuff-sites-realtime-local') || durableBindings.length > 1 || count(config.migrations) > 0) unsupported.push('custom Durable Objects (only the platform REALTIME binding is supported)');
    for (const [key, label] of [['ai', 'Workers AI'], ['browser', 'Browser Rendering'], ['images', 'Images'], ['version_metadata', 'version metadata']]) if (config[key]) unsupported.push(label);
    if (unsupported.length) throw safeError('This Worker uses ' + unsupported.join(', ') + ', which Freebuff Sites does not provide. Ask the agent to adapt it before publishing.');
    if (count(config.vars) > 0) throw safeError('This Worker sets Wrangler vars, which Freebuff Sites does not deploy. Move them to Sites variables (Manage site → Variables) and remove them from the Wrangler configuration.');
    const databases = (config.d1_databases || []).map((b) => b.binding);
    const buckets = (config.r2_buckets || []).map((b) => b.binding).filter((name) => name !== 'NEXT_INC_CACHE_R2_BUCKET');
    if (databases.length > 1 || buckets.length > 1) throw safeError('Freebuff Sites supports one database and one file bucket per environment. Consolidate the Wrangler bindings before publishing.');
    if (![...databases, ...buckets].every(bindingName)) throw safeError('Name Wrangler database and bucket bindings in UPPER_SNAKE_CASE before publishing.');
    const flags = config.compatibility_flags || [];
    const rejected = flags.filter((flag) => !input.allowedFlags.includes(flag));
    if (rejected.length) throw safeError('Freebuff Sites does not support the compatibility flags ' + rejected.join(', ') + '. Supported: ' + input.allowedFlags.join(', ') + '.');
    const compatibilityDate = /^\d{4}-\d{2}-\d{2}$/.test(config.compatibility_date || '') && config.compatibility_date <= new Date().toISOString().slice(0, 10) ? config.compatibility_date : input.compatibilityDate;
    const assetsDirectory = config.assets?.directory ? resolve(configDir, config.assets.directory) : null;
    if (assetsDirectory && !within(root, assetsDirectory)) throw safeError('The Worker static assets directory must be inside this project.');
    if (config.assets?.binding && config.assets.binding !== 'ASSETS') throw safeError('Name the Worker assets binding ASSETS before publishing.');
    const spa = config.assets?.not_found_handling === 'single-page-application';
    let manifest;
    if (!config.main) {
      if (!assetsDirectory) throw safeError('The Wrangler configuration has neither a main script nor static assets.');
      manifest = await staticWorker(assetsDirectory, spa);
    } else {
      stage = 'bundling the Worker with Wrangler';
      const workerDir = join(out, 'worker');
      await rm(workerDir, { recursive: true, force: true });
      // Wrangler's banner checks npm for updates. Its socket can keep a finished dry run alive.
      childEnv.WRANGLER_HIDE_BANNER = 'true';
      await runSelf([join(wranglerRoot, 'bin/wrangler.js'), 'deploy', '--dry-run', '--outdir', workerDir, ...(wranglerFile ? ['--config', join(project, wranglerFile)] : [])]);
      const modules = [];
      const walk = async (folder, prefix) => {
        for (const entry of (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
          const name = prefix ? prefix + '/' + entry.name : entry.name;
          if (entry.isDirectory()) { await walk(join(folder, entry.name), name); continue; }
          if (name.endsWith('.map') || name === 'README.md') continue;
          const type = /\.m?js$/.test(name) ? 'esm' : name.endsWith('.wasm') ? 'wasm' : /\.(txt|json|html)$/.test(name) ? 'text' : null;
          if (!type) throw safeError('Wrangler produced an unsupported Worker module. Inspect ' + logPath + '.');
          modules.push({ name, type, path: 'worker/' + name });
        }
      };
      await walk(workerDir, '');
      // With no_bundle Wrangler copies the main file verbatim. A sibling .js
      // module with the same stem as the .mjs entry can be a helper.
      const main = basename(config.main);
      const expected = config.no_bundle ? main : main.replace(/\.[cm]?[jt]sx?$/, '.js');
      const entry = modules.find((module) => module.name === expected) ?? (modules.filter((module) => module.type === 'esm').length === 1 ? modules.find((module) => module.type === 'esm') : null);
      if (!entry) throw safeError('Wrangler did not produce the Worker entrypoint. Inspect ' + logPath + '.');
      if (modules.length > 100) throw safeError('The Worker bundle has more than 100 modules.');
      manifest = { entrypoint: entry.name, compatibilityDate, compatibilityFlags: flags, modules, spa };
      if (assetsDirectory) {
        stage = 'collecting the static assets';
        await copyPublic(assetsDirectory, join(out, 'assets'));
        manifest.assetsDirectory = 'assets';
      }
    }
    if (realtime) manifest.realtime = true;
    const manifestPath = await writeManifest(manifest);
    await log.close(); log = undefined;
    emit({ kind, manifestPath, storage: { d1: databases, r2: buckets }, logPath });
  }
  }
} catch (error) {
  if (log) { try { await log.write('\nPublishing failed at ' + stage + '\n' + (error?.stack || String(error)) + '\n'); await log.close(); } catch {} }
  const message = (error?.safe ? error.message : 'Publishing failed while ' + stage + '. Inspect ' + logPath + ' for the build error.').slice(0, 4096);
  process.stdout.write('FREEBUFF_SITE_ERROR:' + message + '\n');
  process.exitCode = 1;
}
`
