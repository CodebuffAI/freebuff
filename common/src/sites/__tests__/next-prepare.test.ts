import { afterEach, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { SITE_MAX_INLINE_BYTES } from '../assets'
import { SitesClient } from '../client'
import { bundleSite } from '../local-files'
import { sitePublishFailureReason } from '../publish-events'
import { withNodeStdinProbe } from './node-transport-fixture'
import {
  NEXT_ADAPTER_VERSION,
  NEXT_WRANGLER_VERSION,
  nextInstallInvocation,
  nextPreparationEnvironment,
  nextPreparationScript,
  parseNextBuildIssue,
  parseNextPreparationError,
  prepareNextSite,
  stopPreparation,
} from '../next-prepare'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  )
})

test('Windows package shims use only fixed install words while native builds remain direct', () => {
  for (const manager of ['npm', 'pnpm', 'yarn']) {
    const windows = nextInstallInvocation(manager, 'win32')
    const posix = nextInstallInvocation(manager, 'linux')
    expect(windows.command).toBe('cmd.exe')
    expect(windows.args.slice(0, 3)).toEqual(['/d', '/s', '/c'])
    expect(windows.args[3]).toBe(`${manager}.cmd ${posix.args.join(' ')}`)
    expect(windows.args[3]).toMatch(/^[A-Za-z0-9@/_. -]+$/)
    expect(windows.windowsVerbatimArguments).toBe(true)
    expect(posix.command).toBe(manager)
    expect(posix.windowsVerbatimArguments).toBe(false)
    expect(posix.args.slice(-2)).toEqual([
      `@opennextjs/cloudflare@${NEXT_ADAPTER_VERSION}`,
      `wrangler@${NEXT_WRANGLER_VERSION}`,
    ])
  }
  expect(nextInstallInvocation('bun', 'win32')).toEqual(
    nextInstallInvocation('bun', 'linux'),
  )
  expect(() => nextInstallInvocation('npm & whoami', 'win32')).toThrow(
    'Unsupported package manager',
  )
  expect(() => nextInstallInvocation('C:\\tools\\npm.cmd', 'win32')).toThrow(
    'Unsupported package manager',
  )
})

async function fixture({
  previewSeedExit = 0,
  workerBytes = 0,
  buildError = '',
  buildScript = 'next build',
} = {}) {
  const root = await mkdtemp(join(tmpdir(), 'next-prepare-'))
  roots.push(root)
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'app',
      dependencies: { next: '16.4.1' },
      scripts: { build: buildScript },
    }),
  )
  await writeFile(
    join(root, 'next.config.ts'),
    'export default { trailingSlash: true }\n',
  )
  await writeFile(join(root, 'wrangler.toml'), 'name = "existing-deployment"\n')
  for (const [name, version] of [
    ['next', '16.4.1'],
    ['@opennextjs/cloudflare', NEXT_ADAPTER_VERSION],
    ['wrangler', NEXT_WRANGLER_VERSION],
  ]) {
    const directory = join(root, 'node_modules', name)
    await mkdir(directory, { recursive: true })
    await writeFile(
      join(directory, 'package.json'),
      JSON.stringify({
        name,
        version,
        type: 'module',
        exports: { '.': './index.js' },
      }),
    )
    await writeFile(join(directory, 'index.js'), '')
  }
  await writeFile(
    join(root, 'node_modules/wrangler/index.js'),
    'export function unstable_readConfig(){return {vars:{APP_ORIGIN:"http://localhost:8787"},d1_databases:[{binding:"NOTES",database_id:"must-not-copy"}],r2_buckets:[{binding:"UPLOADS",bucket_name:"must-not-copy",remote:true}]}}',
  )
  const adapter = join(root, 'node_modules/@opennextjs/cloudflare/dist/cli')
  await mkdir(adapter, { recursive: true })
  await writeFile(
    join(adapter, 'index.js'),
    `
    import {mkdir,writeFile} from 'node:fs/promises';
    import {existsSync} from 'node:fs';
    import {pathToFileURL} from 'node:url';
    if(process.argv.includes('populateCache')) process.exit(${previewSeedExit});
    if(${!!buildError} && process.argv.includes('freebuff.open-next.config.ts')) {
      console.error(${JSON.stringify(buildError)});
      process.exit(1);
    }
    // Like the pinned OpenNext adapter, require a config in the app directory.
    if(!existsSync('next.config.ts')) await import(pathToFileURL('next.config.mjs').href);
    for(const path of ['.next','.open-next/assets/_next/static','.open-next/cache/build-123','.open-next/cache/__fetch/build-123']) await mkdir(path,{recursive:true});
    await writeFile('.next/BUILD_ID','build-123');
    await writeFile('.next/prerender-manifest.json',JSON.stringify({preview:{previewModeId:'a'.repeat(32)}}));
    await writeFile('.open-next/worker.js','export default {fetch:()=>new Response("Next")}; export class DOQueueHandler{}; export class DOShardedTagCache{};');
    await writeFile('.open-next/assets/_next/static/app.js','console.log("public")');
    await writeFile('.open-next/assets/_next/static/app.js.map','private source map');
    await writeFile('.open-next/cache/build-123/index.cache','{"html":"private prerender"}');
    await writeFile('.open-next/cache/__fetch/build-123/fetch-key','{"data":"private fetch cache"}');
    console.log('build log stays local');
  `,
  )
  const wrangler = join(root, 'node_modules/wrangler/bin')
  await mkdir(wrangler, { recursive: true })
  await writeFile(
    join(wrangler, 'wrangler.js'),
    `
    import {mkdir,copyFile,readFile,writeFile} from 'node:fs/promises';
    if(!process.argv.includes('--dry-run')) process.exit(9);
    const out=process.argv[process.argv.indexOf('--outdir')+1];
    await mkdir(out,{recursive:true});
    const config=JSON.parse(await readFile(process.argv[process.argv.indexOf('--config')+1],'utf8'));
    if (${workerBytes} && !process.argv.includes('--minify')) {
      const code = await readFile(config.main,'utf8');
      await writeFile(out+'/deploy-entry.js',code.padEnd(${workerBytes}));
    } else await copyFile(config.main,out+'/deploy-entry.js');
  `,
  )
  return root
}

test.skipIf(process.platform === 'win32')(
  'large Next preparation programs execute through stdin instead of the Windows-limited command line',
  async () => {
    const root = await fixture()
    const { result, records } = await withNodeStdinProbe(root, () =>
      prepareNextSite(root, '.', undefined, { realtime: true }),
    )
    expect(records).toHaveLength(1)
    expect(records[0].bytes).toBeGreaterThan(32767)
    expect(records[0].args).toEqual(['--input-type=module', '-'])
    expect((await bundleSite(root, result.manifestPath)).realtime).toBe(true)
  },
)

async function preparedConfig(root: string, file = 'freebuff.open-next.config.ts') {
  // Load the generated config as the adapter would, including its overrides.
  const adapter = join(root, 'node_modules/@opennextjs/cloudflare')
  await writeFile(
    join(adapter, 'package.json'),
    JSON.stringify({
      type: 'module',
      exports: { '.': './index.js', './*': './dist/api/*.js' },
    }),
  )
  await writeFile(
    join(adapter, 'index.js'),
    'export const defineCloudflareConfig = () => ({});',
  )
  await writeFile(
    join(adapter, 'index.d.ts'),
    'export function defineCloudflareConfig(options: unknown): { default: object; cloudflare: object };',
  )
  // The pinned adapter exposes these subpaths through package exports only.
  for (const [dir, name] of [
    ['incremental-cache', 'r2-incremental-cache'],
    ['queue', 'do-queue'],
    ['tag-cache', 'do-sharded-tag-cache'],
  ] as const) {
    const folder = join(adapter, 'dist/api/overrides', dir)
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, name + '.js'), 'export default () => ({});')
    await writeFile(
      join(folder, name + '.d.ts'),
      'export default function override(options: unknown): object;',
    )
  }
  const config = await import(pathToFileURL(join(root, file)).href)
  return config.default
}

test.each(['ts', 'js', 'mjs'])(
  'Publish loads open-next.config.%s under strict TypeScript settings',
  async (ext) => {
    const root = await fixture()
    const pkg = join(root, 'package.json')
    await writeFile(
      pkg,
      JSON.stringify({
        ...JSON.parse(await readFile(pkg, 'utf8')),
        type: 'module',
      }),
    )
    const config = join(root, 'open-next.config.' + ext)
    await writeFile(
      config,
      'export default { default: {}, buildCommand: "npm run custom" }',
    )
    await prepareNextSite(root, '.', undefined, { forPublish: true })

    expect((await preparedConfig(root)).buildCommand).toBe('npm run custom')

    // Next checks the generated wrapper along with the project's own .ts files.
    const ts = await import('typescript')
    // A tsc step before Next can still use the older node resolver.
    for (const moduleResolution of [
      ts.ModuleResolutionKind.Bundler,
      ts.ModuleResolutionKind.Node10,
      ts.ModuleResolutionKind.NodeNext,
    ]) {
      const program = ts.createProgram(
        [join(root, 'freebuff.open-next.config.ts')],
        {
          module:
            moduleResolution === ts.ModuleResolutionKind.NodeNext
              ? ts.ModuleKind.NodeNext
              : ts.ModuleKind.ESNext,
          moduleResolution,
          noEmit: true,
          strict: true,
          allowJs: false,
          noPropertyAccessFromIndexSignature: true,
          lib: ['lib.es5.d.ts'],
          types: [],
          skipLibCheck: true,
        },
      )
      expect(
        program.getSemanticDiagnostics().map((d) => d.messageText),
      ).toEqual([])
      if (ext === 'ts') expect(program.getSourceFile(config)).toBeDefined()
    }
  },
)

test('OpenNext does not invoke its own build script or replace a project build command', async () => {
  const build = 'opennextjs-cloudflare build'
  const prepare = async (scripts: Record<string, string>, command?: string) => {
    const root = await fixture()
    const pkg = join(root, 'package.json')
    const original = JSON.stringify({
      dependencies: { next: '16.4.1' },
      scripts,
    })
    await writeFile(pkg, original)
    if (command)
      await writeFile(
        join(root, 'open-next.config.ts'),
        `export default { buildCommand: ${JSON.stringify(command)} }`,
      )
    await prepareNextSite(root, '.', undefined, { forPublish: true })
    expect(await readFile(pkg, 'utf8')).toBe(original)

    return (await preparedConfig(root)).buildCommand
  }
  const command = await prepare({ build })
  expect(command).toMatch(
    /^(?:node|bun --no-env-file) node_modules\/next\/dist\/bin\/next build$/,
  )
  for (const runner of ['npx', 'pnpm exec'])
    expect(await prepare({ build: `${runner} ${build}` })).toBe(command)
  expect(
    await prepare({ build: `npx ${build} --config custom` }),
  ).toBeUndefined()
  expect(await prepare({ build }, 'npm run custom')).toBe('npm run custom')
  expect(await prepare({ build, prebuild: 'npm run check' })).toBeUndefined()
  expect(await prepare({ build, postbuild: 'npm run check' })).toBeUndefined()
  expect(await prepare({ build: build + ' && npm run check' })).toBeUndefined()
  expect(await prepare({ build: 'next build' })).toBeUndefined()

  const legacy = 'next build --no-lint'
  expect(await prepare({ build: legacy })).toBe(command)
  expect(await prepare({ build: 'npx ' + legacy })).toBe(command)
  expect(await prepare({ build: 'pnpm exec ' + legacy })).toBe(command)
  expect(await prepare({ build: 'npx next@15 build --no-lint' })).toBeUndefined()
  expect(await prepare({ build: 'npx ' + legacy + ' && npm run check' })).toBeUndefined()
  expect(await prepare({ build: legacy }, 'npm run custom')).toBe('npm run custom')
  expect(await prepare({ build: legacy, prebuild: 'npm run lint' })).toBeUndefined()
  expect(await prepare({ build: 'eslint . && ' + legacy })).toBeUndefined()
  expect(await prepare({ build: legacy + ' --debug' })).toBeUndefined()
})

test('Next 16 can use the configured webpack build without replaying custom scripts or ordinary failures', async () => {
  const buildError =
    'ERROR: This build is using Turbopack, with a `webpack` config and no `turbopack` config.'
  const root = await fixture({ buildError })
  const publish = (dir: string) =>
    prepareNextSite(dir, '.', undefined, { forPublish: true })
  const pkg = join(root, 'package.json')
  const original = await readFile(pkg, 'utf8')
  await publish(root)
  expect(await readFile(pkg, 'utf8')).toBe(original)
  const config = await preparedConfig(
    root,
    'freebuff-sites-build/webpack.config.mjs',
  )
  expect(config.buildCommand).toMatch(
    /^(?:node|bun --no-env-file) node_modules\/next\/dist\/bin\/next build --webpack$/,
  )

  // A package runner can launch Next directly or via our OpenNext wrapper.
  const buildScript = 'opennextjs-cloudflare build'
  for (const build of [
    buildScript,
    'next build --no-lint',
    'npx next build --no-lint',
    'npx next build',
    'npm exec -- next build',
  ]) {
    const project = await fixture({ buildError, buildScript: build })
    await publish(project)
    expect(
      (await preparedConfig(project, 'freebuff-sites-build/webpack.config.mjs'))
        .buildCommand,
    ).toBe(config.buildCommand)
  }

  for (const build of [
    'npx next build --debug',
    'npx next build && npm run check',
  ]) {
    const project = await fixture({ buildError, buildScript: build })
    await expect(publish(project)).rejects.toThrow('building Next.js')
  }

  // An explicit OpenNext command must never be replaced by the retry.
  const override = await fixture({ buildError, buildScript })
  await writeFile(
    join(override, 'open-next.config.ts'),
    'export default { buildCommand: "npm run custom" }',
  )
  await expect(publish(override)).rejects.toThrow('building Next.js')

  const custom = await fixture({ buildError })
  const project = JSON.parse(original)
  project.scripts.prebuild = 'npm run generate'
  await writeFile(join(custom, 'package.json'), JSON.stringify(project))
  await expect(publish(custom)).rejects.toThrow('building Next.js')
  const broken = await fixture({ buildError: 'Failed to compile' })
  await expect(publish(broken)).rejects.toThrow('building Next.js')
})

test('Publish fits the Worker and private Next.js cache together without dropping entries', async () => {
  // The ordinary Worker fits with either the rules or the private cache alone.
  const root = await fixture({ workerBytes: SITE_MAX_INLINE_BYTES - 96 })
  const result = await prepareNextSite(root, '.', undefined, { forPublish: true })
  const bundle = await bundleSite(root, result.manifestPath)
  expect(bundle.modules.map((m) => m.name)).toEqual(['deploy-entry.js'])
  const entries = bundle.cache?.map((entry) =>
    Buffer.from(entry.contentBase64, 'base64').toString(),
  )
  expect(entries?.sort()).toEqual([
    '{"data":"private fetch cache"}',
    '{"html":"private prerender"}',
  ])
  expect(bundle.assets?.map((asset) => asset.path)).toEqual([
    '/_headers',
    '/_next/static/app.js',
  ])
})

test('Publish leaves room for pages and scripts required inline with the Worker', async () => {
  // The Worker, cache and rules fit. Staging cannot remove a review page.
  const root = await fixture({ workerBytes: SITE_MAX_INLINE_BYTES - 4096 })
  const page = '<main>' + 'p'.repeat(8192) + '</main>'
  await mkdir(join(root, '.open-next/assets'), { recursive: true })
  await writeFile(join(root, '.open-next/assets/index.html'), page)
  const result = await prepareNextSite(root, '.', undefined, { forPublish: true })
  const bundle = await bundleSite(root, result.manifestPath)
  const files = [...bundle.modules, ...bundle.cache!, ...bundle.assets!]
  const bytes = files.reduce(
    (sum, file) => sum + Buffer.from(file.contentBase64, 'base64').length,
    0,
  )
  expect(bytes).toBeLessThanOrEqual(SITE_MAX_INLINE_BYTES)
  expect(bundle.cache).toHaveLength(2)
  const index = bundle.assets?.find((asset) => asset.path === '/index.html')
  expect(index?.contentBase64).toBe(Buffer.from(page).toString('base64'))
})

test('a Next app using framework defaults can publish without keeping a config file', async () => {
  const root = await fixture()
  await rm(join(root, 'next.config.ts'))
  const result = await prepareNextSite(root, '.', undefined, { forPublish: true })
  expect((await bundleSite(root, result.manifestPath)).runtime).toBe('opennext')
  await expect(readFile(join(root, 'next.config.mjs'))).rejects.toMatchObject({
    code: 'ENOENT',
  })
})

test('prepares the same private cache and public artifact contract without replacing user configs', async () => {
  const root = await fixture()
  const result = await prepareNextSite(root)
  expect(result.runtime).toBe('opennext')
  expect(await readFile(join(root, 'next.config.ts'), 'utf8')).toBe(
    'export default { trailingSlash: true }\n',
  )
  expect(await readFile(join(root, 'wrangler.toml'), 'utf8')).toBe(
    'name = "existing-deployment"\n',
  )
  expect(await readFile(join(root, result.logPath), 'utf8')).toContain(
    'build log stays local',
  )
  const bundle = await bundleSite(root, result.manifestPath)
  expect(bundle.runtime).toBe('opennext')
  expect(bundle.compatibilityFlags).toContain('disable_ctx_exports')
  expect(bundle.compatibilityFlags).not.toContain('enable_ctx_exports')
  expect(bundle.assets?.map((asset) => asset.path)).toEqual([
    '/_headers',
    '/_next/static/app.js',
  ])
  const hashed = (route: string) =>
    createHash('sha256').update(route).digest('hex')
  expect(bundle.cache?.map((entry) => entry.key).sort()).toEqual(
    [
      `incremental-cache/build-123/${hashed('/fetch-key')}.fetch`,
      `incremental-cache/build-123/${hashed('/index')}.cache`,
    ].sort(),
  )
  expect(
    bundle.assets?.some((asset) =>
      Buffer.from(asset.contentBase64, 'base64').toString().includes('private'),
    ),
  ).toBe(false)
  const local = await readFile(
    join(root, result.localWranglerConfigPath),
    'utf8',
  )
  expect(local).toContain('NEXT_CACHE_DO_QUEUE')
  expect(local).toContain('NEXT_TAG_CACHE_DO_SHARDED')
  expect(local).toContain('enable_ctx_exports')
  expect(local).toContain('NOTES')
  expect(local).toContain('UPLOADS')
  expect(local).toContain('http://localhost:8787')
  expect(local).not.toContain('must-not-copy')
  expect(local).not.toContain('"remote"')
  await prepareNextSite(root)
  expect(
    (await readFile(join(root, '.gitignore'), 'utf8')).split(
      '/freebuff-sites-build/',
    ),
  ).toHaveLength(2)
})

// Incident guard: every first Next.js publish failed on Node 20, 24 and 26.
// The program asked Node for the adapter before installing it, Node kept the
// miss, and the build step right after the install could not find the adapter.
// The adapter's entry sits under dist/, as the real one does: a package with an
// index.js at its root is still found and hides the failure.
test.skipIf(process.platform === 'win32')(
  'a first build installs the adapter and finds it in the same run',
  async () => {
    const root = await fixture()
    const adapter = join(root, 'node_modules/@opennextjs/cloudflare')
    await rm(join(adapter, 'index.js'))
    await mkdir(join(adapter, 'dist/api'))
    await writeFile(join(adapter, 'dist/api/index.js'), '')
    await writeFile(
      join(adapter, 'package.json'),
      JSON.stringify({
        name: '@opennextjs/cloudflare',
        version: NEXT_ADAPTER_VERSION,
        type: 'module',
        main: './dist/api/index.js',
        exports: { '.': './dist/api/index.js' },
      }),
    )
    const staged = join(root, 'staged')
    await mkdir(staged)
    await rename(join(root, 'node_modules/@opennextjs'), join(staged, 'scope'))
    const bin = join(root, 'install-bin')
    await mkdir(bin)
    await writeFile(
      join(bin, 'npm'),
      `#!/bin/sh\nmv '${join(staged, 'scope')}' node_modules/@opennextjs\n`,
      { mode: 0o755 },
    )
    const previousPath = process.env.PATH
    try {
      process.env.PATH = bin + delimiter + (previousPath ?? '')
      expect((await prepareNextSite(root)).runtime).toBe('opennext')
    } finally {
      if (previousPath === undefined) delete process.env.PATH
      else process.env.PATH = previousPath
    }
  },
)

// User report 2026-12-03: on Windows a Bun project failed with "spawn bun ENOENT" while Bun sat in
// ~/.bun/bin, off the PATH Desktop started with. OpenNext's build then runs "bun run build" by
// name, so finding Bun for the install alone is not enough.
const node = Bun.which('node')

// Real Node subprocesses exercise executable lookup with a different PATH
// and restored bin links in each workspace, which can take over a second.
test.skipIf(!node || process.platform === 'win32')(
  'Publish can launch a plain, installed Next build without a package runner or bin link',
  async () => {
    const prepare = async (
      missing: 'runner' | 'link' | 'execute-bit' | 'neither',
      scripts: Record<string, string> = { build: 'next build' },
      options: { preview?: boolean; customConfig?: boolean } = {},
    ) => {
      const root = await fixture()
      const pkg = JSON.stringify({ dependencies: { next: '16.4.1' }, scripts })
      await writeFile(join(root, 'package.json'), pkg)
      await writeFile(join(root, 'yarn.lock'), '# yarn lockfile v1\n')
      const cli = join(root, 'node_modules/next/dist/bin')
      await mkdir(cli, { recursive: true })
      await writeFile(join(cli, 'next'), 'process.exit(0)', {
        mode: missing === 'execute-bit' ? 0o644 : 0o755,
      })
      const bin = join(root, 'node_modules/.bin')
      await mkdir(bin)
      if (missing !== 'link') await symlink(join(cli, 'next'), join(bin, 'next'))
      const path = join(root, 'path')
      await mkdir(path)
      await symlink(node!, join(path, 'node'))
      if (missing !== 'runner') await symlink(node!, join(path, 'yarn'))
      if (options.customConfig)
        await writeFile(join(root, 'open-next.config.ts'), 'export default {}')
      const result = spawnSync(node!, ['--input-type=module', '-'], {
        cwd: root,
        input: nextPreparationScript(options.preview ? {} : { forPublish: true }),
        encoding: 'utf8',
        env: { ...nextPreparationEnvironment(process.env), PATH: path },
      })
      expect(result.status).toBe(0)
      expect(await readFile(join(root, 'package.json'), 'utf8')).toBe(pkg)
      return (await preparedConfig(root)).buildCommand
    }
    const cli = 'node node_modules/next/dist/bin/next build'
    expect(await prepare('runner')).toBe(cli)
    expect(await prepare('link')).toBe(cli)
    expect(await prepare('execute-bit')).toBe(cli)
    for (const flag of ['--webpack', '--turbopack', '--turbo']) {
      const build = 'next build ' + flag
      expect(await prepare('link', { build })).toBe(cli + ' ' + flag)
    }
    expect(await prepare('link', { build: 'npx next build --webpack' })).toBe(
      cli + ' --webpack',
    )
    expect(
      await prepare('link', { build: 'npx next@15 build --webpack' }),
    ).toBeUndefined()
    expect(await prepare('link', { build: 'next build --webpack && verify' })).toBeUndefined()
    expect(await prepare('neither')).toBeUndefined()
    expect(
      await prepare('runner', { build: 'next build', prebuild: 'check' }),
    ).toBeUndefined()
    expect(await prepare('link', { build: 'next build && verify' })).toBeUndefined()
    expect(await prepare('link', undefined, { preview: true })).toBeUndefined()
    expect(
      await prepare('runner', undefined, { customConfig: true }),
    ).toBeUndefined()
  },
)

function failedBuild(root: string, publish: boolean) {
  const result = spawnSync(node!, ['--input-type=module', '-'], {
    cwd: root,
    input: nextPreparationScript(publish ? { forPublish: true } : {}),
    encoding: 'utf8',
    env: nextPreparationEnvironment(process.env),
  })
  expect(result.status).toBe(1)
  return result
}

test.skipIf(!node)('a failed Publish reports only a fixed category from the private Next build log', async () => {
  const detail = 'private-module-name'
  const root = await fixture({
    buildError: "Module not found: Can't resolve '" + detail + "'\nFREEBUFF_NEXT_BUILD_ISSUE:" + detail,
  })
  for (const publish of [true, false]) {
    const result = failedBuild(root, publish)
    expect(result.stdout + result.stderr).not.toContain(detail)
    expect(parseNextPreparationError(result.stdout)).toContain('building Next.js')
    expect(parseNextBuildIssue(result.stdout)).toBe(publish ? 'module_missing' : undefined)
  }
  expect(parseNextBuildIssue('FREEBUFF_NEXT_BUILD_ISSUE:module_missing/' + detail)).toBeUndefined()
  expect(parseNextBuildIssue('FREEBUFF_NEXT_BUILD_ISSUE:constructor')).toBeUndefined()
})

test.skipIf(!node)('Next diagnostics prefer the specific failure, then the last OpenNext phase', async () => {
  const app = 'OpenNext — Building Next.js app'
  const bundle = app + '\nOpenNext — Generating bundle'
  const server = bundle + '\nBundling cache assets...\nBuilding server function: default...'
  for (const [log, issue] of [
    [app, 'app_build'],
    [bundle, 'bundle'],
    [server + '\nprivate-detail cannot use the edge runtime.\nOpenNext requires edge runtime function to be defined in a separate function.', 'edge_runtime'],
    [app + "\nENOENT: no such file or directory, open 'C:\\private-detail\\.next\\server\\middleware-manifest.json'\n    at loadMiddlewareManifest", 'middleware_manifest'],
    [server + '\nBundling the OpenNext server...\nprivate-detail', 'bundle_worker'],
    [bundle + "\nENOENT: no such file or directory, open '/private-detail/.next/standalone/.next/server/pages-manifest.json'", 'standalone_manifest'],
    [server + '\nModule not found: private-detail', 'module_missing'],
    [app + "\nerror: unknown option '--private-detail'", 'cli_option'],
    ['private-detail', 'other'],
  ] as const) {
    const root = await fixture({ buildError: log })
    const result = failedBuild(root, true)
    expect(result.stdout + result.stderr).not.toContain('private-detail')
    expect(parseNextBuildIssue(result.stdout)).toBe(issue)
    expect(sitePublishFailureReason(parseNextPreparationError(result.stdout)!)).toBe('next_failed_build')
  }
})

test.skipIf(process.platform === 'win32' || !node)(
  'a Bun project installs and builds with a Bun that is in ~/.bun/bin but not on PATH',
  async () => {
    const root = await fixture()
    await writeFile(join(root, 'bun.lock'), '{}\n')
    const adapter = join(root, 'node_modules/@opennextjs/cloudflare/dist/cli/index.js')
    await writeFile(
      adapter,
      `import {execSync} from 'node:child_process'; execSync('bun run build');\n` +
        (await readFile(adapter, 'utf8')),
    )
    const staged = join(root, 'staged')
    await mkdir(staged)
    await rename(join(root, 'node_modules/@opennextjs'), join(staged, 'scope'))
    const home = join(root, 'home')
    await mkdir(join(home, '.bun/bin'), { recursive: true })
    await writeFile(
      join(home, '.bun/bin/bun'),
      `#!/bin/sh\ncase "$1" in\n  add) echo "$@" > bun-add.txt; /bin/mv '${join(staged, 'scope')}' node_modules/@opennextjs ;;\n  run) echo "$@" > bun-run.txt ;;\nesac\n`,
      { mode: 0o755 },
    )
    // PATH holds node alone.
    const nodeOnly = join(root, 'node-only')
    await mkdir(nodeOnly)
    await symlink(node!, join(nodeOnly, 'node'))
    const previous = {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      BUN_INSTALL: process.env.BUN_INSTALL,
    }
    try {
      process.env.PATH = nodeOnly
      process.env.HOME = home
      delete process.env.BUN_INSTALL
      expect((await prepareNextSite(root)).runtime).toBe('opennext')
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
    }
    expect(await readFile(join(root, 'bun-add.txt'), 'utf8')).toBe(
      `add --dev --exact @opennextjs/cloudflare@${NEXT_ADAPTER_VERSION} wrangler@${NEXT_WRANGLER_VERSION}\n`,
    )
    expect(await readFile(join(root, 'bun-run.txt'), 'utf8')).toBe('run build\n')
  },
)

// Desktop publishes from computers without Node.js on the Bun its orchestrator runs on (as static
// sites do since #13295); before, every Next.js publish there failed with "needs Node.js".
async function withoutNode<T>(root: string, run: () => Promise<T>) {
  const empty = join(root, 'empty-bin')
  await mkdir(empty)
  const previous = process.env.PATH
  try {
    process.env.PATH = empty
    return await run()
  } finally {
    if (previous === undefined) delete process.env.PATH
    else process.env.PATH = previous
  }
}

test.skipIf(process.platform === 'win32')(
  'without Node.js a Bun project prepares on the host Bun, never loading .env or seeding the preview cache',
  async () => {
    const root = await fixture()
    await writeFile(join(root, 'bun.lock'), '{}\n')
    await writeFile(join(root, '.env'), 'FREEBUFF_ENV_PROBE=leaked\n')
    const adapter = join(root, 'node_modules/@opennextjs/cloudflare/dist/cli/index.js')
    await writeFile(
      adapter,
      `import {appendFileSync} from 'node:fs'; appendFileSync('adapter-runs.txt', JSON.stringify({bun: !!process.versions.bun, env: process.env.FREEBUFF_ENV_PROBE ?? null, args: process.argv.slice(2, 3)}) + '\\n');\n` +
        (await readFile(adapter, 'utf8')),
    )
    const result = await withoutNode(root, () => prepareNextSite(root))
    expect(result.runtime).toBe('opennext')
    expect(
      (await readFile(join(root, 'adapter-runs.txt'), 'utf8')).trim().split('\n'),
    ).toEqual([JSON.stringify({ bun: true, env: null, args: ['build'] })])
    const local = await readFile(join(root, result.localWranglerConfigPath), 'utf8')
    expect(local).toContain('NOTES')
    expect(local).toContain('http://localhost:8787')
    const bundle = await bundleSite(root, result.manifestPath)
    expect(bundle.cache?.length).toBe(2)
  },
)

test.skipIf(process.platform === 'win32')(
  'without Node.js an npm project asks for Node.js before installing anything',
  async () => {
    const root = await fixture()
    await writeFile(join(root, 'package-lock.json'), '{}\n')
    await rm(join(root, 'node_modules/wrangler'), { recursive: true })
    await expect(withoutNode(root, () => prepareNextSite(root))).rejects.toThrow(
      'Next.js preparation needs Node.js 20.19 or newer in the workspace PATH to build a project that installs with npm.',
    )
  },
)

test('refuses to overwrite an existing deployment config or unrelated output directory', async () => {
  const root = await fixture()
  await writeFile(
    join(root, 'freebuff.open-next.config.ts'),
    'export default {custom: true}',
  )
  const preparation = prepareNextSite(root)
  await expect(preparation).rejects.toThrow('already exists and is not generated')
  expect(
    await preparation.catch((error: Error) => sitePublishFailureReason(error.message)),
  ).toBe('opennext_config_taken')
  expect(
    await readFile(join(root, 'freebuff.open-next.config.ts'), 'utf8'),
  ).toBe('export default {custom: true}')
  const second = await fixture()
  await mkdir(join(second, 'freebuff-sites-build'))
  await writeFile(join(second, 'freebuff-sites-build/notes.txt'), 'user notes')
  const result = await prepareNextSite(second)
  const config = JSON.parse((await readFile(join(second, result.localWranglerConfigPath), 'utf8')).split('\n').slice(1).join('\n'))
  const local = await import(pathToFileURL(join(second, config.main)).href)
  expect(local.DOQueueHandler).toBeDefined()
  expect(await readFile(join(second, config.assets.directory, '_next/static/app.js'), 'utf8')).toContain('public')
  expect((await bundleSite(second, result.manifestPath)).cache?.length).toBe(2)
  expect(await readFile(join(second, 'freebuff-sites-build/notes.txt'), 'utf8')).toBe('user notes')
  // An unmarked fallback also belongs to the person. Never take it over.
  await rm(join(second, 'freebuff-publish/freebuff-sites-build/.freebuff-generated'))
  await expect(prepareNextSite(second)).rejects.toThrow(
    'not created by Freebuff',
  )
  expect(
    await readFile(join(second, 'freebuff-sites-build/notes.txt'), 'utf8'),
  ).toBe('user notes')
})

test('Next realtime generates a local helper and retains the capability on rebuild without shipping helper code', async () => {
  const root = await fixture()
  // This fixture reads the generated local config on rebuild, like Wrangler.
  await writeFile(
    join(root, 'node_modules/wrangler/index.js'),
    `
    import {readFile} from 'node:fs/promises';
    export async function unstable_readConfig({config}) {
      if (!config.endsWith('.jsonc')) return {};
      return JSON.parse((await readFile(config,'utf8')).split('\\n').slice(1).join('\\n'));
    }
  `,
  )
  const first = await prepareNextSite(root, '.', undefined, { realtime: true })
  expect(first.realtimeWranglerConfigPath).toBe(
    'freebuff-realtime/wrangler.jsonc',
  )
  const local = JSON.parse(
    (await readFile(join(root, first.localWranglerConfigPath), 'utf8'))
      .split('\n')
      .slice(1)
      .join('\n'),
  )
  expect(local.durable_objects.bindings).toContainEqual({
    name: 'REALTIME',
    class_name: 'FreebuffRealtime',
    script_name: 'freebuff-sites-realtime-local',
  })
  expect((await bundleSite(root, first.manifestPath)).realtime).toBe(true)
  await writeFile(join(root, 'freebuff-realtime/browser.js'), '// customized\n')
  const next = await prepareNextSite(root)
  const bundle = await bundleSite(root, next.manifestPath)
  expect(bundle.realtime).toBe(true)
  expect(
    bundle.modules.every((module) => !module.name.includes('realtime')),
  ).toBe(true)
  expect(
    await readFile(join(root, 'freebuff-realtime/browser.js'), 'utf8'),
  ).toBe('// customized\n')
})

test('hosted entry preserves asset routing and reuses a private runtime env without exporting tenant durable objects', async () => {
  const root = await fixture()
  await prepareNextSite(root)
  await writeFile(
    join(root, '.open-next/worker.js'),
    'export default {fetch(request,env){return env.RESULT(env)}}; export class DOQueueHandler{}; export class DOShardedTagCache{};',
  )
  const hosted = await import(
    pathToFileURL(join(root, 'freebuff-sites-build/deploy-entry.js')).href
  )
  const local = await import(
    pathToFileURL(join(root, 'freebuff-sites-build/entry.js')).href
  )
  expect(Object.keys(hosted)).toEqual(['default'])
  expect(local.DOQueueHandler).toBeDefined()
  const observed: Record<string, unknown>[] = []
  const messages: unknown[] = []
  const queue = {
    idFromName: (name: string) => name,
    get: () => ({ revalidate: (message: unknown) => messages.push(message) }),
  }
  const environment = {
    NEXT_CACHE_DO_QUEUE: queue,
    ASSETS: {
      fetch: async (request: Request) =>
        new Response(null, {
          status: new URL(request.url).pathname === '/old' ? 302 : 404,
          headers:
            new URL(request.url).pathname === '/old' ? { Location: '/' } : {},
        }),
    },
    RESULT: (value: Record<string, unknown>) => {
      observed.push(value)
      return new Response('Next')
    },
  }
  const ctx = { exports: { default: { fetch() {} } } }
  expect(
    (
      await hosted.default.fetch(
        new Request('https://site.test/old'),
        environment,
        ctx,
      )
    ).status,
  ).toBe(302)
  expect(observed).toHaveLength(0)
  for (let index = 0; index < 2; index++) {
    expect(
      await (
        await hosted.default.fetch(
          new Request('https://site.test/app'),
          environment,
          ctx,
        )
      ).text(),
    ).toBe('Next')
  }
  expect(observed[0]).toBe(observed[1])
  expect(environment.NEXT_CACHE_DO_QUEUE).toBe(queue)
  expect('WORKER_SELF_REFERENCE' in environment).toBe(false)
  const runtime = observed[0] as typeof environment
  expect('WORKER_SELF_REFERENCE' in runtime).toBe(false)
  runtime.NEXT_CACHE_DO_QUEUE.get().revalidate({
    MessageDeduplicationId: 'test',
  })
  expect(messages).toEqual([
    {
      MessageDeduplicationId: 'test',
      freebuffNext: { buildId: 'build-123', previewModeId: 'a'.repeat(32) },
    },
  ])
  await local.default.fetch(
    new Request('https://site.test/app'),
    environment,
    ctx,
  )
  expect(observed.at(-1)?.WORKER_SELF_REFERENCE).toBe(ctx.exports.default)
})

test('rejects projects outside the workspace and leaves credentials out of build processes', async () => {
  const root = await fixture()
  await expect(prepareNextSite(root, '..')).rejects.toThrow(
    'inside this workspace',
  )
  expect(
    nextPreparationEnvironment({
      PATH: '/bin',
      HOME: '/home/app',
      FREEBUFF_API_KEY: 'secret',
      CLOUDFLARE_API_TOKEN: 'secret',
      DATABASE_URL: 'secret',
      NODE_OPTIONS: '--import=bad',
    }),
  ).toEqual({
    PATH: '/bin',
    HOME: '/home/app',
    CI: '1',
    NODE_ENV: 'production',
    NEXT_TELEMETRY_DISABLED: '1',
    WRANGLER_SEND_METRICS: 'false',
  })
})

test.skipIf(!node)('a fresh npm app with an unsupported Next pin gets the upgrade repair before installation', async () => {
  const root = await mkdtemp(join(tmpdir(), 'next-pin-'))
  roots.push(root)
  const reason = async (next: string, prefix = '') => {
    const pkg = prefix + JSON.stringify({ dependencies: { next } })
    await writeFile(join(root, 'package.json'), pkg)
    // Without npm on PATH, anything left to the resolver fails at installation.
    const result = spawnSync(node!, ['--input-type=module', '-'], {
      cwd: root,
      input: nextPreparationScript({ forPublish: true }),
      encoding: 'utf8',
      env: { ...nextPreparationEnvironment(process.env), PATH: root },
    })
    expect(result.status).toBe(1)
    expect(await readFile(join(root, 'package.json'), 'utf8')).toBe(pkg)
    return sitePublishFailureReason(parseNextPreparationError(result.stdout)!)
  }
  expect(await reason('16.3.8')).toBe('next_version_unsupported')
  expect(await reason('16.3.8', '\uFEFF')).toBe('next_version_unsupported')
  expect(await reason('^16.3.8')).toBe('next_failed_install_adapter')
  expect(await reason('16.4.1')).toBe('next_failed_install_adapter')
})

test('unsupported installed Next versions produce an upgrade error before installing or building', async () => {
  const root = await fixture()
  for (const version of ['14.2.0', '15.5.28', '15.6.0', '16.4.0', '17.0.0']) {
    await writeFile(
      join(root, 'node_modules/next/package.json'),
      JSON.stringify({ name: 'next', version, main: 'index.js' }),
    )
    const result = await prepareNextSite(root).catch((error: Error) =>
      sitePublishFailureReason(error.message),
    )
    expect(result).toBe('next_version_unsupported')
  }
  expect(
    (
      JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as {
        dependencies: { next: string }
      }
    ).dependencies.next,
  ).toBe('16.4.1')
})

test('cache files stay private even if a manifest attempts to use the private cache without the adapter runtime', async () => {
  const root = await fixture()
  const result = await prepareNextSite(root)
  const path = join(root, result.manifestPath)
  const manifest = JSON.parse(await readFile(path, 'utf8'))
  delete manifest.runtime
  await writeFile(path, JSON.stringify(manifest))
  await expect(bundleSite(root, result.manifestPath)).rejects.toThrow(
    'Invalid deploy manifest',
  )
})

test('a stopped preparation on Windows kills the whole tree first, then node itself', () => {
  const calls: string[] = []
  stopPreparation(4242, 'win32', {
    kill: () => calls.push('kill'),
    taskkill: (pid, done) => {
      calls.push(`taskkill ${pid}`)
      done()
    },
    killRoot: () => calls.push('killRoot'),
  })
  expect(calls).toEqual(['taskkill 4242', 'killRoot'])
})

test('elsewhere a stopped preparation ends its process group', () => {
  const calls: unknown[][] = []
  stopPreparation(4242, 'linux', {
    kill: (...args) => calls.push(args),
    taskkill: () => calls.push(['taskkill']),
    killRoot: () => calls.push(['killRoot']),
  })
  expect(calls).toEqual([[-4242, 'SIGTERM']])
  // A preparation that already exited is not an error.
  expect(() =>
    stopPreparation(4242, 'darwin', {
      kill: () => {
        throw Object.assign(new Error('gone'), { code: 'ESRCH' })
      },
      taskkill: () => {},
      killRoot: () => {},
    }),
  ).not.toThrow()
})

test.skipIf(process.platform === 'win32')(
  'cancelling a preparation answers at once and ends the build it started',
  async () => {
    const root = await fixture()
    await writeFile(
      join(root, 'node_modules/@opennextjs/cloudflare/dist/cli/index.js'),
      `
      import {spawn} from 'node:child_process';
      import {writeFile} from 'node:fs/promises';
      const build=spawn(process.execPath,['-e','setTimeout(()=>{},60000)'],{stdio:'ignore'});
      await writeFile('build.pid',String(build.pid));
      await new Promise(()=>{});
    `,
    )
    const controller = new AbortController()
    const preparing = prepareNextSite(root, '.', controller.signal)
    const caught = preparing.catch((error: Error) => error)
    let pid = 0
    try {
      for (let i = 0; i < 200 && !pid; i++) {
        pid = Number(await readFile(join(root, 'build.pid'), 'utf8').catch(() => '0'))
        if (!pid) await new Promise((resolve) => setTimeout(resolve, 50))
      }
      expect(pid).toBeGreaterThan(0)
      const started = Date.now()
      controller.abort()
      const error = await caught
      expect(Date.now() - started).toBeLessThan(2_000)
      expect((error as Error).message).toContain('cancelled or exceeded its 15-minute limit')
      const alive = () => {
        try {
          process.kill(pid, 0)
          return true
        } catch {
          return false
        }
      }
      for (let i = 0; i < 60 && alive(); i++)
        await new Promise((resolve) => setTimeout(resolve, 50))
      expect(alive()).toBe(false)
    } finally {
      if (pid) {
        try {
          process.kill(pid, 'SIGKILL')
        } catch {
          /* Already ended. */
        }
      }
    }
  },
)

test('a broken local preview cache does not block Publish or drop its private cache records', async () => {
  const root = await fixture({ previewSeedExit: 42 })
  await expect(prepareNextSite(root)).rejects.toThrow(
    'seeding the local preview cache',
  )
  const client = new SitesClient({
    host: 'https://example.invalid',
    originApp: 'desktop',
    getToken: () => undefined,
  })
  const result = await client.runToolWithContext(
    'sites_prepare_next',
    {},
    root,
    'publish',
  )
  if (
    !result ||
    typeof result !== 'object' ||
    !('manifestPath' in result) ||
    typeof result.manifestPath !== 'string'
  )
    throw new Error('Missing Next.js manifest')
  const bundle = await bundleSite(root, result.manifestPath)
  expect(bundle.cache).toHaveLength(2)
  expect(bundle.assets?.map((asset) => asset.path)).toEqual([
    '/_headers',
    '/_next/static/app.js',
  ])
})

test('a Next.js build without an .open-next/cache directory succeeds with an empty cache manifest', async () => {
  const root = await fixture()
  await writeFile(
    join(root, 'node_modules/@opennextjs/cloudflare/dist/cli/index.js'),
    `
    import {mkdir,writeFile} from 'node:fs/promises';
    if(process.argv.includes('populateCache')) process.exit(42);
    for(const path of ['.next','.open-next/assets/_next/static']) await mkdir(path,{recursive:true});
    await writeFile('.next/BUILD_ID','build-dynamic');
    await writeFile('.next/prerender-manifest.json',JSON.stringify({preview:{previewModeId:'b'.repeat(32)}}));
    await writeFile('.open-next/worker.js','export default {fetch:()=>new Response("Next")}; export class DOQueueHandler{}; export class DOShardedTagCache{};');
    await writeFile('.open-next/assets/_next/static/app.js','console.log("public")');
  `,
  )
  const result = await prepareNextSite(root)
  expect(result.runtime).toBe('opennext')
  const manifest = JSON.parse(
    await readFile(join(root, result.manifestPath), 'utf8'),
  )
  expect(manifest.cache).toEqual([])
  const bundle = await bundleSite(root, result.manifestPath)
  expect(bundle.cache).toEqual([])
})

test('Next.js asset staging ignores OS/repo junk files (.DS_Store, .gitkeep, Thumbs.db) while still refusing .env', async () => {
  const root = await fixture()
  await writeFile(
    join(root, 'node_modules/@opennextjs/cloudflare/dist/cli/index.js'),
    `
    import {mkdir,writeFile} from 'node:fs/promises';
    for(const path of ['.next','.open-next/assets/_next/static','.open-next/assets/images']) await mkdir(path,{recursive:true});
    await writeFile('.next/BUILD_ID','build-junk');
    await writeFile('.next/prerender-manifest.json',JSON.stringify({preview:{previewModeId:'c'.repeat(32)}}));
    await writeFile('.open-next/worker.js','export default {fetch:()=>new Response("Next")}; export class DOQueueHandler{}; export class DOShardedTagCache{};');
    await writeFile('.open-next/assets/_next/static/app.js','console.log("ok")');
    await writeFile('.open-next/assets/.DS_Store','finder');
    await writeFile('.open-next/assets/images/.gitkeep','');
    await writeFile('.open-next/assets/images/Thumbs.db','win');
    await writeFile('.open-next/assets/images/logo.png','png');
  `,
  )
  const result = await prepareNextSite(root)
  const bundle = await bundleSite(root, result.manifestPath)
  const paths = (bundle.assets ?? []).map((a) => a.path)
  expect(paths).toContain('/images/logo.png')
  expect(paths).not.toContain('/.DS_Store')
  expect(paths).not.toContain('/images/.gitkeep')
  expect(paths).not.toContain('/images/Thumbs.db')

  // Private dotfiles like .env in public/ must still be refused.
  await writeFile(
    join(root, 'node_modules/@opennextjs/cloudflare/dist/cli/index.js'),
    `
    import {mkdir,writeFile} from 'node:fs/promises';
    for(const path of ['.next','.open-next/assets/_next/static']) await mkdir(path,{recursive:true});
    await writeFile('.next/BUILD_ID','build-secret');
    await writeFile('.next/prerender-manifest.json',JSON.stringify({preview:{previewModeId:'c'.repeat(32)}}));
    await writeFile('.open-next/worker.js','export default {fetch:()=>new Response("Next")}; export class DOQueueHandler{}; export class DOShardedTagCache{};');
    await writeFile('.open-next/assets/.env','SECRET=1');
  `,
  )
  await expect(prepareNextSite(root)).rejects.toThrow('private or hidden file')
})
