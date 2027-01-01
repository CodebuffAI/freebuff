import { existsSync } from 'fs'
import { dirname, isAbsolute, join, resolve } from 'path'

export type TreeSitterWasmCandidateInput = {
  envBinaryPath?: string | undefined
  argv0?: string | undefined
  execPath?: string | undefined
}

// Where to look for the sibling tree-sitter.wasm. We can't just use
// `dirname(process.execPath)`: at pre-init time inside a bun --compile
// binary on Windows, `process.execPath` returns the *bunfs* internal
// path (`B:\~BUN\root\<binary>.exe`) rather than the on-disk path of
// the .exe the user invoked. By the time main() runs it switches to
// the disk path, but pre-init has long since bailed out.
//
// Try several sources in order; the first whose sibling .wasm exists
// wins. FREEBUFF_BINARY_PATH (set by launchers, including ELF-loader
// launches where execPath is the loader) comes first when present.
// argv[0] is normally the path the binary was invoked with — always a
// real disk path, never bunfs. execPath is kept as a fallback for
// environments where argv[0] is something exotic.
export function treeSitterWasmCandidates({
  envBinaryPath,
  argv0,
  execPath,
}: TreeSitterWasmCandidateInput): string[] {
  return [envBinaryPath, argv0, execPath]
    .filter((p): p is string => typeof p === 'string' && p.length > 0)
    .map((p) => (isAbsolute(p) ? p : resolve(p)))
    .map((p) => join(dirname(p), 'tree-sitter.wasm'))
}

export function resolveTreeSitterWasmSibling(
  input: TreeSitterWasmCandidateInput & {
    exists?: (path: string) => boolean
  } = {},
): string | undefined {
  const exists = input.exists ?? existsSync
  return treeSitterWasmCandidates(input).find((p) => exists(p))
}
