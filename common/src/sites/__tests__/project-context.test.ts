import { describe, expect, test } from 'bun:test'
import {
  detectSiteCompatibility,
  SITE_DETECTION_MAX_BYTES,
  sitesForProject,
} from '../project-context'

const files = (...paths: string[]) =>
  paths.map((path) => ({ path, kind: 'file' }))
const packageJson = (
  dependencies: Record<string, string>,
  build = 'vite build',
) => JSON.stringify({ dependencies, scripts: { build } })

describe('Sites compatibility hints', () => {
  test('a single UTF-8 mark in package.json counts toward the detection limit', () => {
    const pkg = packageJson({ vite: '^7' })
    const compatible = (packageJson: string) =>
      detectSiteCompatibility({
        files: files('index.html', 'package.json'),
        packageJson,
      }).compatible
    expect(compatible('\uFEFF' + pkg.padEnd(SITE_DETECTION_MAX_BYTES - 3))).toBe(true)
    expect(compatible('\uFEFF' + pkg.padEnd(SITE_DETECTION_MAX_BYTES - 2))).toBe(false)
    expect(compatible('\uFEFF\uFEFF' + pkg)).toBe(false)
  })

  test('recognizes existing Workers and static projects regardless of their author', () => {
    expect(
      detectSiteCompatibility({ files: files('wrangler.toml') }).compatible,
    ).toBe(true)
    expect(
      detectSiteCompatibility({ files: files('index.html') }).compatible,
    ).toBe(true)
    for (const build of [
      'vite build',
      'tsc -b&&vite build&&node --version',
      'npx vite build&&node scripts/postbuild.mjs',
      'bunx vue-tsc -b&&bunx vite build&&node --version',
    ])
      expect(
        detectSiteCompatibility({
          files: files('index.html', 'package.json'),
          packageJson: packageJson({ vite: '^7' }, build),
        }).compatible,
      ).toBe(true)
    expect(
      detectSiteCompatibility({
        files: files('package.json'),
        packageJson: packageJson(
          { next: '^15', '@opennextjs/cloudflare': '^1' },
          'opennextjs-cloudflare build',
        ),
      }),
    ).toEqual({
      compatible: true,
      reason: 'Next.js with automatic OpenNext setup',
    })
  })

  test('a web dependency or nested example does not declare this workspace compatible', () => {
    for (const input of [
      {
        files: files('index.html', 'package.json'),
        packageJson: packageJson({ vite: '^7' }, 'tsc -b&&vite build-tools'),
      },
      {
        files: files('index.html', 'package.json'),
        packageJson: packageJson({ vite: '^7' }, 'npm exec -- vite build-tools&&node --version'),
      },
      {
        files: files('package.json'),
        packageJson: packageJson({ react: '^19' }),
      },
      {
        files: files('index.html'),
        packageJson: packageJson({ next: '^15' }, 'next build'),
      },
      {
        files: files('index.html'),
        packageJson: packageJson({ express: '^5' }),
      },
      { files: files('examples/wrangler.jsonc', 'public/index.html') },
      { files: [{ path: 'wrangler.json', kind: 'directory' }] },
      { files: files('package.json'), packageJson: '{invalid' },
    ])
      expect(detectSiteCompatibility(input).compatible).toBe(false)
  })

  test('a delegated Vite build needs an exact frontend script at the root', () => {
    const compatible = (build: string, target: string, extra: Record<string, string> = {}) =>
      detectSiteCompatibility({
        files: files('package.json', 'index.html'),
        packageJson: JSON.stringify({
          devDependencies: { vite: '7', ...extra },
          scripts: { build, 'build:client': target },
        }),
      }).compatible
    for (const manager of ['npm', 'pnpm', 'yarn', 'bun'])
      expect(compatible(`${manager} run build:client`, 'vite build')).toBe(true)
    for (const manager of ['pnpm', 'yarn', 'bun'])
      expect(compatible(`tsc -b && ${manager} build:client`, 'vite build')).toBe(true)
    expect(compatible('npm build:client', 'vite build')).toBe(false)
    expect(compatible('pnpm build:client --ssr', 'vite build')).toBe(false)
    expect(compatible('yarn build:client', 'vite build --ssr')).toBe(false)
    expect(compatible('bun build:client', 'vite build', { express: '5' })).toBe(false)
    expect(compatible('tsc -b && npm run build:client', 'vite build')).toBe(true)
    expect(compatible('vue-tsc --noEmit&&pnpm run build:client', 'vite build')).toBe(true)
    expect(compatible('npx tsc -b && npm run build:client', 'vite build')).toBe(true)
    expect(compatible('bunx vue-tsc --noEmit&&bun run build:client', 'vite build')).toBe(true)
    expect(compatible('pnpm exec tsc -b && pnpm run build:client', 'vite build')).toBe(true)
    expect(compatible('npm run build:client', 'tsc -b && vite build')).toBe(true)
    expect(compatible('pnpm run build:client', 'vue-tsc --noEmit&&vite build')).toBe(true)
    expect(compatible('npm run build:client', 'npx tsc -p tsconfig.app.json && vite build')).toBe(true)
    expect(compatible('npm run build:client', 'tsc -b && npm exec -- vite build')).toBe(true)
    expect(compatible('tsc -b && pnpm run build:client', 'pnpm exec vite build')).toBe(true)
    expect(compatible('npm run build:client', 'npx vite@latest build')).toBe(false)
    expect(compatible('npm run build:client', 'npx vite build --ssr')).toBe(false)
    expect(compatible('npm run build:client', 'tsc -b && vite build --ssr')).toBe(false)
    expect(compatible('npm run build:client', 'tsc -b && vite build && node server.js')).toBe(false)
    expect(compatible('npm run build:client', 'tsc -b && npm run build:web')).toBe(false)
    expect(compatible('vue-tsc --build && npm run build:client', 'tsc -b && vite build')).toBe(false)
    expect(compatible('tsc -b && npm run build:client', 'tsc -b && npx vite build')).toBe(false)
    expect(compatible('npx tsc -b && npm run build:client', 'vite build --ssr')).toBe(false)
    expect(compatible('tsc -b && npm run build:client', 'vite build --ssr')).toBe(false)
    expect(compatible('tsc -b || npm run build:client', 'vite build')).toBe(false)
    expect(compatible('npm run build:web', 'vite build')).toBe(false)
    expect(compatible('npm run build:client', 'vite build --ssr')).toBe(false)
    expect(compatible('npm run build:client -- --ssr', 'vite build')).toBe(false)
    expect(compatible('npm run build:client', 'vite build', { express: '5' })).toBe(false)
  })

  test('the Vue TypeScript build must delegate to a Vite frontend at the root', () => {
    const compatible = (target: string, build = 'run-p type-check "build-only {@}" --') =>
      detectSiteCompatibility({
        files: files('index.html', 'package.json'),
        packageJson: JSON.stringify({
          dependencies: { vue: '^3', vite: '^8' },
          scripts: { build, 'build-only': target, 'type-check': 'vue-tsc --build' },
        }),
      }).compatible
    expect(compatible('vite build')).toBe(true)
    expect(compatible('vite build --ssr')).toBe(false)
    expect(compatible('vite build', 'run-p type-check server')).toBe(false)
  })

  test('offers automatic OpenNext setup only for a root Next application', () => {
    expect(
      detectSiteCompatibility({
        files: files('package.json'),
        packageJson: packageJson({ next: '^16.4.1' }, 'next build'),
      }),
    ).toEqual({
      compatible: true,
      reason: 'Next.js with automatic OpenNext setup',
    })
    expect(
      detectSiteCompatibility({
        files: files('package.json'),
        packageJson: JSON.stringify({
          dependencies: { next: '^16.4.1' },
          scripts: { dev: 'next dev --turbopack' },
        }),
      }).compatible,
    ).toBe(true)
    expect(
      detectSiteCompatibility({
        files: files('package.json'),
        packageJson: packageJson({ next: '^16.4.1' }, 'tsc'),
      }).compatible,
    ).toBe(false)
  })

  test('recognizes a structured deployment manifest and rejects incomplete/oversized metadata', () => {
    const manifest = {
      entrypoint: 'index.js',
      compatibilityDate: '2026-10-01',
      modules: [{ name: 'index.js', type: 'esm', path: './worker.js' }],
    }
    for (const prefix of ['', '\uFEFF'])
      expect(
        detectSiteCompatibility({
          files: [],
          manifestJson: prefix + JSON.stringify(manifest),
        }).compatible,
      ).toBe(true)
    for (const manifestJson of [
      '\uFEFF\uFEFF' + JSON.stringify(manifest),
      '\uFEFF' + JSON.stringify(manifest).padEnd(SITE_DETECTION_MAX_BYTES),
      JSON.stringify({ ...manifest, entrypoint: 'missing.js' }),
      JSON.stringify({ ...manifest, modules: [] }),
      JSON.stringify({ ...manifest, compatibilityDate: 'invalid' }),
      ' '.repeat(SITE_DETECTION_MAX_BYTES + 1) + JSON.stringify(manifest),
    ])
      expect(
        detectSiteCompatibility({ files: [], manifestJson }).compatible,
      ).toBe(false)
  })
})

test('site association uses exact persisted project attribution and never names or missing ids', () => {
  const sites = [
    { id: 'a', name: 'Same name', analytics: { originProjectId: 'project-a' } },
    { id: 'b', name: 'Same name', analytics: { originProjectId: 'project-b' } },
    { id: 'c', name: 'project-a', analytics: null },
    { id: 'd', name: 'Same name' },
  ]
  expect(sitesForProject(sites, 'project-a').map((site) => site.id)).toEqual([
    'a',
  ])
  expect(sitesForProject(sites, null)).toEqual([])
  expect(sitesForProject(sites, '')).toEqual([])
})
