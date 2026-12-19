import path from 'path'

/**
 * Which files a worker task may write.
 *
 * `targetFiles` entries are paths relative to `cwd` (absolute paths are also
 * accepted). An entry ending in `/` is a directory: every file below it is
 * writable. Everything else is one exact file.
 */
export type PathPolicy = {
  cwd: string
  files: Set<string>
  dirs: Set<string>
}

function normalize(absolutePath: string): string {
  const resolved = path.resolve(absolutePath)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function createPathPolicy(params: {
  cwd: string
  targetFiles: string[]
}): PathPolicy {
  const cwd = normalize(params.cwd)
  const files = new Set<string>()
  const dirs = new Set<string>()

  for (const entry of params.targetFiles) {
    const trimmed = entry.trim()
    if (!trimmed) continue
    const isDirEntry = /[\\/]$/.test(trimmed)
    const absolute = normalize(path.resolve(cwd, trimmed))
    if (isDirEntry) {
      dirs.add(absolute)
    } else {
      files.add(absolute)
    }
  }

  return { cwd, files, dirs }
}

export function isPathAllowed(policy: PathPolicy, candidate: string): boolean {
  const absolute = normalize(path.resolve(policy.cwd, candidate))
  if (policy.files.has(absolute)) return true
  for (const dir of policy.dirs) {
    if (absolute === dir || absolute.startsWith(dir + path.sep)) return true
  }
  return false
}

/**
 * A directory may be created when it is inside `cwd` and is an allowed
 * directory itself, sits inside one, or is an ancestor of an allowed path
 * (writers create parents). Nothing above `cwd` is allowed: a target file
 * must not grant mkdir rights to its parent directories.
 */
export function isDirectoryAllowed(
  policy: PathPolicy,
  candidate: string,
): boolean {
  const absolute = normalize(path.resolve(policy.cwd, candidate))

  const insideCwd =
    absolute === policy.cwd || absolute.startsWith(policy.cwd + path.sep)
  if (!insideCwd) return false

  for (const dir of policy.dirs) {
    if (absolute === dir || absolute.startsWith(dir + path.sep)) return true
    if (dir.startsWith(absolute + path.sep)) return true
  }

  for (const file of policy.files) {
    if (file === absolute) return true
    if (file.startsWith(absolute + path.sep)) return true
  }

  return false
}

/** Relative, forward-slashed display form of an absolute path. */
export function toRelativeDisplayPath(policy: PathPolicy, candidate: string) {
  const relative = path.relative(policy.cwd, path.resolve(policy.cwd, candidate))
  return relative.split(path.sep).join('/')
}
