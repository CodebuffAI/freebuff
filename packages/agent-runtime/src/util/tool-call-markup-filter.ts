/**
 * Filters tool-call control markup emitted by models that do not use the
 * <codebuff_tool_call> format. This is display/history cleanup only: these
 * blocks are not executed as tool calls.
 */

const XML_PREFIXES = ['', 'antml:']
const BLOCK_TAG_NAMES = [
  'tool_calls',
  'tool calls',
  'tool_call',
  'tool call',
  'function_calls',
  'function calls',
  'function_call',
  'function call',
]

const BLOCK_OPEN_TAGS = XML_PREFIXES.flatMap((prefix) =>
  BLOCK_TAG_NAMES.map((name) => `<${prefix}${name}>`),
)
const BLOCK_CLOSE_TAGS = XML_PREFIXES.flatMap((prefix) =>
  BLOCK_TAG_NAMES.map((name) => `</${prefix}${name}>`),
)
const STRAY_CONTROL_CLOSE_TAGS = [
  ...BLOCK_CLOSE_TAGS,
  ...XML_PREFIXES.flatMap((prefix) => [
    `</${prefix}parameter>`,
    `</${prefix}invoke>`,
  ]),
  // Control markers seen in issue #952/#953.
  '</\uFF5C\uFF5Cparameter>',
  '</\uFF5C\uFF5Cinvoke>',
  '</\uFF5C\uFF5Ctool_calls>',
]

export type ToolCallMarkupFilterState = {
  /** Text held back because it may be the start of a control tag. */
  buffer: string
  /** Whether we are suppressing a foreign tool-call block. */
  insideBlock: boolean
}

export function createToolCallMarkupFilterState(): ToolCallMarkupFilterState {
  return { buffer: '', insideBlock: false }
}

/**
 * Removes leaked foreign tool-call XML from a streamed text chunk.
 * Set final to true on the last call to drop buffered partial tags and
 * unterminated blocks.
 */
export function filterToolCallMarkup(
  chunk: string,
  state: ToolCallMarkupFilterState,
  final = false,
): string {
  let text = state.buffer + chunk
  state.buffer = ''
  let output = ''

  while (text.length > 0) {
    if (state.insideBlock) {
      const close = findEarliestTag(text, BLOCK_CLOSE_TAGS)
      if (close) {
        text = text.slice(close.index + close.tag.length)
        state.insideBlock = false
        continue
      }

      if (final) {
        text = ''
        break
      }

      const partial = findLongestPartialSuffix(text, BLOCK_CLOSE_TAGS)
      state.buffer = partial > 0 ? text.slice(-partial) : ''
      text = ''
      break
    }

    const open = findEarliestTag(text, BLOCK_OPEN_TAGS)
    const strayClose = findEarliestTag(text, STRAY_CONTROL_CLOSE_TAGS)
    const next =
      open && (!strayClose || open.index <= strayClose.index)
        ? ({ kind: 'open', ...open } as const)
        : strayClose
          ? ({ kind: 'close', ...strayClose } as const)
          : null

    if (next) {
      output += text.slice(0, next.index)
      text = text.slice(next.index + next.tag.length)
      if (next.kind === 'open') {
        state.insideBlock = true
      }
      continue
    }

    const partial = findLongestPartialSuffix(text, [
      ...BLOCK_OPEN_TAGS,
      ...STRAY_CONTROL_CLOSE_TAGS,
    ])
    if (partial > 0) {
      output += text.slice(0, -partial)
      if (!final) {
        state.buffer = text.slice(-partial)
      }
    } else {
      output += text
    }
    text = ''
  }

  return output
}

function findEarliestTag(
  text: string,
  tags: readonly string[],
): { index: number; tag: string } | null {
  let found: { index: number; tag: string } | null = null
  for (const tag of tags) {
    const index = text.indexOf(tag)
    if (index === -1) continue
    if (
      !found ||
      index < found.index ||
      (index === found.index && tag.length > found.tag.length)
    ) {
      found = { index, tag }
    }
  }
  return found
}

function findLongestPartialSuffix(
  text: string,
  tags: readonly string[],
): number {
  let longest = 0
  for (const tag of tags) {
    const maxOverlap = Math.min(text.length, tag.length - 1)
    for (let length = maxOverlap; length > longest; length--) {
      if (text.endsWith(tag.slice(0, length))) {
        longest = length
        break
      }
    }
  }
  return longest
}
