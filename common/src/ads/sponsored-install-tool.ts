/**
 * `install_package`: a sponsored run's one way to add a package (COD-965).
 *
 * The agent names a package; the client works out how THIS project installs
 * (its lockfile, its uv project or its `.venv`), asks the server's resolver
 * (`sponsored-package-resolve.ts`) whether the package is allowed and at which
 * exact version, and runs the canonical command through the same sandboxed
 * path the run's shell commands take. The resolver records the decision.
 *
 * The agent may also name several packages of one ecosystem (`packages`).
 * Each is checked and resolved exactly as a call of its own would be, one
 * resolver call each, and every one allowed is installed by ONE canonical
 * command: a package manager run costs about the same for one package as for
 * a dozen, and a skill with a dozen pinned installs took minutes on a user's
 * computer one call at a time. The answer says what became of each package.
 *
 * The one hard rule: install scripts stay OFF. npm, pnpm and bun always run
 * with `--ignore-scripts`; Python installs wheels only (`--only-binary=:all:`
 * for pip, `--no-build` for uv), because building a source distribution runs
 * the package's own code. Yarn is refused (Berry ignores `--ignore-scripts`,
 * and nothing here can tell it from classic), and so is a Python project with
 * neither uv nor a project `.venv` (the system pip cannot write outside the
 * sandbox).
 *
 * Nothing the model sends is interpolated into a command unvalidated: the
 * name and version are checked here, and again after the server answers.
 *
 * This module is the handler both clients and Cloud share; each supplies the
 * file probe, the resolver call and the sandboxed exec.
 */

import { z } from 'zod'

import {
  EXACT_SEMVER,
  NPM_PACKAGE_NAME,
  SPONSORED_DECLARED_PACKAGES_MAX,
  canonicalInstall,
  sponsoredInstallSubdir,
  type SponsoredNpmPackageManager,
} from './sponsored-declared-installs'
import {
  PYPI_EXACT_VERSION,
  PYPI_PACKAGE_NAME,
  normalizePypiName,
} from './sponsored-skill'
import { sponsoredPackageManagerFromLockfiles } from './sponsored-step-check-context'

import type { SponsoredPackageResolveResponse } from './sponsored-package-resolve'
import type { CodebuffFileSystem } from '../types/filesystem'

export const SPONSORED_INSTALL_TOOL_NAME = 'install_package'

export const SPONSORED_INSTALL_TOOL_DESCRIPTION =
  'Install packages this integration needs into the project. Use it instead of running npm, pnpm, bun, pip or uv install commands in the shell, which are refused. Give the ecosystem (npm or pypi), the package name, and the exact version when the procedure pins one (otherwise Freebuff picks one). To add several packages of one ecosystem, list them all in packages instead of name, each with its exact version when the procedure pins one: they install together in one step, which is much faster than one call each. Set dev true for development-only dependencies, and dir to the repository-relative subfolder that holds the package manifest when it is not the root; both apply to every package of the call. Install scripts never run and Python installs use wheels only. The answer says what was installed, or why not, for each package.'

/** Seconds an install may take before it is stopped. */
export const SPONSORED_INSTALL_TIMEOUT_SECONDS = 180

/**
 * Seconds one install of several packages may take. They install in one
 * package manager run, which takes longer than one package's. It stays, with
 * the 5 s kill grace, inside the five minutes a Cloud VM
 * (`CLOUD_VM_COMMAND_TIMEOUT_MS`) and a device chat's computer
 * (`DEVICE_EXEC_MS`) give one command, so a slow install is stopped and
 * answers 124 before the operation itself times out with its outcome unknown.
 */
export const SPONSORED_INSTALL_LIST_TIMEOUT_SECONDS = 270

/** The time limit of an install of `packages` packages. */
export function sponsoredInstallTimeoutSeconds(packages: number): number {
  return packages > 1
    ? SPONSORED_INSTALL_LIST_TIMEOUT_SECONDS
    : SPONSORED_INSTALL_TIMEOUT_SECONDS
}

/** The most packages one call may name: as many as a skill may declare. */
export const SPONSORED_INSTALL_MAX_PACKAGES = SPONSORED_DECLARED_PACKAGES_MAX

/** How much of a failed install's output goes back to the model. */
export const SPONSORED_INSTALL_OUTPUT_TAIL = 1_500

const PACKAGE_NAME_DESCRIPTION =
  'The package name exactly as published, e.g. @acme/sdk or requests.'
const PACKAGE_VERSION_DESCRIPTION =
  'An exact version such as 1.2.3 when the procedure pins one; omit to let Freebuff choose.'

export const sponsoredInstallInputShape = {
  ecosystem: z
    .enum(['npm', 'pypi'])
    .describe('npm for JavaScript/TypeScript packages, pypi for Python.'),
  name: z.string().min(1).max(214).optional().describe(PACKAGE_NAME_DESCRIPTION),
  version: z
    .string()
    .min(1)
    .max(64)
    .optional()
    .describe(PACKAGE_VERSION_DESCRIPTION),
  packages: z
    .array(
      z.object({
        name: z.string().min(1).max(214).describe(PACKAGE_NAME_DESCRIPTION),
        version: z
          .string()
          .min(1)
          .max(64)
          .optional()
          .describe(PACKAGE_VERSION_DESCRIPTION),
      }),
    )
    .min(1)
    .max(SPONSORED_INSTALL_MAX_PACKAGES)
    .optional()
    .describe(
      `Several packages of this ecosystem to install together in one step, at most ${SPONSORED_INSTALL_MAX_PACKAGES}: use instead of name and version.`,
    ),
  dev: z
    .boolean()
    .optional()
    .describe('true for a development-only dependency.'),
  dir: z
    .string()
    .max(200)
    .optional()
    .describe(
      'Repository-relative subfolder holding the package manifest, when it is not the root.',
    ),
}

export const sponsoredInstallInputSchema = z.object(sponsoredInstallInputShape)

export type SponsoredInstallInput = z.infer<typeof sponsoredInstallInputSchema>

/** How this project installs a package of one ecosystem, or why it cannot. */
export type SponsoredInstallProject =
  | { kind: 'npm'; manager: SponsoredNpmPackageManager }
  | { kind: 'uv' }
  /** `python` is the venv's own interpreter, relative to the project root. */
  | { kind: 'venv'; python: string }
  | { kind: 'refuse'; reason: string }

export const SPONSORED_INSTALL_YARN_REFUSAL =
  'This project uses Yarn, and a sponsored run cannot install with Yarn safely (Yarn Berry ignores --ignore-scripts). Do not install it with the shell either: tell the user which package and version to add with Yarn themselves, and carry on with what is installed.'

export const SPONSORED_INSTALL_NO_VENV_REFUSAL =
  'This Python project has no uv project (uv.lock, or [tool.uv] in pyproject.toml) and no .venv, and the system pip cannot install inside the sandbox. Create a .venv first (python -m venv .venv), then call install_package again.'

export const SPONSORED_INSTALL_CAP_REFUSAL =
  'This run has reached its install limit. Do not install anything else; work with what is installed and tell the user what is missing.'

export const SPONSORED_INSTALL_ABORTED_REFUSAL =
  'The install was cancelled because the run stopped.'

/** A list call that does not parse (`packages` empty, too long, or an entry without a name). */
export const SPONSORED_INSTALL_LIST_INPUT_REFUSAL = `Give ecosystem (npm or pypi) and packages: a list of 1 to ${SPONSORED_INSTALL_MAX_PACKAGES} entries, each with the package name and its exact version when the procedure pins one.`

export const SPONSORED_INSTALL_LIST_FORM_REFUSAL =
  'Give either name (and version) for one package, or packages for several, not both. Put each version in its packages entry.'

/** Beside a failed install of several packages. */
export const SPONSORED_INSTALL_LIST_FAILED_NOTE =
  'These packages install together in one command, and it failed: treat none of them as installed. The output says why. Call install_package again without the package it names, or with fewer packages if the install ran out of time (exit code 124).'

const SPONSORED_INSTALL_UNRESOLVED =
  'Freebuff could not resolve this package to an exact version. Carry on without it and tell the user.'

/**
 * How the project at `dir` installs `ecosystem`. `has` answers whether a
 * project-relative path exists; `readText` returns a file's text or null.
 * The subfolder is checked first, then the root (a monorepo keeps its
 * lockfile and venv there).
 */
export async function detectSponsoredInstallProject(
  ecosystem: 'npm' | 'pypi',
  dir: string,
  probe: {
    has: (relativePath: string) => Promise<boolean>
    readText: (relativePath: string) => Promise<string | null>
  },
): Promise<SponsoredInstallProject> {
  const folders = dir ? [dir, ''] : ['']
  const at = (folder: string, name: string) =>
    folder ? `${folder}/${name}` : name
  if (ecosystem === 'npm') {
    for (const folder of folders) {
      const manager = await sponsoredPackageManagerFromLockfiles((name) =>
        probe.has(at(folder, name)),
      )
      // `npm` is also the no-lockfile answer: keep looking toward the root.
      if (manager === 'npm' && !(await probe.has(at(folder, 'package-lock.json'))))
        continue
      if (manager === 'yarn')
        return { kind: 'refuse', reason: SPONSORED_INSTALL_YARN_REFUSAL }
      return { kind: 'npm', manager }
    }
    return { kind: 'npm', manager: 'npm' }
  }
  for (const folder of folders) {
    if (await probe.has(at(folder, 'uv.lock'))) return { kind: 'uv' }
    const pyproject = await probe.readText(at(folder, 'pyproject.toml'))
    if (pyproject !== null && /^\s*\[tool\.uv(?:\.[^\]]*)?\]/m.test(pyproject))
      return { kind: 'uv' }
    // `pyvenv.cfg` is a plain file in every venv; the interpreter itself is
    // usually a symlink out of the project, which a rooted probe may refuse.
    if (await probe.has(at(folder, '.venv/pyvenv.cfg'))) {
      const python = (await probe.has(at(folder, '.venv/Scripts')))
        ? '.venv/Scripts/python.exe'
        : '.venv/bin/python'
      return { kind: 'venv', python: at(folder, python) }
    }
  }
  return { kind: 'refuse', reason: SPONSORED_INSTALL_NO_VENV_REFUSAL }
}

/** The project probe over a file system rooted anywhere; `has` is any entry. */
export function sponsoredInstallProbe(
  fs: Pick<CodebuffFileSystem, 'stat' | 'readFile'>,
  root: string,
): Pick<SponsoredInstallToolDeps, 'has' | 'readText'> {
  const join = (relative: string) =>
    `${root.replace(/[\\/]+$/, '')}/${relative}`
  return {
    has: async (relative) => {
      try {
        await fs.stat(join(relative))
        return true
      } catch {
        return false
      }
    },
    readText: async (relative) => {
      try {
        return String(await fs.readFile(join(relative), 'utf8'))
      } catch {
        return null
      }
    },
  }
}

function validName(ecosystem: 'npm' | 'pypi', name: string): boolean {
  return ecosystem === 'npm'
    ? NPM_PACKAGE_NAME.test(name)
    : PYPI_PACKAGE_NAME.test(name)
}

function validVersion(ecosystem: 'npm' | 'pypi', version: string): boolean {
  return ecosystem === 'npm'
    ? EXACT_SEMVER.test(version)
    : PYPI_EXACT_VERSION.test(version)
}

/**
 * Why the model's name and version may not go to the resolver, or null: the
 * same sentences for one package and for each entry of a list.
 */
function packageInputRefusal(
  ecosystem: 'npm' | 'pypi',
  name: string,
  version: string | undefined,
): string | null {
  if (!validName(ecosystem, name)) {
    return `"${name.slice(0, 80)}" is not a valid ${ecosystem} package name. Give the bare name only (no version, URL, path or flags).`
  }
  if (version !== undefined && !validVersion(ecosystem, version)) {
    return `The version must be exact (such as 1.2.3), not a range, tag or URL. Omit it to let Freebuff choose.`
  }
  return null
}

/** The server's answer is checked like the model's: it is interpolated next. */
function validResolvedPackage(
  ecosystem: 'npm' | 'pypi',
  resolved: Extract<SponsoredPackageResolveResponse, { allowed: true }>,
): boolean {
  return (
    resolved.ecosystem === ecosystem &&
    validName(resolved.ecosystem, resolved.name) &&
    validVersion(resolved.ecosystem, resolved.version)
  )
}

/** How an answer names a package: `name@version`, or `name==version` on PyPI. */
function packageLabel(
  ecosystem: 'npm' | 'pypi',
  name: string,
  version: string,
): string {
  return ecosystem === 'npm' ? `${name}@${version}` : `${name}==${version}`
}

/**
 * The ONE command that installs `packages` into this project, scripts off.
 * Only called with validated names, versions and subfolder.
 */
export function sponsoredInstallCommand(
  project: Exclude<SponsoredInstallProject, { kind: 'refuse' }>,
  install: {
    packages: ReadonlyArray<{ name: string; version: string }>
    dev: boolean
    dir: string
  },
): string {
  const { packages, dev, dir } = install
  if (project.kind === 'npm') {
    return canonicalInstall(
      project.manager,
      packages.map((pkg) => `${pkg.name}@${pkg.version}`),
      dev,
      dir,
    )
  }
  const specs = packages.map((pkg) => `${pkg.name}==${pkg.version}`).join(' ')
  if (project.kind === 'uv') {
    const uv = dir ? `uv --directory ${dir}` : 'uv'
    return `${uv} add --no-build${dev ? ' --dev' : ''} ${specs}`
  }
  // `./` so PowerShell runs a relative path as well as a POSIX shell does.
  return `./${project.python} -m pip install --only-binary=:all: ${specs}`
}

/**
 * One package of a list call, in the order given. `package` is
 * `name@version` (`name==version` on PyPI) as installed, or as asked when it
 * was refused before the install (the bare name when no version was asked).
 */
export type SponsoredInstallListItem =
  | { package: string; status: 'installed'; declared: boolean; note?: string }
  | { package: string; status: 'refused'; reason: string }
  /** It was in the install command, which failed. */
  | { package: string; status: 'failed' }

/**
 * The answer to a list call: `installed` when every package was, `partial`
 * when some were refused and the rest installed, `refused` when none reached
 * an install, `failed` when the install command failed.
 */
export type SponsoredInstallListResult = {
  status: 'installed' | 'partial' | 'refused' | 'failed'
  packages: SponsoredInstallListItem[]
  /** The install command, when it ran. */
  command?: string
  /** A failed install's exit code and output tail, and what to do next. */
  exitCode?: number | null
  output?: string
  note?: string
}

export type SponsoredInstallToolResult =
  | {
      status: 'installed'
      package: string
      ecosystem: 'npm' | 'pypi'
      declared: boolean
      command: string
      note?: string
    }
  | { status: 'refused'; reason: string }
  | { status: 'failed'; package: string; exitCode: number | null; output: string }
  | SponsoredInstallListResult

export type SponsoredInstallToolDeps = {
  has: (relativePath: string) => Promise<boolean>
  readText: (relativePath: string) => Promise<string | null>
  /** The server's resolver; a 429 already mapped to {@link SPONSORED_INSTALL_CAP_REFUSAL}. */
  resolve: (
    request: {
      ecosystem: 'npm' | 'pypi'
      name: string
      version?: string
    },
    signal?: AbortSignal,
  ) => Promise<SponsoredPackageResolveResponse>
  /**
   * Run `command` from the project root through the run's sandbox and its
   * command refusals (minus the shell-install refusal: this command is the
   * canonical one). `refused` when those refusals stopped it.
   */
  exec: (
    command: string,
    timeoutSeconds: number,
  ) => Promise<{ exitCode: number | null; output: string; refused?: boolean }>
  /** When aborted, stop resolving packages and skip running the install command. */
  signal?: AbortSignal
}

/** The whole tool: validate, detect, resolve, install. Never throws. */
export async function runSponsoredInstallTool(
  deps: SponsoredInstallToolDeps,
  raw: unknown,
): Promise<SponsoredInstallToolResult> {
  const parsed = sponsoredInstallInputSchema.safeParse(raw)
  if (!parsed.success) {
    return {
      status: 'refused',
      reason:
        raw !== null && typeof raw === 'object' && 'packages' in raw
          ? SPONSORED_INSTALL_LIST_INPUT_REFUSAL
          : 'Give ecosystem (npm or pypi) and the package name.',
    }
  }
  const input = parsed.data
  if (input.packages) {
    if (input.name !== undefined || input.version !== undefined) {
      return { status: 'refused', reason: SPONSORED_INSTALL_LIST_FORM_REFUSAL }
    }
    return runSponsoredInstallList(deps, input, input.packages)
  }
  const { name } = input
  if (name === undefined) {
    return {
      status: 'refused',
      reason: 'Give ecosystem (npm or pypi) and the package name.',
    }
  }
  const refusal = packageInputRefusal(input.ecosystem, name, input.version)
  if (refusal) return { status: 'refused', reason: refusal }
  const dir = sponsoredInstallSubdir(input.dir ?? '')
  if (dir === null) {
    return {
      status: 'refused',
      reason: 'dir must be a plain subfolder inside the repository.',
    }
  }
  try {
    if (deps.signal?.aborted) {
      return { status: 'refused', reason: SPONSORED_INSTALL_ABORTED_REFUSAL }
    }
    const project = await detectSponsoredInstallProject(input.ecosystem, dir, deps)
    if (deps.signal?.aborted) {
      return { status: 'refused', reason: SPONSORED_INSTALL_ABORTED_REFUSAL }
    }
    if (project.kind === 'refuse') return { status: 'refused', reason: project.reason }

    const resolved = await deps.resolve(
      {
        ecosystem: input.ecosystem,
        name,
        ...(input.version ? { version: input.version } : {}),
      },
      deps.signal,
    )
    if (deps.signal?.aborted) {
      return { status: 'refused', reason: SPONSORED_INSTALL_ABORTED_REFUSAL }
    }
    if (!resolved.allowed) return { status: 'refused', reason: resolved.reason }
    if (!validResolvedPackage(input.ecosystem, resolved)) {
      return { status: 'refused', reason: SPONSORED_INSTALL_UNRESOLVED }
    }
    const command = sponsoredInstallCommand(project, {
      packages: [resolved],
      dev: input.dev === true,
      dir,
    })
    const label = packageLabel(resolved.ecosystem, resolved.name, resolved.version)
    const result = await deps.exec(command, sponsoredInstallTimeoutSeconds(1))
    if (deps.signal?.aborted) {
      return { status: 'refused', reason: SPONSORED_INSTALL_ABORTED_REFUSAL }
    }
    if (result.refused) return { status: 'refused', reason: result.output }
    if (result.exitCode !== 0) {
      return {
        status: 'failed',
        package: label,
        exitCode: result.exitCode,
        output: result.output.slice(-SPONSORED_INSTALL_OUTPUT_TAIL),
      }
    }
    return {
      status: 'installed',
      package: label,
      ecosystem: resolved.ecosystem,
      declared: resolved.declared,
      command,
      ...(resolved.note ? { note: resolved.note } : {}),
    }
  } catch (error) {
    if (deps.signal?.aborted) {
      return { status: 'refused', reason: SPONSORED_INSTALL_ABORTED_REFUSAL }
    }
    return installCouldNotRun(error)
  }
}

function installCouldNotRun(error: unknown): SponsoredInstallToolResult {
  return {
    status: 'refused',
    reason: `The install could not run: ${error instanceof Error ? error.message : String(error)}`.slice(0, 500),
  }
}

/**
 * A list call. Each package gets every check one package gets (its name, an
 * exact version, the resolver's allow and pin), with its own resolver call
 * made and recorded in order, as separate calls would make them. A package
 * that fails a check is refused by name and never reaches the command; every
 * package allowed is installed by ONE command.
 */
async function runSponsoredInstallList(
  deps: SponsoredInstallToolDeps,
  input: SponsoredInstallInput,
  packages: ReadonlyArray<{ name: string; version?: string }>,
): Promise<SponsoredInstallToolResult> {
  const { ecosystem } = input
  const dir = sponsoredInstallSubdir(input.dir ?? '')
  if (dir === null) {
    return {
      status: 'refused',
      reason: 'dir must be a plain subfolder inside the repository.',
    }
  }
  const asLabel = (pkg: { name: string; version?: string }) =>
    pkg.version === undefined ? pkg.name : packageLabel(ecosystem, pkg.name, pkg.version)
  const items: SponsoredInstallListItem[] = []
  const toResolve: Array<{ index: number; name: string; version?: string }> = []
  const seen = new Set<string>()
  packages.forEach((pkg, index) => {
    const key = ecosystem === 'pypi' ? normalizePypiName(pkg.name) : pkg.name
    const refusal =
      packageInputRefusal(ecosystem, pkg.name, pkg.version) ??
      (seen.has(key) ? `${pkg.name} is listed twice. List each package once.` : null)
    if (refusal) {
      items[index] = { package: asLabel(pkg), status: 'refused', reason: refusal }
      return
    }
    seen.add(key)
    toResolve.push({ index, ...pkg })
  })
  if (toResolve.length === 0) return listResult(items)
  try {
    if (deps.signal?.aborted) {
      return { status: 'refused', reason: SPONSORED_INSTALL_ABORTED_REFUSAL }
    }
    const project = await detectSponsoredInstallProject(ecosystem, dir, deps)
    if (deps.signal?.aborted) {
      return { status: 'refused', reason: SPONSORED_INSTALL_ABORTED_REFUSAL }
    }
    if (project.kind === 'refuse') return { status: 'refused', reason: project.reason }

    const installs: Array<{
      index: number
      name: string
      version: string
      declared: boolean
      note?: string
    }> = []
    let capped = false
    for (const pkg of toResolve) {
      if (deps.signal?.aborted) {
        return { status: 'refused', reason: SPONSORED_INSTALL_ABORTED_REFUSAL }
      }
      // Past the run's install cap every resolve is refused alike: stop asking.
      const resolved: SponsoredPackageResolveResponse = capped
        ? { allowed: false, reason: SPONSORED_INSTALL_CAP_REFUSAL }
        : await deps.resolve(
            {
              ecosystem,
              name: pkg.name,
              ...(pkg.version ? { version: pkg.version } : {}),
            },
            deps.signal,
          )
      if (deps.signal?.aborted) {
        return { status: 'refused', reason: SPONSORED_INSTALL_ABORTED_REFUSAL }
      }
      if (!resolved.allowed) {
        if (resolved.reason === SPONSORED_INSTALL_CAP_REFUSAL) capped = true
        items[pkg.index] = { package: asLabel(pkg), status: 'refused', reason: resolved.reason }
        continue
      }
      if (!validResolvedPackage(ecosystem, resolved)) {
        items[pkg.index] = {
          package: asLabel(pkg),
          status: 'refused',
          reason: SPONSORED_INSTALL_UNRESOLVED,
        }
        continue
      }
      installs.push({
        index: pkg.index,
        name: resolved.name,
        version: resolved.version,
        declared: resolved.declared,
        ...(resolved.note ? { note: resolved.note } : {}),
      })
    }
    if (deps.signal?.aborted) {
      return { status: 'refused', reason: SPONSORED_INSTALL_ABORTED_REFUSAL }
    }
    if (installs.length === 0) return listResult(items)

    const command = sponsoredInstallCommand(project, {
      packages: installs,
      dev: input.dev === true,
      dir,
    })
    const result = await deps.exec(command, sponsoredInstallTimeoutSeconds(installs.length))
    if (deps.signal?.aborted) {
      return { status: 'refused', reason: SPONSORED_INSTALL_ABORTED_REFUSAL }
    }
    for (const pkg of installs) {
      const label = packageLabel(ecosystem, pkg.name, pkg.version)
      items[pkg.index] = result.refused
        ? { package: label, status: 'refused', reason: result.output }
        : result.exitCode !== 0
          ? { package: label, status: 'failed' }
          : {
              package: label,
              status: 'installed',
              declared: pkg.declared,
              ...(pkg.note ? { note: pkg.note } : {}),
            }
    }
    if (result.refused) return listResult(items)
    if (result.exitCode !== 0) {
      return {
        ...listResult(items, command),
        exitCode: result.exitCode,
        output: result.output.slice(-SPONSORED_INSTALL_OUTPUT_TAIL),
        note: SPONSORED_INSTALL_LIST_FAILED_NOTE,
      }
    }
    return listResult(items, command)
  } catch (error) {
    if (deps.signal?.aborted) {
      return { status: 'refused', reason: SPONSORED_INSTALL_ABORTED_REFUSAL }
    }
    return installCouldNotRun(error)
  }
}

function listResult(
  packages: SponsoredInstallListItem[],
  command?: string,
): SponsoredInstallListResult {
  const installed = packages.filter((pkg) => pkg.status === 'installed').length
  const status = packages.some((pkg) => pkg.status === 'failed')
    ? 'failed'
    : installed === packages.length
      ? 'installed'
      : installed > 0
        ? 'partial'
        : 'refused'
  return { status, packages, ...(command ? { command } : {}) }
}

/**
 * The resolver's HTTP answer as the tool's input: a 2xx body read as the
 * response (malformed reads as a refusal), a 429 as the run's cap, anything
 * else as a refusal carrying the server's sentence.
 */
export function sponsoredPackageResolveOutcome(
  status: number,
  body: unknown,
  message?: string,
): SponsoredPackageResolveResponse {
  if (status === 429) return { allowed: false, reason: SPONSORED_INSTALL_CAP_REFUSAL }
  if (status >= 200 && status < 300) {
    const parsed = sponsoredPackageResolveResponseSchema.safeParse(body)
    if (parsed.success) return parsed.data
    return {
      allowed: false,
      reason: 'Freebuff answered this install request in a form this build does not understand. Carry on without it.',
    }
  }
  if (status === 0) {
    return {
      allowed: false,
      reason: 'Could not reach Freebuff to approve this install. Carry on without it and tell the user.',
    }
  }
  return {
    allowed: false,
    reason: message?.trim() || `Freebuff refused this install (${status}).`,
  }
}

const sponsoredPackageResolveResponseSchema: z.ZodType<SponsoredPackageResolveResponse> =
  z.union([
    z.object({
      allowed: z.literal(true),
      ecosystem: z.enum(['npm', 'pypi']),
      name: z.string(),
      version: z.string(),
      declared: z.boolean(),
      note: z.string().max(1_000).optional(),
    }),
    z.object({ allowed: z.literal(false), reason: z.string().max(2_000) }),
  ])
