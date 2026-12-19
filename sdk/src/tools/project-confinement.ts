/**
 * The opt-in project fence behind `RunOptions.confineFileToolsToProject`
 * (the project-understanding agent sets it; nothing else does). A path is inside the
 * project only when it is inside the root BOTH as written and after resolving
 * symlinks: a link inside the project that points elsewhere is outside.
 */
import path from 'path'

import {
  normalizeWindowsDriveRoot,
  realpathNormalized,
} from '@codebuff/common/desktop-cloud/windows-drive-root'

import { resolveFilePathWithinProject } from './path-utils'

import type { CodebuffFileSystem } from '@codebuff/common/types/filesystem'

type RealpathFn = (p: string) => Promise<string>
type PathOps = Pick<
  typeof path,
  | 'resolve'
  | 'relative'
  | 'isAbsolute'
  | 'join'
  | 'dirname'
  | 'basename'
  | 'sep'
>

function pathOpsFor(platform: NodeJS.Platform): PathOps {
  return platform === 'win32' ? path.win32 : path
}

function realpathOf(fs: CodebuffFileSystem): RealpathFn | null {
  const candidate = (fs as { realpath?: unknown }).realpath
  return typeof candidate === 'function'
    ? (p) => (candidate as RealpathFn).call(fs, p)
    : null
}

function errorCode(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'code' in error
    ? String((error as { code: unknown }).code)
    : undefined
}

/**
 * The real path of `fullPath`, or of its nearest existing ancestor with the
 * missing tail appended (a path that does not exist yet still has to land
 * inside the root). `null` when it cannot be resolved for any other reason
 * (a symlink loop, no permission): the caller refuses.
 */
async function realpathOrAncestor(
  realpath: RealpathFn,
  fullPath: string,
  paths: PathOps,
  platform: NodeJS.Platform,
): Promise<string | null> {
  let current = fullPath
  const missing: string[] = []
  for (;;) {
    try {
      const real = await realpathNormalized(realpath, current, platform)
      return missing.length ? paths.join(real, ...missing.reverse()) : real
    } catch (error) {
      const code = errorCode(error)
      if (code !== 'ENOENT' && code !== 'ENOTDIR') return null
      const parent = paths.dirname(current)
      if (parent === current) return null
      missing.push(paths.basename(current))
      current = parent
    }
  }
}

function isInside(
  root: string,
  target: string,
  allowRoot: boolean,
  paths: PathOps,
): boolean {
  const relative = paths.relative(root, target)
  if (relative === '') return allowRoot
  return (
    relative !== '..' &&
    !relative.startsWith(`..${paths.sep}`) &&
    !paths.isAbsolute(relative)
  )
}

export type ProjectFence = {
  /**
   * The absolute path `filePath` names, when it is inside the project (as
   * written and through symlinks), else `null`. `allowRoot` admits the root
   * itself (list_directory '.', glob without a subfolder).
   */
  resolve: (
    filePath: string,
    options?: { allowRoot?: boolean },
  ) => Promise<string | null>
}

/**
 * A fence around `projectRoot`, read through `fs`. Needs `fs.realpath`
 * (`fs.promises` has it): on a filesystem without one, every path is refused,
 * because symlinks could not be checked.
 *
 * `platform` is a test seam; production callers use the host platform. A drive
 * root (`C:\`) is normalized on Windows because Bun's async realpath returns
 * the drive-relative `C:`, which `path.isAbsolute` rejects.
 */
export function createProjectFence(params: {
  projectRoot: string
  fs: CodebuffFileSystem
  platform?: NodeJS.Platform
}): ProjectFence {
  const platform = params.platform ?? process.platform
  const paths = pathOpsFor(platform)
  const root = paths.resolve(
    normalizeWindowsDriveRoot(params.projectRoot, platform),
  )
  const realpath = realpathOf(params.fs)
  let realRoot: Promise<string | null> | undefined
  return {
    resolve: async (filePath, options = {}) => {
      const allowRoot = options.allowRoot === true
      if (typeof filePath !== 'string' || filePath.includes('\0')) return null
      const lexical = resolveFilePathWithinProject(root, filePath, {
        platform,
        pathOps: paths,
      })
      const fullPath =
        lexical?.fullPath ??
        (allowRoot && isInside(root, paths.resolve(root, filePath), true, paths)
          ? root
          : null)
      if (!fullPath) return null
      if (!realpath) return null
      realRoot ??= realpathNormalized(realpath, root, platform).catch(
        () => null,
      )
      const resolvedRoot = await realRoot
      if (!resolvedRoot) return null
      const real = await realpathOrAncestor(realpath, fullPath, paths, platform)
      if (!real || !isInside(resolvedRoot, real, true, paths)) return null
      if (!allowRoot && paths.relative(resolvedRoot, real) === '') return null
      return fullPath
    },
  }
}
