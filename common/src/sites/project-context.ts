/** These hints offer publishing; the Publish button's build (publish.ts) is the real check. */
export const SITE_DETECTION_MAX_BYTES = 64 * 1024
export const SITE_DEPLOY_MANIFEST_FILES = [
  'freebuff-site.json',
  'sites.manifest.json',
  'deploy.json',
] as const

// The compiler and Vite can each have a package runner, even when the shell
// chain has no spaces. Group 1 identifies the compiler to restore, if any.
const runner = /(?:(?:npx|npm\s+exec(?:\s+--)?|pnpm\s+exec|bunx)\s+)?/.source
const typeCheck = /(tsc|vue-tsc)(?:\s+[\w./=:+-]+)*\s*&&\s*/.source
export const SITE_VITE_BUILD_SCRIPT = new RegExp(
  String.raw`^\s*(?:${runner}${typeCheck})?${runner}vite\s+build(?=\s|&&|$)`,
)

// Follow one root script. A single compiler check may gate the delegation
// or the target. Group 1 is the compiler, group 2 of the alias is the name.
// The target can use the same runner as a direct Vite build. It must end
// at Vite, without flags, another alias or more commands.
const gate = `(?:${runner}${typeCheck})?`
export const SITE_VITE_BUILD_ALIAS = new RegExp(
  `^${gate}(?:npm|pnpm|yarn|bun) run (build-only|build:client|build:web)$`,
)
export const SITE_VITE_BUILD_TARGET = new RegExp(`^${gate}${runner}vite build$`)

// The create-vue TypeScript starter runs the type check and Vite in
// parallel. A build-only script on its own says nothing about what runs.
export const SITE_VUE_BUILD_SCRIPTS = {
  build: 'run-p type-check "build-only {@}" --',
  'build-only': 'vite build',
  'type-check': 'vue-tsc --build',
} as const
export const SITE_SERVER_PACKAGES = [
  'next',
  '@sveltejs/kit',
  'nuxt',
  'express',
  'fastify',
  '@nestjs/core',
] as const

export type SiteCompatibility = { compatible: boolean; reason?: string }

function objectJson(
  content: string | undefined,
  kind: 'manifest' | 'package',
): Record<string, unknown> | null {
  if (
    !content ||
    content.length > SITE_DETECTION_MAX_BYTES ||
    new TextEncoder().encode(content).byteLength > SITE_DETECTION_MAX_BYTES
  )
    return null
  try {
    // Match the byte readers. The mark still counts toward the size limit.
    const parsed: unknown = JSON.parse(
      kind === 'manifest' ? content.replace(/^\uFEFF/, '') : content,
    )
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/**
 * Inspect only root metadata supplied by the existing workspace files API.
 * Never execute config/scripts or search child projects; a monorepo dependency
 * alone does not establish that the current workspace is a deployable app.
 */
export function detectSiteCompatibility(input: {
  files: readonly { path: string; kind?: string }[]
  packageJson?: string
  manifestJson?: string
}): SiteCompatibility {
  const names = new Set(
    input.files
      .slice(0, 1000)
      .filter((file) => file.kind !== 'directory' && !/[\\/]/.test(file.path))
      .map((file) => file.path),
  )
  const manifest = objectJson(input.manifestJson, 'manifest')
  if (
    manifest &&
    typeof manifest.entrypoint === 'string' &&
    typeof manifest.compatibilityDate === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(manifest.compatibilityDate) &&
    Array.isArray(manifest.modules) &&
    manifest.modules.length > 0 &&
    manifest.modules.length <= 100 &&
    manifest.modules.some((module: unknown) => {
      const value = record(module)
      return (
        value.type === 'esm' &&
        value.name === manifest.entrypoint &&
        typeof value.path === 'string' &&
        value.path.length > 0
      )
    })
  )
    return { compatible: true, reason: 'Freebuff Sites deployment manifest' }

  if (
    ['wrangler.json', 'wrangler.jsonc', 'wrangler.toml'].some((name) =>
      names.has(name),
    )
  )
    return { compatible: true, reason: 'Cloudflare Workers configuration' }

  const pkg = objectJson(input.packageJson, 'package')
  const dependencies = {
    ...record(pkg?.dependencies),
    ...record(pkg?.devDependencies),
  }
  const has = (name: string) => typeof dependencies[name] === 'string'
  const scripts = record(pkg?.scripts)
  const build = typeof scripts.build === 'string' ? scripts.build : ''
  // Next is prepared by sites_prepare_next before upload. Requiring a real root
  // package plus its Next build/dev command avoids lighting up monorepo tooling
  // packages which merely depend on Next.
  if (
    names.has('package.json') &&
    has('next') &&
    [build, scripts.dev].some(
      (command) =>
        typeof command === 'string' &&
        /(?:^|[\s;&])(?:next\s+(?:build|dev)|opennextjs-cloudflare\s+build)(?:[\s;&]|$)/.test(
          command,
        ),
    )
  )
    return { compatible: true, reason: 'Next.js with automatic OpenNext setup' }
  const workerAdapter = [
    '@opennextjs/cloudflare',
    '@sveltejs/adapter-cloudflare',
    '@astrojs/cloudflare',
    '@cloudflare/vite-plugin',
  ].some(has)
  if (workerAdapter && build)
    return { compatible: true, reason: 'Workers build adapter' }

  // Ordinary SSR builds and server frameworks need a real Workers adapter.
  if (SITE_SERVER_PACKAGES.some(has)) return { compatible: false }

  const vueBuild =
    has('vue') &&
    Object.entries(SITE_VUE_BUILD_SCRIPTS).every(
      ([name, command]) => scripts[name] === command,
    )
  const alias = SITE_VITE_BUILD_ALIAS.exec(build.trim())
  const target = alias && scripts[alias[2]!]
  const match = typeof target === 'string' && SITE_VITE_BUILD_TARGET.exec(target)
  const delegated = match && !(alias?.[1] && match[1])
  if (
    names.has('index.html') &&
    (!names.has('package.json') ||
      (has('vite') &&
        (vueBuild ||
          delegated ||
          SITE_VITE_BUILD_SCRIPT.test(build) ||
          /(?:^|\s)vite\s+build(?:\s|$)/.test(build))))
  )
    return {
      compatible: true,
      reason: has('vite') ? 'Vite static frontend' : 'Static website',
    }

  return { compatible: false }
}

/** Owner-filtered catalog only. Attribution is an exact link, never a name guess. */
export function sitesForProject<
  T extends { analytics?: { originProjectId?: string } | null },
>(sites: readonly T[], projectId: string | null | undefined): T[] {
  if (!projectId) return []
  return sites.filter((site) => site.analytics?.originProjectId === projectId)
}
