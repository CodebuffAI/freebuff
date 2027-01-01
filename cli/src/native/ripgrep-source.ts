import type { CliEnv } from '../types/env'

export type RipgrepSource =
  | { kind: 'bundled' }
  | { kind: 'env'; path: string }
  | { kind: 'extract'; binaryDir: string }

/**
 * Decide where ripgrep comes from. Dev mode always uses the SDK's bundled
 * ripgrep, even when CODEBUFF_RG_PATH is set. Only compiled-binary mode may
 * prefer an explicit launcher-provided CODEBUFF_RG_PATH; otherwise it
 * extracts the embedded binary next to the resolved binary directory.
 */
export const resolveRipgrepSource = (
  env: Pick<CliEnv, 'CODEBUFF_IS_BINARY' | 'CODEBUFF_RG_PATH'>,
  binaryDir: string,
): RipgrepSource => {
  if (!env.CODEBUFF_IS_BINARY) {
    return { kind: 'bundled' }
  }
  if (env.CODEBUFF_RG_PATH) {
    return { kind: 'env', path: env.CODEBUFF_RG_PATH }
  }
  return { kind: 'extract', binaryDir }
}
