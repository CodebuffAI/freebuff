/**
 * The Publish button's progress stream, shared by Desktop, Cloud and Web. Kept
 * apart from `publish.ts` (Node only) so renderers can import it.
 */
export type SitePublishStage = 'building' | 'deploying' | 'publishing'
/**
 * Why a publish failed, for analytics only (`failure_code` on `publish:failed`):
 * stable and closed, never the message. Older servers send none (`unknown`).
 */
export const SITE_PUBLISH_FAILURE_CODES = [
  /** The project is not one Publish supports, or its configuration is refused before deploying. */
  'precheck_failed',
  /** Installing dependencies or the build script failed, or produced no deployment. */
  'build_failed',
  /** The build hit its 15-minute limit, or the deployment did not settle in time. */
  'timeout',
  /** A Sites request was refused (create, inspect, storage, publication). */
  'deploy_rejected',
  /** Cloudflare rejected the uploaded deployment. */
  'cloudflare_rejected',
  /** Cloudflare could not start the built Worker (startup validation, 10021). */
  'cloudflare_startup_failed',
  /** Deployment committed, but the public page repeatedly failed to serve. */
  'runtime_failed',
  /** Cloudflare rate limited the deployment (429). */
  'cloudflare_rate_limited',
  /** Cloudflare itself failed while taking the deployment (5xx); nothing was judged. */
  'cloudflare_unavailable',
  /** Cloudflare's outcome was not confirmed, or the request was interrupted. */
  'cloudflare_unconfirmed',
  /** Another chat of the project deployed there: the user is asked to replace it. */
  'other_chat_deploy',
  /** The Cloud chat's workspace could not be opened or used. */
  'workspace_unavailable',
  /** The browser could not reach Freebuff. */
  'network',
  /** The publish request was refused before it started (already publishing, invalid). */
  'refused',
  /** The stream ended without a result. */
  'stopped',
  /** The chat has no workspace yet (no first message). */
  'not_started',
  /** A Desktop too old to publish chats running on this computer. */
  'desktop_outdated',
  'unknown',
] as const
export type SitePublishFailureCode = (typeof SITE_PUBLISH_FAILURE_CODES)[number]
const FAILURE_CODES = new Set<string>(SITE_PUBLISH_FAILURE_CODES)
const REASON_TOKEN = /^[a-z0-9_]{1,64}$/

/** `prefix_part`, lower-cased to [a-z0-9_] and cut to 64: a `reason` token. */
export function sitePublishReasonToken(
  prefix: string,
  part: string | number,
): string | undefined {
  const token = `${prefix}_${part}`
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .slice(0, 64)
  return REASON_TOKEN.test(token) ? token : undefined
}
export type SitePublishResult =
  | {
      type: 'done'
      siteId: string
      environment: 'preview' | 'production'
      url: string
      /**
       * The deploy landed, but its own address answers 404: the upload has no
       * `/index.html` and no `_redirects`, and its entrypoint is the stock
       * assets passthrough, so nothing else can answer `/`
       * (`deployWithoutRootDocument` in web `contracts.ts`). Absent from older
       * servers, and never set for the larger "might not answer" half of that
       * signal, where most sites do answer.
       */
      rootDocumentMissing?: true
    }
  | {
      type: 'error'
      message: string
      /** Analytics only; absent from older servers and Desktops. */
      code?: SitePublishFailureCode
      /**
       * Analytics only: what refused it, when the server knows (a Sites error
       * code, Cloudflare's stage and code). A token, never the message.
       */
      reason?: string
      /**
       * The environment was last deployed from another chat of the project:
       * publishing again with `replaceChatId: chatId` replaces it.
       */
      replace?: SitePublishReplace
    }
export type SitePublishReplace = { chatId: string; chatTitle: string; url: string }
export type SitePublishEvent =
  | { type: 'stage'; stage: SitePublishStage }
  | SitePublishResult
  /** Keeps proxies from closing an idle stream during a long build. */
  | { type: 'heartbeat' }

export const SITE_PUBLISH_STAGE_LABELS: Record<SitePublishStage, string> = {
  building: 'Building…',
  deploying: 'Deploying…',
  publishing: 'Publishing…',
}

export const SITE_PUBLISH_HEARTBEAT_MS = 15_000

// The steps the preparation programs name in "… failed while <step>."
// (publish.ts, next-prepare.ts); Next.js's are reported with a `next_` prefix.
const PREPARATION_STEPS: Record<string, string> = {
  'checking the project': 'check_project',
  'installing dependencies': 'install',
  'running the build script': 'build_script',
  'collecting the website files': 'collect_files',
  'reading the Wrangler configuration': 'wrangler_config',
  'installing Wrangler': 'install_wrangler',
  'bundling the Worker with Wrangler': 'bundle_worker',
  'collecting the static assets': 'collect_assets',
  'installing the OpenNext adapter': 'install_adapter',
  'building Next.js for Workers': 'build',
  'preparing the Worker and public assets': 'prepare_assets',
  'validating and bundling the Worker with Wrangler': 'bundle_worker',
  'seeding the local preview cache': 'seed_cache',
}
// Publish's own fixed messages, by how each starts: its preparation hosts and
// programs, `publishSite`, the Desktop route and Electron's bridge.
const FAILURE_MESSAGES: [start: string, reason: string][] = [
  ['Publishing needs Node.js', 'no_node'],
  ['Next.js preparation needs Node.js', 'next_no_node'],
  ['OpenNext needs Node.js', 'next_node_too_old'],
  ['This project installs with Bun, but Bun was not found', 'no_bun'],
  ['Publishing was cancelled or the build exceeded', 'build_time_limit'],
  ['Next.js preparation was cancelled or exceeded', 'next_time_limit'],
  ['Could not send the site preparation program', 'program_not_sent'],
  ['Could not send the Next.js preparation program', 'next_program_not_sent'],
  ['The site build failed.', 'no_result'],
  ['The site build did not finish.', 'no_result'],
  ['Next.js preparation failed.', 'next_no_result'],
  ['Freebuff could not find a supported website', 'unsupported_project'],
  ['This OpenNext adapter supports Next.js', 'next_version_unsupported'],
  ['Use npm, Bun, pnpm or Yarn', 'unsupported_package_manager'],
  ['The build cleanup could delete files in another folder.', 'postbuild_path'],
  ['freebuff-sites-build already contains files', 'build_folder_taken'],
  ['The project .gitignore must be a regular file.', 'gitignore_symlink'],
  ['The site files are nested too deeply.', 'files_too_deep'],
  ['The build did not produce dist/index.html', 'no_dist_index'],
  ['The published files need a regular file named ', 'no_static_index'],
  ['The build produced no website files', 'no_site_files'],
  ['A site may contain at most 20,000 files', 'too_many_files'],
  // Preparation can stop before Sites receives a request. Match only the
  // fixed part of each refusal, never the appended log path or project text.
  ['Add a package.json to this Workers project', 'worker_missing_package'],
  ['Freebuff Sites supports one database and one file bucket', 'worker_storage_count'],
  ['Name Wrangler database and bucket bindings', 'worker_storage_name'],
  ['The Worker static assets directory must be inside', 'worker_assets_outside'],
  ['Name the Worker assets binding ASSETS', 'worker_assets_binding'],
  ['The Wrangler configuration has neither a main script nor static assets', 'worker_missing_entry'],
  ['Wrangler produced an unsupported Worker module.', 'worker_module_type'],
  ['Wrangler did not produce the Worker entrypoint.', 'worker_missing_output'],
  ['The Worker bundle has more than 100 modules.', 'worker_module_count'],
  ['This Worker uses ', 'worker_unsupported_bindings'],
  ['This Worker sets Wrangler vars', 'worker_vars'],
  ['Freebuff Sites does not support the compatibility flags', 'worker_compat_flags'],
  // The next_ prefix selects a different repair prompt in SiteChatControls.
  // Keep these previously unclassified checks on the existing repair path.
  ['Choose a Next.js project directory inside this workspace.', 'opennext_outside_workspace'],
  ['The selected directory is not a Next.js project.', 'opennext_missing_package'],
  ['freebuff.open-next.config.ts already exists and is not generated', 'opennext_config_taken'],
  ['freebuff.wrangler.jsonc already exists and is not generated', 'opennext_wrangler_config_taken'],
  ['freebuff-sites-build/webpack.config.mjs already exists and is not generated', 'opennext_webpack_config_taken'],
  ['freebuff-publish/freebuff-sites-build/webpack.config.mjs already exists and is not generated', 'opennext_webpack_config_taken'],
  ['freebuff-realtime must be a regular directory', 'opennext_realtime_directory'],
  ['Existing realtime files must be regular files', 'opennext_realtime_files'],
  ['Freebuff Sites supports one application database and one file bucket', 'opennext_storage_count'],
  ['The Next.js build output is nested too deeply.', 'opennext_output_depth'],
  ['Next.js build output cannot contain symlinks.', 'opennext_output_symlink'],
  ['Next.js build output must contain regular files.', 'opennext_output_file_type'],
  ['Next.js static output contains a private or hidden file.', 'opennext_output_private'],
  ['Next.js did not produce valid revalidation metadata.', 'opennext_revalidation_metadata'],
  ['Wrangler did not produce the expected Worker entrypoint.', 'opennext_worker_missing_output'],
  ['OpenNext produced an unsupported cache entry.', 'opennext_cache_entry'],
  ['The build did not produce a deployment.', 'no_manifest'],
  ['The deployment is still running.', 'deploy_time_limit'],
  // The three `deploy_rejected` failures `publishSite` decides on its own: a
  // Sites refusal carries its own `sites_*` token, but these come from reading
  // the operation or the environment back, so the message is all there is.
  // Without them every one reads as `other`, which was the largest named
  // `deploy_rejected` bucket in the publish funnel.
  ['Could not create the database ', 'storage_not_created'],
  ['Could not create the storage bucket ', 'storage_not_created'],
  ['Publication was not confirmed.', 'publication_unconfirmed'],
  ['The deployment succeeded, but this environment is unpublished.', 'unpublished_after_deploy'],
  // Desktop can forward runtime_failed without the orchestrator's reason.
  ['The site deployed, but the home page repeatedly returned HTTP 500.', 'next_root_500'],
  ['The site deployed, but the home page repeatedly returned HTTP 502.', 'next_root_502'],
  ['Publishing failed. Try again, or ask the agent to publish.', 'exception'],
  ['Publishing stopped before it finished.', 'stream_ended'],
  ['This chat is already publishing.', 'already_publishing'],
  ['This chat’s workspace is unavailable.', 'workspace_unavailable'],
  ['Sites is unavailable.', 'sites_unavailable'],
  ['Publishing is unavailable', 'publishing_unavailable'],
  ['Invalid publish request', 'invalid_request'],
  ['Workspace closed during the request', 'workspace_closed'],
  ['The workspace sign-in could not be verified', 'workspace_sign_in'],
  ['The workspace account changed', 'workspace_account_changed'],
  // A Sites refusal (client.ts, web/src/server/sites) names its own code, but
  // an installed Desktop's Electron passes on only the sentence, so every local
  // chat's refused deploy read as `other`. Same tokens as `publishSite` sends.
  ['Sites rejected these arguments', 'sites_invalid_site_request'],
  ['Could not prepare the Sites request', 'sites_invalid_site_request'],
  ['Could not read the site files', 'sites_invalid_site_request'],
  ['Invalid Sites request', 'sites_invalid_request'],
  ['Couldn’t reach Sites', 'sites_connection_failed'],
  ['Sign in to Freebuff to', 'sites_sign_in_required'],
  ['Sites paused: ', 'sites_usage_limit'],
  ['Your sites have reached a hosting allowance', 'sites_usage_limit'],
  ['Hosting usage is being checked', 'sites_usage_unavailable'],
  ['This site was not published because it appears to break', 'sites_site_content_refused'],
  ['This site was taken down', 'sites_site_taken_down'],
  ['This site is over a hosting size limit', 'sites_site_too_large'],
  ['An operation is still running', 'sites_environment_busy'],
  ['An earlier ', 'sites_environment_busy'],
  // Both sentences for the mutation cap: an installed Desktop still ships the
  // old `knownErrors` text, while a current client passes on the server's,
  // which names when the rolling window frees.
  ['This environment reached the daily Sites', 'sites_operation_limit'],
  ['This environment has used all 100 Sites changes', 'sites_operation_limit'],
  ['This environment uses Next.js caching', 'sites_opennext_manifest_required'],
  ['This project id or request id was already used', 'sites_idempotency_conflict'],
  // Both sentences for a taken site id: an installed Desktop still ships the
  // old `knownErrors` text, while a current client passes on the server's,
  // which names a free id to use instead.
  ['Choose a different site id', 'sites_project_id_unavailable'],
  ['That site id is already held by another account', 'sites_project_id_unavailable'],
  ['Sites is busy', 'sites_busy'],
  ['Sites is not enabled on this backend', 'sites_request_failed'],
  ['Sites is temporarily unavailable', 'sites_request_failed'],
  ['Sites is not configured or is temporarily busy', 'sites_request_failed'],
  ['Sites timed out', 'sites_request_failed'],
  ['The Sites request failed', 'sites_request_failed'],
  ['Your account cannot access Sites', 'sites_request_failed'],
  ['The environment is busy or the request conflicts', 'sites_request_failed'],
  ['Sites usage limit reached', 'sites_request_failed'],
  // The rest of the client's fixed refusals (client.ts `knownErrors`), and the
  // server sentences it passes on for `invalid_request` and `site_too_large`.
  ['Sites rejected this request as invalid', 'sites_invalid_request'],
  ['Invalid JSON body', 'sites_invalid_request'],
  ['A JSON body is required', 'sites_invalid_request'],
  ['Worker code may be at most', 'sites_site_too_large'],
  // File readers can reject a build before the Sites API sees it. The asset
  // reader appends a path after the colon. Match only its fixed prefix, ahead
  // of the server's more general sentence. Inline size has no path.
  ['Worker code and Next.js cache files may total', 'files_inline_bytes'],
  ['Each site file may be at most 25 MiB:', 'files_asset_bytes'],
  ['Each site file may be at most', 'sites_site_too_large'],
  ['Each site environment includes one database', 'sites_binding_limit'],
  ['This project has reached its limit of 25 environment variables', 'sites_variable_limit'],
  // Every sentence for a missing deploy: the client's own fixed one, which an
  // installed Desktop still ships, and the four the server writes, which name
  // what needed it. Without them a current client's refusal reads as `other`.
  ['Deploy this environment first', 'sites_deploy_required'],
  ['Deploy this environment before', 'sites_deploy_required'],
  ['Deploy Production before connecting a domain', 'sites_deploy_required'],
  ['Deploy Production first', 'sites_deploy_required'],
  // The client's own fixed sentence, which an installed Desktop still ships,
  // and the server's, which names the binding and what holds it.
  ['That name is already used by a database', 'sites_binding_exists'],
  ['This environment already uses the name ', 'sites_binding_exists'],
  ['This site is being deleted', 'sites_site_deleting'],
  ['Too many site file uploads', 'sites_upload_rate_limited'],
  ['Update Freebuff, then deploy again', 'sites_site_files_not_inline'],
  ['An existing resource uses a reserved Next.js binding', 'sites_opennext_binding_conflict'],
  ['The Next.js cache bucket must be provisioned', 'sites_opennext_cache_missing'],
  ['Next.js hosting is not configured', 'sites_opennext_serving_not_configured'],
  ['An existing resource uses the reserved realtime binding', 'sites_realtime_binding_conflict'],
  ['Realtime hosting is not configured', 'sites_realtime_serving_not_configured'],
  ['Realtime routing is being set up', 'sites_realtime_dispatcher_not_ready'],
  ['A reserved auth variable is already used', 'sites_auth_binding_conflict'],
  ['The auth client is disabled', 'sites_auth_client_disabled'],
  ['The saved auth issuer differs', 'sites_auth_issuer_changed'],
  ['Auth registration was removed', 'sites_auth_registration_changed'],
  ['Sites auth is not configured', 'sites_auth_not_configured'],
  ['Send asset headers and redirects inline', 'sites_asset_config_not_inline'],
  ['Asset headers and redirects must each be at most', 'sites_asset_config_too_large'],
  ['Asset headers and redirects must be valid UTF-8', 'sites_invalid_asset_config'],
  ['Request body exceeds the Sites limit', 'sites_body_too_large'],
  ['Your account is suspended', 'sites_account_suspended'],
  ['Account deletion is in progress', 'sites_account_deleting'],
  ['The Sites operation was cancelled', 'sites_cancelled'],
  // Reading the build's own files for the upload, on this computer
  // (local-files.ts) or in a Cloud chat's VM (sites-files.ts). A Sites client
  // error with no server code, so `publishSite` sends only
  // `sites_invalid_site_request` for all of them, and an installed Desktop's
  // Electron drops even that: the largest local `deploy_rejected` bucket read
  // as `other` (108 presses in the 7 days to 2026-12-16, none reaching Sites).
  ['Site files must be inside this', 'files_outside_workspace'],
  ['Site file not found in this chat', 'files_not_found'],
  ['Site files may not be symlinks', 'files_symlink'],
  ['Site file exceeds the upload limit or is not a regular file', 'files_too_large'],
  ['Site file changed during upload', 'files_changed'],
  ['Assets must contain only public build output', 'files_private'],
  ['Use a dedicated public build directory', 'files_private'],
  ['Static assets are nested too deeply', 'files_too_deep'],
  ['Asset paths may be at most', 'files_path_too_long'],
  ['Site files are invalid, oversized, or outside', 'files_unreadable'],
  ['Invalid deploy manifest', 'manifest_invalid'],
  ['Only built JS, text, JSON and WASM modules', 'manifest_invalid'],
  ['OpenNext cache entries must be dedicated', 'manifest_invalid'],
  ['Only OpenNext deployments contain private build cache', 'manifest_invalid'],
  // A failed deployment's receipt (publish.ts `operationFailureMessage`), by
  // the token `operationFailureReason` sends where the sentence fixes it.
  ['Cloudflare did not confirm the deployment. Publish again in 10 minutes', 'op_unknown'],
  ['Cloudflare did not confirm the deployment.', 'op_cloudflare_outcome_unknown'],
  ['Freebuff was interrupted before it recorded the deployment', 'op_request_interrupted'],
  ['The deployment ran out of time and was stopped', 'op_operation_deadline'],
  ['Cloudflare could not start the built Worker', 'cf_worker_upload_10021'],
  ['Cloudflare rejected the site\'s `_redirects` file', 'cf_worker_upload_100324'],
  ['Cloudflare rejected the built Worker: its entry module exports no', 'cf_worker_upload_10068'],
  ['Cloudflare is rate limiting deployments', 'cf_status_429'],
  ['Cloudflare failed while taking the deployment', 'cf_unavailable'],
  ['Cloudflare usage data was temporarily unavailable', 'op_sites_data_unavailable'],
  ['This environment is set up for a Next.js app', 'sites_opennext_manifest_required'],
  ['Cloudflare rejected the deployment.', 'cf_rejected'],
  ['Sponsored chats cannot publish sites', 'sponsored_chat'],
]
// The plan caps share their openings and differ only in what they count.
const PLAN_CAPS: [pattern: RegExp, reason: string][] = [
  [/^(?:Free plan: up to|Your plan includes|Your free hosting allowance includes) \d+ published sites/, 'sites_published_site_limit'],
  [/^(?:(?:Free plan: up to|Your plan includes) \d+ sites|Your saved Sites limit)/, 'sites_project_limit'],
]

/**
 * Which step or check a failed publish names, for analytics only
 * (`failure_reason` on `publish:failed`), never the message itself: one of
 * Publish's own or a Sites refusal's fixed messages above, else `other`
 * (Cloudflare's text, or a message this list does not know yet). Unlike
 * `code`, it also reaches the page from Desktops whose Electron drops the code.
 */
export function sitePublishFailureReason(message: string): string {
  // ipcRenderer.invoke's wrapper around an error Electron's handler threw.
  const text = message.replace(/^Error invoking remote method '[^']*': (?:Error: )?/, '')
  const step = /^(Publishing|Next\.js preparation) failed while (.+?)\. Inspect /.exec(text)
  if (step)
    return `${step[1] === 'Publishing' ? '' : 'next_'}failed_${PREPARATION_STEPS[step[2]!] ?? 'other_step'}`
  return (
    FAILURE_MESSAGES.find(([start]) => text.startsWith(start))?.[1] ??
    PLAN_CAPS.find(([pattern]) => pattern.test(text))?.[1] ??
    'other'
  )
}

/** Failures the project's own code causes, which the agent can change. */
const AUTO_FIXABLE_CODES = new Set<SitePublishFailureCode>([
  'build_failed',
  'precheck_failed',
  'cloudflare_startup_failed',
])
/** Of those, the ones the project cannot fix: the computer or workspace lacks a runtime, or a limit. */
const NOT_THE_PROJECT = new Set([
  'no_node',
  'next_no_node',
  'next_node_too_old',
  'no_bun',
  'build_time_limit',
  'next_time_limit',
  'program_not_sent',
  'next_program_not_sent',
])

/**
 * Whether a failed Publish press is the project's own build or startup failing
 * in a way the agent can fix in the code, so the button asks the agent once
 * and publishes again (useSitePublish `autoFix`). Never a refusal, a limit, a
 * missing runtime or another chat's deploy.
 */
export function sitePublishAutoFixable(result: SitePublishResult): boolean {
  if (result.type !== 'error' || result.replace || !result.code) return false
  if (!AUTO_FIXABLE_CODES.has(result.code)) return false
  return !NOT_THE_PROJECT.has(
    result.reason ?? sitePublishFailureReason(result.message),
  )
}

/**
 * A project's name as Publish's site name: trimmed and cut to the 80 UTF-16
 * units `sites_create` and every Publish route accept (installed Desktops'
 * Electron included), never inside a character. Projects allow 100.
 */
export function sitePublishName(
  name: string | null | undefined,
): string | undefined {
  let cut = name?.trim().slice(0, 80) ?? ''
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1)
  return cut.trim() || undefined
}
const STOPPED: SitePublishResult = {
  type: 'error',
  code: 'stopped',
  message:
    'Publishing stopped before it finished. Check deployment activity in Manage site, then try again.',
}

/** One NDJSON line per event; the stream ends after `done` or `error`. */
export function sitePublishResponse(
  run: (
    onEvent: (event: SitePublishEvent) => void,
    signal: AbortSignal,
  ) => Promise<unknown>,
  signal: AbortSignal,
): Response {
  const encoder = new TextEncoder()
  const cancelled = new AbortController()
  const stop = AbortSignal.any([signal, cancelled.signal])
  const stream = new ReadableStream<Uint8Array>({
    start(sink) {
      let open = true
      const write = (event: SitePublishEvent) => {
        if (!open) return
        try {
          sink.enqueue(encoder.encode(JSON.stringify(event) + '\n'))
        } catch {
          open = false
        }
      }
      const beat = setInterval(
        () => write({ type: 'heartbeat' }),
        SITE_PUBLISH_HEARTBEAT_MS,
      )
      void run(write, stop)
        .catch(() =>
          write({
            type: 'error',
            code: 'unknown',
            message: 'Publishing failed. Try again.',
          }),
        )
        .finally(() => {
          clearInterval(beat)
          if (!open) return
          open = false
          try {
            sink.close()
          } catch {
            /* Already cancelled. */
          }
        })
    },
    cancel() {
      cancelled.abort()
    },
  })
  return new Response(stream, {
    headers: {
      'Content-Type': 'application/x-ndjson',
      'Cache-Control': 'private, no-store',
      'X-Accel-Buffering': 'no',
    },
  })
}

function parseEvent(line: string): SitePublishEvent | null {
  try {
    const value = JSON.parse(line) as SitePublishEvent
    if (value.type === 'stage' && value.stage in SITE_PUBLISH_STAGE_LABELS)
      return value
    if (
      value.type === 'done' &&
      typeof value.siteId === 'string' &&
      typeof value.url === 'string' &&
      ['preview', 'production'].includes(value.environment)
    )
      return {
        type: 'done',
        siteId: value.siteId,
        environment: value.environment,
        url: value.url,
        ...(value.rootDocumentMissing === true
          ? { rootDocumentMissing: true as const }
          : {}),
      }
    if (value.type === 'error' && typeof value.message === 'string') {
      const replace = value.replace
      return {
        type: 'error',
        message: value.message.slice(0, 4096),
        ...(typeof value.code === 'string' && FAILURE_CODES.has(value.code)
          ? { code: value.code }
          : {}),
        ...(typeof value.reason === 'string' && REASON_TOKEN.test(value.reason)
          ? { reason: value.reason }
          : {}),
        ...(replace &&
        typeof replace.chatId === 'string' &&
        typeof replace.chatTitle === 'string' &&
        typeof replace.url === 'string'
          ? {
              replace: {
                chatId: replace.chatId.slice(0, 160),
                chatTitle: replace.chatTitle.slice(0, 200),
                url: replace.url.slice(0, 2048),
              },
            }
          : {}),
      }
    }
    if (value.type === 'heartbeat') return value
  } catch {
    /* A partial or foreign line is not an event. */
  }
  return null
}

/** Reads a publish stream to its result; a refused request is an error result. */
export async function readSitePublishStream(
  response: Response,
  onEvent: (event: SitePublishEvent) => void = () => {},
): Promise<SitePublishResult> {
  if (
    !response.ok ||
    !response.body ||
    !response.headers.get('content-type')?.includes('application/x-ndjson')
  ) {
    const body = (await response.json().catch(() => null)) as {
      error?: unknown
      message?: unknown
    } | null
    const message =
      typeof body?.message === 'string'
        ? body.message
        : typeof body?.error === 'string'
          ? body.error
          : 'Could not start publishing.'
    return { type: 'error', code: 'refused', message }
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  let result: SitePublishResult | null = null
  try {
    while (!result) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += value
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''
      for (const line of lines) {
        const event = line.trim() ? parseEvent(line) : null
        if (!event) continue
        onEvent(event)
        if (event.type === 'done' || event.type === 'error') {
          result = event
          break
        }
      }
    }
  } catch {
    return STOPPED
  } finally {
    reader.cancel().catch(() => {})
  }
  return result ?? STOPPED
}
