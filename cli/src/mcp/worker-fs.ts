import type { CodebuffFileSystem } from '@codebuff/common/types/filesystem'

import { isDirectoryAllowed, isPathAllowed, toRelativeDisplayPath } from './worker-policy'

import type { PathPolicy } from './worker-policy'

export type GuardedFileSystem = {
  fs: CodebuffFileSystem
  /** Recorded, human-readable policy denials. A denial also throws, so the
   *  write never happens. */
  violations: string[]
}

/**
 * Wraps the filesystem the SDK's file-editing tools write through
 * (`write_file`, `str_replace`, `apply_patch`) so mutations outside the
 * worker's `target_files` are refused. Reads are unrestricted.
 */
export function createGuardedFileSystem(params: {
  fs: CodebuffFileSystem
  policy: PathPolicy
}): GuardedFileSystem {
  const { fs, policy } = params
  const violations: string[] = []

  const deny = (operation: string, target: string): never => {
    const message = `${operation} refused: ${toRelativeDisplayPath(policy, target)} is not in target_files`
    violations.push(message)
    throw new Error(message)
  }

  const guarded: CodebuffFileSystem = {
    readFile: fs.readFile.bind(fs) as CodebuffFileSystem['readFile'],
    readdir: fs.readdir.bind(fs) as CodebuffFileSystem['readdir'],
    stat: fs.stat.bind(fs) as CodebuffFileSystem['stat'],
    writeFile: (async (...args: unknown[]) => {
      const target = String(args[0])
      if (!isPathAllowed(policy, target)) deny('write', target)
      return (fs.writeFile as unknown as (...a: unknown[]) => Promise<void>)(
        ...args,
      )
    }) as CodebuffFileSystem['writeFile'],
    unlink: (async (target: unknown) => {
      if (!isPathAllowed(policy, String(target))) {
        deny('delete', String(target))
      }
      return (fs.unlink as unknown as (p: unknown) => Promise<void>)(target)
    }) as CodebuffFileSystem['unlink'],
    mkdir: (async (target: unknown, options?: unknown) => {
      if (!isDirectoryAllowed(policy, String(target))) {
        deny('mkdir', String(target))
      }
      return (fs.mkdir as unknown as (
        p: unknown,
        o?: unknown,
      ) => Promise<unknown>)(target, options)
    }) as CodebuffFileSystem['mkdir'],
  }

  return { fs: guarded, violations }
}
