import * as path from 'node:path'

import micromatch from 'micromatch'

import { listProjectFiles } from './list-project-files'

import type { CodebuffToolOutput } from '@codebuff/common/tools/list'
import type { CodebuffFileSystem } from '@codebuff/common/types/filesystem'

/**
 * The paths returned when the call sets no `max_results`: about what the
 * 10,000-file walk could ever return. ripgrep lists far more, and a result
 * past a host's transport limit (24 MB on Desktop) fails the whole call.
 */
const DEFAULT_MAX_RESULTS = 10_000

export async function glob(params: {
  pattern: string
  projectPath: string
  cwd?: string
  maxResults?: number
  fs: CodebuffFileSystem
  /**
   * List the project with the bundled ripgrep, which reads the disk directly
   * and has no file cap. Only for `fs` that is the real local disk: a host's
   * injected or fenced filesystem leaves this off and gets the capped walk.
   */
  useRipgrep?: boolean
  /** Cancels the ripgrep listing, such as on a user interrupt. */
  signal?: AbortSignal
}): Promise<CodebuffToolOutput<'glob'>> {
  const {
    pattern,
    projectPath,
    cwd,
    maxResults = DEFAULT_MAX_RESULTS,
    fs,
    useRipgrep,
    signal,
  } = params

  try {
    // Listing paths are project-relative and use '/' on every platform.
    const normalizedCwd = cwd
      ? path.normalize(cwd).split(path.sep).join('/').replace(/\/$/, '')
      : undefined
    const inCwd = (filePath: string) => {
      if (!normalizedCwd || normalizedCwd === '.') return true
      return (
        filePath === normalizedCwd || filePath.startsWith(`${normalizedCwd}/`)
      )
    }
    const listing = await listProjectFiles({
      projectRoot: projectPath,
      fs,
      useRipgrep,
      signal,
      select: (files) => micromatch(files.filter(inCwd), pattern),
    })
    const allMatchingFiles = listing.files
    const matchingFiles = allMatchingFiles.slice(0, maxResults)
    const resultsCapped = matchingFiles.length < allMatchingFiles.length

    return [
      {
        type: 'json',
        value: {
          files: matchingFiles,
          count: allMatchingFiles.length,
          message:
            `Found ${allMatchingFiles.length} file(s) matching pattern "${pattern}"${cwd ? ` in directory "${cwd}"` : ''}` +
            (resultsCapped
              ? `. Showing the first ${matchingFiles.length}; narrow the pattern or set cwd to see the rest.`
              : '') +
            // A partial scan must not read as proof the files don't exist.
            (listing.scanLimit
              ? `. Warning: the project scan hit its ${listing.scanLimit}, so some directories were not searched and this result may be incomplete. Narrow the search with cwd, or use run_terminal_command (find/dir) to check.`
              : ''),
        },
      },
    ]
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    return [
      {
        type: 'json',
        value: {
          errorMessage: `Failed to search for files: ${errorMessage}`,
        },
      },
    ]
  }
}
