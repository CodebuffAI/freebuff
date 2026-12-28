import {
  SITE_ASSET_CONFIG_PATHS,
  SITE_MAX_INLINE_BYTES,
  SITE_MAX_INLINE_CONTENT_BYTES,
} from './assets'
import { SITE_BUILD_DIRECTORY, SITE_PUBLISH_ASSET_CHECK } from './build-directory'
import { SITE_BUILD_LAUNCHER, SITE_PACKAGE_LAUNCHER } from './build-launcher'
import { SitesClientError } from './errors'
import {
  REALTIME_LOCAL_BINDING,
  realtimePreparationFiles,
} from './realtime-prepare'
import { NEXT_ADAPTER_VERSION, NEXT_WRANGLER_VERSION } from './versions'

/** Keep this adapter/Wrangler pair together: the generated cache format is versioned. */
export { NEXT_ADAPTER_VERSION, NEXT_WRANGLER_VERSION } from './versions'
/** How long one preparation may run: install, Next.js build, OpenNext, Wrangler's dry run. */
export const NEXT_PREPARE_MS = 15 * 60 * 1000
export const NEXT_RESULT_PREFIX = 'FREEBUFF_NEXT_RESULT:'
export const NEXT_ERROR_PREFIX = 'FREEBUFF_NEXT_ERROR:'

// The VM can print arbitrary output. Only these fixed categories can reach
// the Cloud Publish log, even if the project produces its own marker.
const BUILD_ISSUE_PREFIX = 'FREEBUFF_NEXT_BUILD_ISSUE:'
const BUILD_ISSUES = {
  memory: ['heap out of memory', 'reached heap limit'],
  font_fetch: ['from google fonts', 'failed to download font', 'error while requesting resource from https://fonts.'],
  module_missing: ['module not found:', 'cannot find module', 'cannot find package'],
  typescript: ['type error:', 'error ts', 'failed to type check'],
  prerender: ['error occurred prerendering', 'failed to collect page data', 'error occurred generating static'],
  webpack_conflict: ['this build is using turbopack, with a `webpack` config'],
  compile: ['failed to compile', 'turbopack build failed'],
  cli_option: ['error: unknown option '],
  standalone_manifest: ['/.next/standalone/.next/server/pages-manifest.json'],
  middleware_manifest: ['/.next/server/middleware-manifest.json'],
  edge_runtime: ['opennext requires edge runtime function to be defined in a separate function.'],
  // When there is no specific cause, report the furthest phase visible
  // in the bounded tail. The adapter prints these in reverse list order.
  bundle_worker: ['bundling the opennext server...'],
  bundle_server: ['building server function: default...'],
  bundle_cache: ['bundling cache assets...'],
  bundle_assets: ['bundling static assets...'],
  bundle_middleware: ['bundling middleware function...'],
  bundle: ['opennext — generating bundle'],
  app_build: ['opennext — building next.js app'],
  other: [],
}

export function parseNextBuildIssue(output: string): string | undefined {
  const marker = output.split('\n').findLast((line) => line.startsWith(BUILD_ISSUE_PREFIX))
  return Object.keys(BUILD_ISSUES).find((key) => marker === BUILD_ISSUE_PREFIX + key)
}

export type NextPreparationResult = {
  manifestPath: string
  localWranglerConfigPath: string
  logPath: string
  runtime: 'opennext'
  nextVersion: string
  adapterVersion: string
  realtimeWranglerConfigPath?: string
}

/** Only fixed package-manager commands enter cmd.exe; project paths never do. */
export function nextInstallInvocation(manager: string, platform: string) {
  if (!['npm', 'pnpm', 'yarn', 'bun'].includes(manager))
    throw new Error('Unsupported package manager')
  const packages = [
    `@opennextjs/cloudflare@${NEXT_ADAPTER_VERSION}`,
    `wrangler@${NEXT_WRANGLER_VERSION}`,
  ]
  // With omit=dev, --save-dev alone records the pins but leaves the
  // adapter missing when the very next step starts the build.
  const args =
    manager === 'npm'
      ? ['install', '--include', 'dev', '--save-dev', '--save-exact', ...packages]
      : ['yarn', 'bun'].includes(manager)
        ? ['add', '--dev', '--exact', ...packages]
        : ['add', '--save-dev', '--save-exact', ...packages]
  if (platform !== 'win32' || manager === 'bun')
    return { command: manager, args, windowsVerbatimArguments: false }
  // Node cannot launch npm/pnpm/yarn's .cmd shims directly. These allowlisted
  // words contain no whitespace or shell metacharacters, so no customer data
  // participates in the command line parsed by cmd.exe.
  return {
    command: 'cmd.exe',
    args: ['/d', '/s', '/c', `${manager}.cmd ${args.join(' ')}`],
    windowsVerbatimArguments: true,
  }
}

export function parseNextPreparationOutput(
  stdout: string,
): NextPreparationResult {
  const line = stdout
    .split('\n')
    .findLast((line) => line.startsWith(NEXT_RESULT_PREFIX))
  if (!line)
    throw new Error('Next.js preparation did not return a build manifest.')
  const value = JSON.parse(
    line.slice(NEXT_RESULT_PREFIX.length),
  ) as NextPreparationResult
  if (
    value.runtime !== 'opennext' ||
    (value.realtimeWranglerConfigPath !== undefined &&
      typeof value.realtimeWranglerConfigPath !== 'string') ||
    ![
      'manifestPath',
      'localWranglerConfigPath',
      'logPath',
      'nextVersion',
      'adapterVersion',
    ].every(
      (key) => typeof value[key as keyof NextPreparationResult] === 'string',
    )
  )
    throw new Error('Invalid Next.js preparation result.')
  return value
}

/** Only the bounded, program-generated message belongs in a tool response. */
export function parseNextPreparationError(output: string): string | undefined {
  return output
    .split('\n')
    .findLast((line) => line.startsWith(NEXT_ERROR_PREFIX))
    ?.slice(NEXT_ERROR_PREFIX.length, NEXT_ERROR_PREFIX.length + 4096)
    .trim()
}

/**
 * Exactly the same credential-free preparation program runs in a local workspace
 * and in a Cloud VM. Child build output goes to a private local log, never into
 * the tool response. No Cloudflare API or account credentials are used here.
 */
export function nextPreparationScript(
  options: { projectDirectory?: string; realtime?: true; forPublish?: true } = {},
): string {
  const installCommands = Object.fromEntries(
    ['win32', 'posix'].map((platform) => [
      platform,
      Object.fromEntries(
        ['npm', 'pnpm', 'yarn', 'bun'].map((manager) => [
          manager,
          nextInstallInvocation(manager, platform),
        ]),
      ),
    ]),
  )
  return (
    `const input = ${JSON.stringify({ projectDirectory: options.projectDirectory ?? '.', realtime: options.realtime, forPublish: options.forPublish, realtimeFiles: realtimePreparationFiles(), realtimeBinding: REALTIME_LOCAL_BINDING, adapterVersion: NEXT_ADAPTER_VERSION, wranglerVersion: NEXT_WRANGLER_VERSION, installCommands })};\n` +
    NEXT_PREPARATION_PROGRAM
  )
}

// Both local preparation programs use Node first and the running Desktop Bun
// when Node is absent. Keep the child environment restricted in either case.
export async function runLocalPreparation(
  attempt: (command: string, args: string[], env: NodeJS.ProcessEnv) => Promise<string | null>,
): Promise<string | null> {
  const env = nextPreparationEnvironment(process.env)
  const bun = process.versions.bun ? process.execPath : undefined
  const run = async () => {
    const result = await attempt('node', ['--input-type=module', '-'], env)
    // Like Node, the preparation program must never auto-load the project's .env.
    return result === null && bun ? attempt(bun, ['--no-env-file', 'run', '-'], env) : result
  }
  if (!bun) return run()
  env.FREEBUFF_BUN = bun
  const { basename, join } = await import('node:path')
  const suffix = process.platform === 'win32' ? '.exe' : ''
  const name = basename(bun).toLowerCase()
  if (name === 'bun' + suffix || !/^bun(?:-baseline)?(?:\.exe)?$/.test(name)) return run()

  // Desktop can select bun-baseline.exe because its sibling bun.exe crashes
  // on older CPUs. bunx also names its binary bun.exe on Unix. Give nested
  // "bun run build" a private copy with the platform's expected name.
  const { copyFile, mkdtemp, rm } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  let dir: string | undefined
  try {
    dir = await mkdtemp(join(tmpdir(), 'freebuff-site-bun-'))
    const alias = join(dir, 'bun' + suffix)
    await copyFile(bun, alias)
    env.FREEBUFF_BUN = alias
  } catch {
    // Static sites and projects with an installed package manager can still build.
  }
  try {
    return await run()
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}

export async function prepareNextSite(
  cwd: string,
  projectDirectory = '.',
  signal?: AbortSignal,
  options: { realtime?: true; forPublish?: true } = {},
): Promise<NextPreparationResult> {
  // This program comes from stdin, not a file to bundle. Keep the native
  // import at runtime so Turbopack does not trace Node's flags as file paths.
  const { spawn, execFile } = await import(
    /* webpackIgnore: true */ /* turbopackIgnore: true */ 'node:child_process'
  )
  const buildSignal = AbortSignal.any([
    AbortSignal.timeout(NEXT_PREPARE_MS),
    ...(signal ? [signal] : []),
  ])
  const cancelled = () =>
    new SitesClientError(
      400,
      'next_prepare_failed',
      'Next.js preparation was cancelled or exceeded its 15-minute limit.',
    )
  const noRuntime = () =>
    new SitesClientError(
      400,
      'next_prepare_failed',
      'Next.js preparation needs Node.js 20.19 or newer in the workspace PATH.',
    )
  // Resolves null when `command` is not installed.
  const attempt = (command: string, args: string[], env: NodeJS.ProcessEnv) =>
    new Promise<string | null>((resolve, reject) => {
      if (buildSignal.aborted) return reject(cancelled())
      // No `signal` option: on abort Node would end only `node` itself, before
      // stopPreparation could find the install and build it started (below).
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
      let errorOutput = ''
      child.stdout.on('data', (data: Buffer) => {
        output = (output + data.toString()).slice(-64 * 1024)
      })
      child.stderr.on('data', (data: Buffer) => {
        errorOutput = (errorOutput + data.toString()).slice(-4096)
      })
      child.once('error', (error: NodeJS.ErrnoException) => {
        buildSignal.removeEventListener('abort', stop)
        if (buildSignal.aborted) reject(cancelled())
        else if (error.code === 'ENOENT') resolve(null)
        else reject(noRuntime())
      })
      child.once('close', (code) => {
        buildSignal.removeEventListener('abort', stop)
        if (buildSignal.aborted) return reject(cancelled())
        code === 0
          ? resolve(output)
          : reject(
              new SitesClientError(
                400,
                'next_prepare_failed',
                parseNextPreparationError(errorOutput) ??
                  'Next.js preparation failed. Inspect freebuff-sites-build/build.log in the project.',
              ),
            )
      })
      // The generated program exceeds Windows' command-line limit. Stream it to
      // the runtime instead; a child that exits/aborts before reading reports via close.
      child.stdin.on('error', (error: NodeJS.ErrnoException) => {
        // A runtime that never started is reported by 'error' above.
        if (error.code === 'EPIPE' || !child.pid) return
        child.kill()
        reject(
          new SitesClientError(
            400,
            'next_prepare_failed',
            'Could not send the Next.js preparation program to Node.js.',
          ),
        )
      })
      child.stdin.end(nextPreparationScript({ projectDirectory, ...options }))
    })
  const stdout = await runLocalPreparation(attempt)
  if (stdout === null) throw noRuntime()
  return parseNextPreparationOutput(stdout)
}

/**
 * Ends a preparation and everything it started. On Windows `child.kill()` ends
 * only `node`; the package install and `next build` under it kept running,
 * holding the project's files when the build was tried again, so the tree is
 * killed while its root still exists (`taskkill /T`), and `node` itself only
 * after. Elsewhere the preparation leads its own process group.
 */
export function stopPreparation(
  pid: number,
  platform: NodeJS.Platform,
  deps: {
    kill: (pid: number, signal: NodeJS.Signals) => void
    taskkill: (pid: number, done: () => void) => void
    killRoot: () => void
  },
) {
  if (platform === 'win32') {
    deps.taskkill(pid, deps.killRoot)
    return
  }
  try {
    deps.kill(-pid, 'SIGTERM')
  } catch {
    /* Already exited. */
  }
}

/** Build children must not inherit the signed-in platform's credentials. */
export function nextPreparationEnvironment(
  environment: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const allowed = [
    'PATH',
    'HOME',
    'USERPROFILE',
    'USER',
    'LOGNAME',
    'SHELL',
    'TMPDIR',
    'TMP',
    'TEMP',
    'SystemRoot',
    'ComSpec',
    'PATHEXT',
    'PNPM_HOME',
    'BUN_INSTALL',
  ]
  return {
    ...Object.fromEntries(
      allowed
        .filter((key) => environment[key] !== undefined)
        .map((key) => [key, environment[key]]),
    ),
    CI: '1',
    NODE_ENV: 'production',
    NEXT_TELEMETRY_DISABLED: '1',
    WRANGLER_SEND_METRICS: 'false',
  }
}

// Plain JavaScript deliberately: Cloud executes this program without the host's
// TypeScript loader, dependencies, filesystem or credentials.
const NEXT_PREPARATION_PROGRAM = String.raw`
import { readFile, writeFile, mkdir, readdir, realpath, lstat, copyFile, open, rm } from 'node:fs/promises';
import { accessSync, constants, existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve, relative, join, dirname, basename, extname, isAbsolute, sep, delimiter } from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';

let stage = 'checking the project';
let logPath = 'freebuff-sites-build/build.log';
let log;
let buildIssue;
const buildTail = async (start) => {
  const end = (await log.stat()).size;
  if (end <= start) return '';
  const tail = Buffer.alloc(Math.min(end - start, 16 * 1024));
  await log.read(tail, 0, tail.length, end - tail.length);
  return tail.toString('utf8');
};
const safeError = (message) => Object.assign(new Error(message), { safe: true });
const within = (root, path) => { const rel = relative(root, path); return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel); };
const exists = async (path) => { try { await lstat(path); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } };
const parseJson = (text) => JSON.parse(text.replace(/^\uFEFF/, ''));
const json = async (path) => parseJson(await readFile(path, 'utf8'));
const slash = (path) => path.split(sep).join('/');
const marker = '// Generated by Freebuff Sites. Changes are regenerated when publishing.\n';
try {
  const root = await realpath(process.cwd());
  const project = await realpath(resolve(root, input.projectDirectory));
  if (!within(root, project)) throw safeError('Choose a Next.js project directory inside this workspace.');
  const version = process.versions.node.split('.').map(Number);
  if (version[0] < 20 || (version[0] === 20 && version[1] < 19)) throw safeError('OpenNext needs Node.js 20.19 or newer.');
  const pkgPath = join(project, 'package.json');
  const pkg = await json(pkgPath);
  if (!pkg.dependencies?.next && !pkg.devDependencies?.next) throw safeError('The selected directory is not a Next.js project.');
  const buildConflict = () => safeError('freebuff-sites-build already contains files not created by Freebuff. Rename that directory before preparing this project.');
${SITE_BUILD_DIRECTORY}
  logPath = slash(relative(root, join(out, 'build.log')));
  log = await open(join(out, 'build.log'), 'w+', 0o600);
  const childEnv = Object.fromEntries(['PATH','HOME','USERPROFILE','USER','LOGNAME','SHELL','TMPDIR','TMP','TEMP','SystemRoot','ComSpec','PATHEXT','PNPM_HOME','BUN_INSTALL'].filter((key) => process.env[key] !== undefined).map((key) => [key, process.env[key]]));
  Object.assign(childEnv, { CI: '1', NEXT_TELEMETRY_DISABLED: '1', WRANGLER_SEND_METRICS: 'false' });
  const run = (command, args, windowsVerbatimArguments=false) => new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: project, env: childEnv, windowsVerbatimArguments, stdio: ['ignore', log.fd, log.fd] });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (code === 0) return resolve();
      const reason = signal ? ' was stopped by ' + signal : ' exited with code ' + code;
      reject(Object.assign(new Error([command, ...args].join(' ') + reason), { exitCode: code }));
    });
  });
  // The runtime this program runs on, for the programs it starts itself.
  const runSelf = (args) => run(process.execPath, process.versions.bun ? ['--no-env-file', ...args] : args);
  const projectRequire = createRequire(pkgPath);
  // Read node_modules directly, the way Node walks it. Asking Node to resolve a
  // package before it is installed makes Node 20, 24 and 26 remember that it has
  // no package.json for the rest of this process, so the same lookup after the
  // install still fails and a first build stops here. Nothing above the install
  // may call projectRequire.resolve or import a package by name.
  const packageDirectory = (name) => {
    for (let directory = project; ; directory = dirname(directory)) {
      const candidate = join(directory, 'node_modules', name);
      if (existsSync(join(candidate, 'package.json'))) return candidate;
      if (dirname(directory) === directory) throw new Error('Package not found: ' + name);
    }
  };
  const packageRoot = (name) => realpathSync(packageDirectory(name));
  const installed = (name) => { try { return parseJson(readFileSync(join(packageRoot(name),'package.json'),'utf8')).version; } catch { return null; } };
  const assertSupportedNext = (version) => {
    // The Cloudflare adapter's peer range still admits 15.5.28, but its
    // pinned OpenNext builder rejects all of 15.x before running next build.
    const [major, minor, patch] = (version || '').split('.').map(Number);
    if (!(major === 16 && (minor > 4 || (minor === 4 && patch >= 1)))) {
      throw safeError('This OpenNext adapter supports Next.js 16.x starting at 16.4.1. Update Next.js, test the app, then prepare it again. Freebuff did not change your Next.js version.');
    }
  };
  const installedNext = installed('next');
  if (installedNext) assertSupportedNext(installedNext);
  let manager = typeof pkg.packageManager === 'string' ? pkg.packageManager.split('@')[0] : null;
  if (!manager) {
    for (let directory=project;within(root,directory);directory=dirname(directory)) {
      const ancestorPackage=await exists(join(directory,'package.json'))?await json(join(directory,'package.json')):{};
      if(typeof ancestorPackage.packageManager==='string')manager=ancestorPackage.packageManager.split('@')[0];
      for (const [lock, name] of [['bun.lock','bun'], ['bun.lockb','bun'], ['pnpm-lock.yaml','pnpm'], ['yarn.lock','yarn'], ['package-lock.json','npm']]) {
        if (!manager&&await exists(join(directory, lock))) { manager = name; break; }
      }
      if(manager||directory===root)break;
    }
  }
  // This program runs on Bun only when the computer has no Node.js (prepareNextSite). npm, pnpm and Yarn
  // need Node, and OpenNext builds with the project's manager, so only a Bun project can be prepared.
  manager ||= process.versions.bun ? 'bun' : 'npm';
  if (!['bun','npm','pnpm','yarn'].includes(manager)) throw safeError('Use npm, Bun, pnpm or Yarn to install this Next.js project.');
  if (process.versions.bun && manager !== 'bun') throw safeError('Next.js preparation needs Node.js 20.19 or newer in the workspace PATH to build a project that installs with ' + manager + '. Install Node.js, then publish again.');
  // On a fresh checkout npm can reject the adapter's Next peer before the
  // post-install check. Only an exact, unambiguous pin tells us the version
  // in advance. Leave ranges, aliases and workspace resolution to npm.
  if (!installedNext && manager === 'npm' && project === root &&
      !pkg.workspaces && !pkg.overrides && !pkg.optionalDependencies?.next &&
      !(pkg.dependencies?.next && pkg.devDependencies?.next)) {
    const pin = pkg.dependencies?.next ?? pkg.devDependencies?.next;
    if (typeof pin === 'string' && /^\d+\.\d+\.\d+$/.test(pin)) assertSupportedNext(pin);
  }
  stage = 'installing the OpenNext adapter';
  // A Bun installed after Desktop started, or whose installer only set BUN_INSTALL, is missing from
  // the PATH this process inherited, and spawn('bun') was ENOENT with Bun installed. Look where Bun
  // installs itself, then at the Bun the host runs on, and put its folder on PATH: OpenNext's build
  // runs "bun run build" by name.
  let bun = 'bun';
  if (manager === 'bun') {
    const name = process.platform === 'win32' ? 'bun.exe' : 'bun';
    const isFile = (path) => { try { return statSync(path).isFile(); } catch { return false; } };
    if (!(childEnv.PATH || '').split(delimiter).some((dir) => dir && isFile(join(dir, name)))) {
      const homes = [process.env.USERPROFILE, process.env.HOME].filter(Boolean).map((home) => join(home, '.bun', 'bin', name));
      const found = [process.env.BUN_INSTALL && join(process.env.BUN_INSTALL, 'bin', name), ...homes, process.env.FREEBUFF_BUN].find((path) => path && isAbsolute(path) && basename(path).toLowerCase() === name && isFile(path));
      if (!found) throw safeError('This project installs with Bun, but Bun was not found on PATH or in ~/.bun/bin. Install Bun, then prepare the project again.');
      bun = found;
      childEnv.PATH = childEnv.PATH ? childEnv.PATH + delimiter + dirname(found) : dirname(found);
    }
  }
  if (installed('@opennextjs/cloudflare') !== input.adapterVersion || installed('wrangler') !== input.wranglerVersion || !installedNext) {
${SITE_PACKAGE_LAUNCHER}
    const invocation = input.installCommands[commandPlatform][manager];
    await run(packageCommand(invocation), invocation.args, invocation.windowsVerbatimArguments);
  }
  const currentPackage = await json(pkgPath);
  if (!currentPackage.scripts?.build) {
    currentPackage.scripts = {...currentPackage.scripts, build:'next build'};
    await writeFile(pkgPath,JSON.stringify(currentPackage,null,2)+'\n');
  }
  const nextVersion = installed('next');
  assertSupportedNext(nextVersion);
  const generated = async (name, content) => {
    const path = join(project, name);
    if (await exists(path)) {
      if ((await lstat(path)).isSymbolicLink() || !(await readFile(path, 'utf8')).startsWith(marker)) throw safeError(name + ' already exists and is not generated by Freebuff. Rename it before preparing the project.');
    }
    await writeFile(path, marker + content);
  };
  let userConfig;
  for (const name of ['open-next.config.ts','open-next.config.js','open-next.config.mjs']) if (await exists(join(project, name))) { userConfig = name; break; }
  // An explicit .ts import needs a tsconfig opt-in (TS5097), while NodeNext
  // ESM rejects extensionless imports. TypeScript and esbuild resolve .js
  // to .ts when no JS sibling exists. Preserve the original file selection
  // in ambiguous projects and keep the JS-only suppression off TS configs.
  let userImport = userConfig;
  if (userConfig === 'open-next.config.ts' &&
      !(await exists(join(project, 'open-next.config'))) &&
      !(await exists(join(project, 'open-next.config.tsx')))) {
    userImport = await exists(join(project, 'open-next.config.js'))
      ? 'open-next.config' : 'open-next.config.js';
  }
  // OpenNext defaults to the package's build script. Use the installed
  // Next CLI for a recursive adapter build or an obsolete Next 16 flag.
  // Keep hooks and compound scripts intact. No project text enters the shell.
  const scripts = currentPackage.scripts;
  const buildWithoutHooks = typeof scripts.build === 'string' &&
    !scripts.prebuild && !scripts.postbuild ? scripts.build.trim() : null;
  // Recognize only a bare local CLI, optionally launched by a package runner.
  // Flags, version pins and compound scripts can change what would run.
  const runsOnly = command => [
    '', 'npx ', 'npm exec ', 'npm exec -- ', 'pnpm exec ', 'bunx ', 'yarn exec ',
  ].some(prefix => buildWithoutHooks === prefix + command);
${SITE_BUILD_LAUNCHER}
  // A restored node_modules can have Next and the pinned adapter but no
  // .bin links or package runner on PATH. Only substitute the installed
  // CLI for an exact, hook-free build. A bare runner like npx can also
  // depend on that missing link. Never rerun a failed project script.
  const bundlerFlag = [' --webpack', ' --turbopack', ' --turbo']
    .find(flag => runsOnly('next build' + flag)) || '';
  const missingLauncher = () => {
    if (!input.forPublish || userConfig || !runsOnly('next build' + bundlerFlag) ||
        process.versions.bun || manager === 'bun') return false;
    const next = packageDirectory('next');
    if (!existsSync(join(next, 'dist/bin/next'))) return false;
    return missingBuildLauncher('next');
  };
  // Next 16 no longer runs lint during builds and rejects --no-lint before
  // compilation. Match the same bare command through a local package runner.
  const useNextCli = runsOnly('opennextjs-cloudflare build') ||
    (nextVersion.startsWith('16.') && runsOnly('next build --no-lint')) ||
    missingLauncher();
  const nextBuildCommand = () => {
    // Use the logical install path, including hoisted dependencies. Resolved
    // symlink targets may contain spaces or shell metacharacters.
    const next = slash(relative(project, packageDirectory('next')));
    if (!/^(?:\.\.\/)*node_modules\/next$/.test(next)) throw new Error('Unexpected Next.js package path');
    return (process.versions.bun ? 'bun --no-env-file ' : 'node ') + next + '/dist/bin/next build';
  };
  const defaults = useNextCli ? {buildCommand:nextBuildCommand() + bundlerFlag} : {};
  // A project's tsc can run before Next updates moduleResolution. The legacy
  // node resolver cannot follow the pinned adapter's wildcard exports. Name
  // the same files via the logical install so it also finds their .d.ts
  // siblings, even in a hoisted workspace or a linked pnpm installation.
  const overrides = relative(project, join(packageDirectory('@opennextjs/cloudflare'), 'dist/api/overrides'));
  const override = (name) => JSON.stringify('./' + slash(overrides) + '/' + name + '.js');
  // Next checks this file with the project's tsconfig. The user config is
  // a Record, so noPropertyAccessFromIndexSignature requires bracket access.
  const config = [
    'import { defineCloudflareConfig } from "@opennextjs/cloudflare";',
    'import r2 from ' + override('incremental-cache/r2-incremental-cache') + ';',
    'import queue from ' + override('queue/do-queue') + ';',
    'import tags from ' + override('tag-cache/do-sharded-tag-cache') + ';',
    // OpenNext bundles the static import before Next type-checks the app.
    // A JS config need not ship declarations (TS7016). Limit the directive
    // to that import alone, leaving TS configs and the wrapper checked.
    ...(userConfig && /\.m?js$/.test(userConfig)
      ? ['// @ts-ignore -- Project JavaScript config may have no declaration file.']
      : []),
    ...(userConfig ? [
      'import rawUserConfig from ' + JSON.stringify('./' + userImport) + ';',
      'const user = rawUserConfig as Record<string, any>;',
    ] : ['const user: Record<string, any> = {};']),
    'const managed = defineCloudflareConfig({incrementalCache:r2,queue,tagCache:tags({baseShardSize:4})});',
    'export default {...' + JSON.stringify(defaults) + ',...user,...managed,default:{...user["default"],...managed.default},cloudflare:{...user["cloudflare"],...managed.cloudflare}};',
  ].join('\n');
  await generated('freebuff.open-next.config.ts', config + '\n');
  const flags = ['nodejs_compat','global_fetch_strictly_public','enable_ctx_exports'];
  const hostedFlags = ['nodejs_compat','global_fetch_strictly_public','disable_ctx_exports'];
  // Reuse the project's binding names and local public variables without ever
  // inheriting remote provider IDs, remote=true, accounts, services or secrets.
  // Prefer the prior generated preview config so local auth setup survives a build.
  let previous = {};
  for (const name of ['freebuff.wrangler.jsonc','wrangler.jsonc','wrangler.json','wrangler.toml']) {
    if (await exists(join(project,name))) {
      if (process.versions.bun) {
        // Bun's resolver keeps node_modules as this run first saw it, so Wrangler installed above cannot be
        // imported here: a fresh Bun reads the configuration.
        const configPath = join(out, 'wrangler-config.json');
        await runSelf(['-e', 'const { createRequire } = await import("node:module"); const { writeFileSync } = await import("node:fs"); const { pathToFileURL } = await import("node:url");'
          + ' const { unstable_readConfig } = await import(pathToFileURL(createRequire(' + JSON.stringify(pkgPath) + ').resolve("wrangler")).href);'
          + ' writeFileSync(' + JSON.stringify(configPath) + ', JSON.stringify(await unstable_readConfig(' + JSON.stringify({config:join(project,name)}) + ')));']);
        previous = JSON.parse(await readFile(configPath, 'utf8'));
        await rm(configPath, { force: true });
      } else {
        const {unstable_readConfig}=await import(pathToFileURL(projectRequire.resolve('wrangler')).href);
        previous=await unstable_readConfig({config:join(project,name)});
      }
      break;
    }
  }
  const bindingName = (value) => typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(value);
  const realtime = input.realtime === true || (previous.durable_objects?.bindings || []).some((binding) => binding.name === 'REALTIME');
  if (realtime) {
    const directory = join(project, 'freebuff-realtime');
    if (!await exists(directory)) await mkdir(directory);
    const info = await lstat(directory);
    if (info.isSymbolicLink() || !info.isDirectory()) throw safeError('freebuff-realtime must be a regular directory, not a symlink.');
    for (const [name, content] of Object.entries(input.realtimeFiles)) {
      const path = join(directory, name);
      if (await exists(path)) {
        const existing = await lstat(path);
        if (existing.isSymbolicLink() || !existing.isFile()) throw safeError('Existing realtime files must be regular files, not symlinks.');
      } else await writeFile(path, content, { flag: 'wx' });
    }
  }
  const databases = (previous.d1_databases || []).filter((binding) => bindingName(binding.binding));
  const buckets = (previous.r2_buckets || []).filter((binding) => bindingName(binding.binding) && binding.binding !== 'NEXT_INC_CACHE_R2_BUCKET');
  if (databases.length > 1 || buckets.length > 1) throw safeError('Freebuff Sites supports one application database and one file bucket per environment. Consolidate the Wrangler application bindings before publishing.');
  const localConfig = {
    name: 'freebuff-next-local', main: buildDirectory + '/entry.js', compatibility_date: '2026-10-01', compatibility_flags: flags,
    assets: { directory: '.open-next/assets', binding: 'ASSETS', run_worker_first: true },
    vars: previous.vars || {},
    d1_databases: (databases.length ? databases : [{binding:'DB'}]).map((binding) => ({binding:binding.binding,database_name:'freebuff-next-db-local',database_id:'00000000-0000-0000-0000-000000000001',...(typeof binding.migrations_dir === 'string' ? {migrations_dir:binding.migrations_dir} : {})})),
    r2_buckets: [{binding:'NEXT_INC_CACHE_R2_BUCKET',bucket_name:'freebuff-next-cache-local'},...(buckets.length ? buckets : [{binding:'FILES'}]).map((binding) => ({binding:binding.binding,bucket_name:'freebuff-next-files-local'}))],
    durable_objects: {bindings: [{name:'NEXT_CACHE_DO_QUEUE',class_name:'DOQueueHandler'},{name:'NEXT_TAG_CACHE_DO_SHARDED',class_name:'DOShardedTagCache'},...(realtime?[input.realtimeBinding]:[])]},
    migrations: [{tag:'freebuff-next-v1',new_sqlite_classes:['DOQueueHandler','DOShardedTagCache']}],
  };
  // JSONC keeps the ownership marker while remaining readable by Wrangler.
  await generated('freebuff.wrangler.jsonc', JSON.stringify(localConfig, null, 2) + '\n');
  const ignorePath = join(project, '.gitignore');
  if (await exists(ignorePath) && (await lstat(ignorePath)).isSymbolicLink()) throw safeError('The project .gitignore must be a regular file.');
  const ignore = await exists(ignorePath) ? await readFile(ignorePath, 'utf8') : '';
  const missingIgnores = ['/' + buildDirectory + '/','/.open-next/','/.wrangler/'].filter((line) => !ignore.split(/\r?\n/).includes(line));
  if (missingIgnores.length) await writeFile(ignorePath, ignore + (ignore.endsWith('\n') || !ignore ? '' : '\n') + missingIgnores.join('\n') + '\n');
  stage = 'building Next.js for Workers';
  const adapterCli = join(packageRoot('@opennextjs/cloudflare'), 'dist/cli/index.js');
  // Next supports apps without a config. OpenNext requires one in the app
  // directory. Never shadow a workspace config or hide an unsupported one.
  const wrapper = 'freebuff.open-next.config.ts';
  const build = async (path = wrapper, canRetry = false) => {
    const start = canRetry || input.forPublish ? (await log.stat().catch(() => undefined))?.size : undefined;
    try {
      await runSelf([adapterCli,'build','--config','freebuff.wrangler.jsonc','--openNextConfigPath',path]);
    } catch (error) {
      // Look only at the current attempt on the open log. A missing diagnostic
      // must never replace the failure or cause a retry.
      const tail = start === undefined ? '' : await buildTail(start).catch(() => '');
      if (canRetry && error.exitCode === 1 &&
          tail.includes('ERROR: This build is using Turbopack, with a \x60webpack\x60 config and no \x60turbopack\x60 config.')) {
        return 'retry-webpack';
      }
      if (input.forPublish) {
        const diagnostic = tail.toLowerCase().replaceAll('\\', '/');
        const issues = ${JSON.stringify(BUILD_ISSUES)};
        buildIssue = Object.keys(issues).find(key => issues[key].some(fragment => diagnostic.includes(fragment))) || 'other';
        // The adapter can fail after Next has built the app. Keep the route,
        // filesystem paths and adapter output in the private log.
        const failure = 'Next.js preparation failed while building Next.js for Workers. Inspect ' + logPath + ' for the build error. ';
        if (buildIssue === 'edge_runtime') {
          throw safeError(failure + 'OpenNext requires a separate function for this Edge route. Check whether the route can use the Node.js runtime.');
        }
        if (buildIssue === 'middleware_manifest' && diagnostic.includes('enoent') && diagnostic.includes('loadmiddlewaremanifest')) {
          throw safeError(failure + 'OpenNext could not find the middleware manifest. Check whether distDir in the Next.js config sends the build outside .next.');
        }
        // A successful static export can still fail in OpenNext's bundler.
        // Never substitute the export directory or change the project's config.
        if (buildIssue === 'standalone_manifest' && diagnostic.includes('enoent')) {
          throw safeError(failure + 'OpenNext could not find the standalone server manifest. Check whether the Next.js config sets output to "export", which produces a static site instead.');
        }
      }
      throw error;
    }
  };
  const hasNextConfig = async () => {
    for (let dir = project; within(root, dir); dir = dirname(dir)) {
      if ((await readdir(dir)).some(name => /^next\.config\.(?:[cm]?[jt]s|[jt]sx|json)$/i.test(name))) return true;
      if (dir === root) break;
    }
    return false;
  };
  if (await hasNextConfig()) {
    // Next 16 stops before compilation when its default Turbopack would
    // ignore the project's webpack config. Only retry that diagnostic for
    // a plain build, including the installed CLI selected above. Never
    // repeat a hook or an OpenNext build override.
    const plain = nextVersion.startsWith('16.') && !userConfig && !bundlerFlag &&
      (runsOnly('next build') || useNextCli);
    if (await build(wrapper, plain) === 'retry-webpack') {
      const retry = buildDirectory + '/webpack.config.mjs';
      const base = slash(relative(out, join(project, wrapper)));
      await generated(retry,
        'import config from ' + JSON.stringify(base) + ';\n' +
        'export default {...config,buildCommand:' + JSON.stringify(nextBuildCommand() + ' --webpack') + '};\n');
      await log.write('\nRetrying next build with the project\'s webpack configuration.\n');
      await build(retry);
    }
  } else {
    const path = join(project, 'next.config.mjs');
    const source = '// Temporary Freebuff Sites config for OpenNext.\nexport default {};\n';
    const file = await open(path, 'wx');
    try {
      await file.writeFile(source);
      await build();
    } finally {
      // Leave edits, replacements and symlinks made during the build alone.
      try {
        const original = await file.stat();
        const current = await lstat(path).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (current?.isFile() && current.dev === original.dev && current.ino === original.ino &&
            current.size === source.length && await readFile(path, 'utf8') === source) {
          await rm(path);
        }
      } finally {
        await file.close();
      }
    }
  }
  stage = 'preparing the Worker and public assets';
  const walk = async (folder, fn, prefix = '', depth = 0) => {
    if (depth > 20) throw safeError('The Next.js build output is nested too deeply.');
    for (const entry of (await readdir(folder,{withFileTypes:true})).sort((a,b) => a.name.localeCompare(b.name))) {
      if (entry.isSymbolicLink()) throw safeError('Next.js build output cannot contain symlinks.');
      const path = join(folder,entry.name), name = prefix ? prefix + '/' + entry.name : entry.name;
      if (entry.isDirectory()) await walk(path,fn,name,depth+1); else if (entry.isFile()) await fn(path,name); else throw safeError('Next.js build output must contain regular files.');
    }
  };
  const assets = [];
${SITE_PUBLISH_ASSET_CHECK}
  const publicDir = join(out,'assets');
  await rm(publicDir,{recursive:true,force:true});
  await mkdir(publicDir);
  await walk(join(project,'.open-next/assets'), async (path,name) => {
    if (name.endsWith('.map')) return;
    const parts = name.split('/');
    if (['.DS_Store', '.gitkeep', 'Thumbs.db', 'desktop.ini'].includes(parts[parts.length - 1]) && !parts.slice(0, -1).some((part) => part.startsWith('.') || part === 'node_modules')) return;
    if (parts.some((part) => part.startsWith('.') || part === 'node_modules' || /\.(pem|key|p12|pfx)$/i.test(part))) throw safeError('Next.js static output contains a private or hidden file. Remove it from public/ before publishing.');
    if (assets.length >= 20000) throw safeError('A site may contain at most 20,000 files.');
    if (input.forPublish) checkPublishAsset(path, '/' + name);
    await mkdir(dirname(join(publicDir,name)),{recursive:true});
    await copyFile(path,join(publicDir,name));
    assets.push('/' + name);
  });
  if (!assets.includes('/_headers')) {
    if (assets.length >= 20000) throw safeError('A site may contain at most 20,000 files, including its asset headers configuration.');
    await writeFile(join(publicDir,'_headers'),'/_next/static/*\n  Cache-Control: public,max-age=31536000,immutable\n');
    assets.push('/_headers');
  }
  const buildId=(await readFile(join(project,'.next/BUILD_ID'),'utf8')).trim();
  const previewModeId=(await json(join(project,'.next/prerender-manifest.json'))).preview?.previewModeId;
  if(!/^[A-Za-z0-9_-]{1,200}$/.test(buildId)||typeof previewModeId!=='string'||!/^[a-f0-9]{32}$/.test(previewModeId))throw safeError('Next.js did not produce valid revalidation metadata.');
  // Worker-first routing must preserve OpenNext's ordinary asset-first semantics.
  // Ask ASSETS first so native redirects, headers and HTML normalization work.
  // Only an unmatched asset 404 falls through to Next; no SPA fallback is set.
  const nextWorker = JSON.stringify(slash(relative(out, join(project, '.open-next', 'worker.js'))));
  const entry = (local) => [
    'import next from ' + nextWorker + ';',
    'const assets = new Set(' + JSON.stringify(assets.filter((path) => !['/_headers','/_redirects'].includes(path))) + ');',
    'const nextMetadata='+JSON.stringify({buildId,previewModeId})+';',
    'const environments=new WeakMap();',
    'function runtimeEnv(env,ctx){let target=environments.get(env);if(!target){const queue=env.NEXT_CACHE_DO_QUEUE;target={...env,NEXT_CACHE_DO_QUEUE:{idFromName(name){return queue.idFromName(name)},get(id,options){const stub=queue.get(id,options);return {revalidate(message){return stub.revalidate({...message,freebuffNext:nextMetadata})}}}}};environments.set(env,target)}'+(local?'target.WORKER_SELF_REFERENCE=ctx.exports.default;':'')+'return target}',
    'export default {async fetch(request,env,ctx){',
    'const url=new URL(request.url);',
    'let pathname;try{pathname=decodeURI(url.pathname)}catch{return new Response("Bad request",{status:400})}',
    'if(request.method==="GET"||request.method==="HEAD"){const asset=await env.ASSETS.fetch(request);if(asset.status!==404||assets.has(pathname))return asset;await asset.body?.cancel()}',
    'return next.fetch(request,runtimeEnv(env,ctx),ctx);}};',
  ].join('\n');
  await writeFile(join(out,'entry.js'),entry(true)+'\nexport {DOQueueHandler,DOShardedTagCache} from ' + nextWorker + ';\n');
  await writeFile(join(out,'deploy-entry.js'),entry(false));
  // Point the final local preview at the exact staged assets sent to Sites.
  localConfig.assets.directory = buildDirectory + '/assets';
  await generated('freebuff.wrangler.jsonc',JSON.stringify(localConfig,null,2)+'\n');
  const workerDir = join(out,'worker');
  stage = 'validating and bundling the Worker with Wrangler';
  const wranglerCli = join(packageRoot('wrangler'),'bin/wrangler.js');
  const deployConfig={...localConfig,main:join(out,'deploy-entry.js'),assets:{...localConfig.assets,directory:publicDir},compatibility_flags:hostedFlags};
  delete deployConfig.durable_objects;delete deployConfig.migrations;
  const deployConfigPath=join(out,'deploy.wrangler.json');
  await writeFile(deployConfigPath,JSON.stringify(deployConfig,null,2));
  // Wrangler's banner checks npm for updates. Its socket can keep a finished dry run alive.
  childEnv.WRANGLER_HIDE_BANNER = 'true';
  const bundleWorker = async (minify) => {
    await rm(workerDir,{recursive:true,force:true});
    await runSelf([wranglerCli,'deploy','--dry-run','--config',deployConfigPath,'--outdir',workerDir,...(minify ? ['--minify'] : [])]);
    const modules = [];
    await walk(workerDir,async (path,name) => {
      if (name.endsWith('.map') || name === 'README.md') return;
      const type = ['.js','.mjs'].includes(extname(name)) ? 'esm' : extname(name) === '.wasm' ? 'wasm' : ['.txt','.json','.html'].includes(extname(name)) ? 'text' : null;
      if (!type) throw safeError('Wrangler produced an unsupported Worker module. Inspect the local build log.');
      modules.push({name,type,path:'worker/'+name});
    });
    if (!modules.some((module) => module.name === 'deploy-entry.js')) throw safeError('Wrangler did not produce the expected Worker entrypoint.');
    return modules;
  };
  let modules = await bundleWorker(false);
  const cacheDir = join(out,'cache');
  await rm(cacheDir,{recursive:true,force:true});
  await mkdir(cacheDir);
  const cache = [];
  const openNextCacheDir = join(project,'.open-next/cache');
  if (await exists(openNextCacheDir)) {
    await walk(openNextCacheDir,async (path,name) => {
      const parts=name.split('/'), isFetch=parts[0]==='__fetch';
      if(isFetch) parts.shift();
      const buildId=parts.shift();
      if(!buildId || !/^[A-Za-z0-9_-]+$/.test(buildId) || !parts.length || (!isFetch && !name.endsWith('.cache'))) throw safeError('OpenNext produced an unsupported cache entry.');
      const route='/' + parts.join('/').replace(isFetch ? /$^/ : /\.cache$/,'');
      const hash=createHash('sha256').update(route).digest('hex');
      const key='incremental-cache/'+buildId+'/'+hash+(isFetch?'.fetch':'.cache');
      const file=cache.length+'.json';
      await copyFile(path,join(cacheDir,file));
      cache.push({key,path:'cache/'+file});
    });
  }
  // Only repeat the local dry run when smaller JS could fit this Publish.
  // Private cache, rules and the server's selected pages and scripts stay inline.
  if (input.forPublish) {
    let remaining = ${SITE_MAX_INLINE_BYTES};
    for (const path of ${JSON.stringify(SITE_ASSET_CONFIG_PATHS)}) {
      if (assets.includes(path)) remaining -= (await lstat(join(publicDir,path))).size;
    }
    for (const file of cache) remaining -= (await lstat(join(out,file.path))).size;
    let jsBytes = 0;
    for (const file of modules) {
      const size = (await lstat(join(out,file.path))).size;
      if (file.type === 'esm') jsBytes += size;
      else remaining -= size;
    }
    const room = remaining - jsBytes;
    const budget = ${SITE_MAX_INLINE_CONTENT_BYTES};
    if (room >= 0 && room < budget) {
      // The server chooses whole files in manifest order (siteContentInlinePaths).
      // That order can vary by client. Count only bytes guaranteed to be inline:
      // either every candidate fits, or the first one skipped was larger than
      // the budget left, so more than budget - largest bytes already fit.
      let total = 0, largest = 0;
      for (const path of assets) {
        if (!/\.(?:html?|m?js|cjs)$/i.test(path)) continue;
        const size = (await lstat(join(publicDir,path))).size;
        if (size > budget) continue;
        total += size;
        largest = Math.max(largest, size);
      }
      remaining -= total <= budget ? total : budget - largest + 1;
    }
    if (remaining > 0 && jsBytes > remaining) modules = await bundleWorker(true);
  }
  const manifest={runtime:'opennext',...(realtime?{realtime:true}:{}),entrypoint:'deploy-entry.js',compatibilityDate:localConfig.compatibility_date,compatibilityFlags:hostedFlags,modules,assetsDirectory:'assets',cache,spa:false};
  await writeFile(join(out,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  // Publish already has the private cache in the manifest. Only wrangler dev
  // reads this second copy. On Bun, Miniflare's local R2 writes time out.
  if (cache.length && !input.forPublish && !process.versions.bun) {
    stage = 'seeding the local preview cache';
    await runSelf([adapterCli,'populateCache','local','--config','freebuff.wrangler.jsonc']);
  }
  await log.close(); log=undefined;
  process.stdout.write('FREEBUFF_NEXT_RESULT:'+JSON.stringify({runtime:'opennext',manifestPath:slash(relative(root,join(out,'manifest.json'))),localWranglerConfigPath:slash(relative(root,join(project,'freebuff.wrangler.jsonc'))),...(realtime?{realtimeWranglerConfigPath:slash(relative(root,join(project,'freebuff-realtime/wrangler.jsonc')))}:{}),logPath,nextVersion,adapterVersion:input.adapterVersion})+'\n');
} catch(error) {
  if (buildIssue) process.stdout.write('${BUILD_ISSUE_PREFIX}' + buildIssue + '\n');
  // The message below sends people to this log, so the reason must be in it.
  if(log) { try { await log.write('\nPreparation failed at '+stage+'\n'+(error?.stack||String(error))+'\n'); await log.close(); } catch {} }
  const message=(error?.safe?error.message:'Next.js preparation failed while '+stage+'. Inspect '+logPath+' for the build error.').slice(0,4096);
  const errorLine='FREEBUFF_NEXT_ERROR:'+message+'\n';
  process.stderr.write(errorLine);
  process.stdout.write(errorLine);
  process.exitCode=1;
}
`
