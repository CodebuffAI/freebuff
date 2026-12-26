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
  /**
   * Text held back from a stray closing control tag onward. A run of stray
   * closing tags is only dropped when it ends the reply or directly follows a
   * removed block, so text the user asked for (for example an example of the
   * XML format) is never deleted.
   */
  pendingStray: string
}

export function createToolCallMarkupFilterState(): ToolCallMarkupFilterState {
  return { buffer: '', insideBlock: false, pendingStray: '' }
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
  if (state.pendingStray) {
    text = state.pendingStray + text
    state.pendingStray = ''
  }
  let output = ''

  while (text.length > 0) {
    if (state.insideBlock) {
      const close = findEarliestTag(text, BLOCK_CLOSE_TAGS)
      if (close) {
        text = text.slice(close.index + close.tag.length)
        state.insideBlock = false
        // A leaked reply usually continues with stray closing tags right
        // after the block, so drop that run too.
        const run = scanStrayRun(text)
        if (run.tags > 0 && !run.partial && run.end < text.length) {
          text = text.slice(run.end)
        }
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

    if (strayClose && (!open || strayClose.index < open.index)) {
      output += text.slice(0, strayClose.index)
      const rest = text.slice(strayClose.index)
      const run = scanStrayRun(rest)
      const atEnd = run.partial || run.end >= rest.length

      if (run.tags > 0 && atEnd) {
        if (final) {
          // The reply ends inside the run: this is the leaked trailing
          // markup, so drop all of it.
          text = ''
        } else {
          state.pendingStray = rest
          text = ''
        }
        break
      }

      // Real text follows the run, so it is part of the answer: keep it.
      output += rest.slice(0, run.end)
      text = rest.slice(run.end)
      continue
    }

    if (open) {
      output += text.slice(0, open.index)
      text = text.slice(open.index + open.tag.length)
      state.insideBlock = true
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

/**
 * Walks a run of stray closing control tags, each of which may be preceded by
 * whitespace. Returns where the run ends and whether the text ran out (or
 * ended in a partial tag) instead of reaching other content.
 */
function scanStrayRun(
  text: string,
): { tags: number; end: number; partial: boolean } {
  let pos = 0
  let tags = 0
  while (true) {
    let afterWhitespace = pos
    while (afterWhitespace < text.length && /\s/.test(text[afterWhitespace]!)) {
      afterWhitespace++
    }

    const tag = findTagAt(text, afterWhitespace, STRAY_CONTROL_CLOSE_TAGS)
    if (tag) {
      tags++
      pos = afterWhitespace + tag.length
      continue
    }

    if (
      afterWhitespace >= text.length ||
      isPartialTagAt(text, afterWhitespace, STRAY_CONTROL_CLOSE_TAGS)
    ) {
      return { tags, end: pos, partial: true }
    }

    return { tags, end: pos, partial: false }
  }
}

function findTagAt(
  text: string,
  index: number,
  tags: readonly string[],
): string | null {
  let found: string | null = null
  for (const tag of tags) {
    if (!text.startsWith(tag, index)) continue
    if (!found || tag.length > found.length) {
      found = tag
    }
  }
  return found
}

function isPartialTagAt(
  text: string,
  index: number,
  tags: readonly string[],
): boolean {
  const rest = text.slice(index)
  if (rest.length === 0) return false
  return tags.some((tag) => tag.length > rest.length && tag.startsWith(rest))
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
