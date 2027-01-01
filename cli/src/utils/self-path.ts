/**
 * Resolving our own binary path when launched through an ELF loader
 * (Termux musl bundle: `ld-musl --library-path <dir> freebuff`, or a
 * manual glibc-runner launch). Then process.execPath is the *loader*,
 * argv[0] is "bun", and every execPath-derived lookup breaks: the
 * terminal broker respawns the loader without the binary, ripgrep
 * extracts next to the loader, tree-sitter.wasm sibling lookup misses
 * (upstream issue 1688).
 *
 * For the android loader launch, the launcher passes FREEBUFF_BINARY_PATH
 * with FREEBUFF_LOADER_PATH + FREEBUFF_LIBRARY_PATH so the broker can respawn
 * through the same loader. Manual loader launches can set the same vars
 * themselves; without them behaviour is unchanged.
 */

import { existsSync } from 'fs'
import path from 'path'

import { getCliEnv } from './env'

export type SelfPathEnv = {
  FREEBUFF_BINARY_PATH?: string | undefined
  FREEBUFF_LOADER_PATH?: string | undefined
  FREEBUFF_LIBRARY_PATH?: string | undefined
}

export const resolveBinaryPath = (
  env: SelfPathEnv = getCliEnv(),
  execPath: string = process.execPath,
): string => {
  const fromEnv = env.FREEBUFF_BINARY_PATH
  if (fromEnv && path.isAbsolute(fromEnv) && existsSync(fromEnv)) {
    return fromEnv
  }
  return execPath
}

export const resolveBinaryDir = (
  env: SelfPathEnv = getCliEnv(),
  execPath: string = process.execPath,
): string => path.dirname(resolveBinaryPath(env, execPath))

/** How to respawn ourselves (terminal broker) under a loader launch. */
export const selfInvocation = (
  args: string[],
  env: SelfPathEnv = getCliEnv(),
  execPath: string = process.execPath,
): { executable: string; args: string[] } => {
  const binaryPath = resolveBinaryPath(env, execPath)
  const loader = env.FREEBUFF_LOADER_PATH
  if (
    loader &&
    path.isAbsolute(loader) &&
    existsSync(loader) &&
    binaryPath !== execPath
  ) {
    const libraryPath = env.FREEBUFF_LIBRARY_PATH
    return {
      executable: loader,
      args: [
        ...(libraryPath ? ['--library-path', libraryPath] : []),
        binaryPath,
        ...args,
      ],
    }
  }
  return { executable: binaryPath, args }
}
