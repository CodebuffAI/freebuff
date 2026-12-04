import { existsSync, statSync } from 'fs'
import path from 'path'

const LOADER_BASENAMES = new Set([
  'ld.so',
  'ld',
])

function isLoaderBasename(name: string): boolean {
  const lower = name.toLowerCase()
  if (LOADER_BASENAMES.has(lower)) return true
  // ld-linux*.so*, ld-musl*, etc.
  if (lower.startsWith('ld-linux')) return true
  if (lower.startsWith('ld-musl')) return true
  if (lower === 'ld64.so.2') return true // ppc64
  return false
}

export function isElfLoaderPath(p: string): boolean {
  if (!p) return false
  try {
    return isLoaderBasename(path.basename(p))
  } catch {
    return false
  }
}

const VALUE_OPTIONS = new Set([
  '--library-path',
  '-rpath',
  '--rpath',
  '-L',
  '--ld-library-path',
])

/**
 * Resolve the path to the compiled CLI bundle, even when the process was
 * started through an ELF loader (e.g. `ld.so --library-path ... bundle`).
 *
 * `process.execPath` points at the loader in that case, so callers that derive
 * asset locations (rg, tree-sitter.wasm) or re-exec the bundle must use this
 * instead.
 */
export function resolveBundlePath(): string {
  // Direct exec: argv[0] is the bundle and exists on disk.
  const first = process.argv[0]
  if (
    typeof first === 'string' &&
    first.length > 0 &&
    !isElfLoaderPath(first) &&
    existsSync(first)
  ) {
    try {
      if (statSync(first).isFile()) return path.resolve(first)
    } catch {
      // fall through
    }
  }

  // Loader case: walk argv to find the bundle (first existing file arg that
  // is not an option or its value).
  let skipNext = false
  for (let i = 1; i < process.argv.length; i++) {
    const arg = process.argv[i]
    if (skipNext) {
      skipNext = false
      continue
    }
    if (arg.startsWith('-')) {
      if (VALUE_OPTIONS.has(arg)) skipNext = true
      continue
    }
    if (typeof arg === 'string' && arg.length > 0 && existsSync(arg)) {
      try {
        if (statSync(arg).isFile() && !isElfLoaderPath(arg)) {
          return path.resolve(arg)
        }
      } catch {
        // fall through
      }
    }
  }

  // Fallback: keep previous behavior.
  return process.execPath
}

/**
 * Build the argv needed to re-exec the bundle through its loader, if any.
 * Returns { executable, args } where args end with the supplied trailing flags.
 */
export function bundleInvocation(trailingArgs: string[] = []): {
  executable: string
  args: string[]
} {
  const bundlePath = resolveBundlePath()
  const execPath = process.execPath

  if (!isElfLoaderPath(execPath)) {
    return { executable: bundlePath, args: [...trailingArgs] }
  }

  // Loader case: reuse the loader args that precede the bundle in argv.
  // Find the bundle's position in argv. In the direct-exec case it is
  // argv[0]; under a loader it is the first non-option file argument.
  let idx = -1
  if (
    typeof process.argv[0] === 'string' &&
    process.argv[0] &&
    !isElfLoaderPath(process.argv[0])
  ) {
    try {
      if (statSync(process.argv[0]).isFile()) idx = 0
    } catch {
      // fall through
    }
  }
  if (idx < 0) {
    let skipNext = false
    for (let i = 1; i < process.argv.length; i++) {
      const arg = process.argv[i]
      if (skipNext) {
        skipNext = false
        continue
      }
      if (arg.startsWith('-')) {
        if (VALUE_OPTIONS.has(arg)) skipNext = true
        continue
      }
      if (typeof arg === 'string' && arg && !isElfLoaderPath(arg)) {
        try {
          if (statSync(arg).isFile()) {
            idx = i
            break
          }
        } catch {
          // fall through
        }
      }
    }
  }
  const loaderArgs = idx > 0 ? process.argv.slice(1, idx) : []
  return {
    executable: execPath,
    args: [...loaderArgs, bundlePath, ...trailingArgs],
  }
}
