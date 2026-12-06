import { createRequire } from 'module'

export type NativeParsePartialToolInput = (
  text: string,
) => Record<string, unknown> | null

/**
 * The optional native port of `parsePartialToolInput`
 * (common/native/partial-tool-input). `null` unless the crate has been built
 * and its artifact placed next to it; every other environment — tests, CI,
 * published packages — keeps using the TypeScript implementation.
 */
export function loadNativeParsePartialToolInput(): NativeParsePartialToolInput | null {
  if (process.env.FAST_ANYTHING_DISABLE) return null

  try {
    const require = createRequire(import.meta.url)
    const artifact = require('../../native/partial-tool-input/partial_tool_input.node')
    return typeof artifact?.parsePartialToolInput === 'function'
      ? (artifact.parsePartialToolInput as NativeParsePartialToolInput)
      : null
  } catch {
    return null
  }
}
