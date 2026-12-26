/**
 * Windows drive roots and `fs.realpath` disagree: Bun (and Node) can return the
 * drive-relative form `"C:"` for `realpath("C:\\")`. `path.isAbsolute("C:")` is
 * `false`, so any later `path.resolve("C:", ...)` resolves against the process
 * cwd instead of the drive root. Projects rooted at a drive (`C:\`, `D:\`) then
 * look like a different folder on every lookup: the project registry misses,
 * device tools fail with "Open the enrolled project first", and an app update
 * that re-resolves the folder can register a replacement project and orphan the
 * existing cloud project and its chats.
 *
 * Normalize every realpath result (and every drive-only path used as a root or
 * cache key) with `normalizeWindowsDriveRoot` on Windows.
 */
export function normalizeWindowsDriveRoot(path: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== 'win32') return path
  return /^[a-zA-Z]:$/.test(path) ? `${path}\\` : path
}

/**
 * `fs.promises.realpath` + `normalizeWindowsDriveRoot`, for call sites that hold
 * a realpath result as a project root. Inject the realpath function so tests do
 * not touch the filesystem.
 */
export async function realpathNormalized(
  realpath: (path: string) => Promise<string>,
  path: string,
  platform: NodeJS.Platform = process.platform,
): Promise<string> {
  return normalizeWindowsDriveRoot(await realpath(path), platform)
}
