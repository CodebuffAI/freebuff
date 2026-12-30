/**
 * Strip XML-style <think> scaffolding from a model response.
 *
 * Handles:
 * - Paired tags: <think>...</think>
 * - Unclosed open tags: <think>... (truncated mid-thought)
 * - Orphan close tags: </think>
 *
 * Orphan closes show up with native-reasoning models (notably Kimi via
 * Alibaba/Infron): reasoning lands in `reasoning_content`, then content is
 * sometimes just `"</think> "`. Treating that as real text ends the agent
 * turn with no tool calls.
 */
export function stripThinkTags(text: string): string {
  return cutAtOpenThinkTag(removePairedThinkBlocks(text))
    .split(CLOSE_TAG)
    .join('')
    .trim()
}

const OPEN_TAG = '<think>'
const CLOSE_TAG = '</think>'

/**
 * `text.replace(/<think>[\s\S]*?<\/think>/g, '')`, in one pass.
 *
 * The regex is quadratic: at every `<think>` with no close after it, it scans
 * to the end of the text. The text is the model's, and a BYOK endpoint picks
 * every byte of it, so a response of nothing but `<think>` held the event loop
 * for 0.6 s at 128 KB and for minutes at a few MB (CPU time Bun cannot abort,
 * on a Cloud worker other users' runs share). Once one open has no close after
 * it, no later open does either, so the scan stops there.
 */
export function removePairedThinkBlocks(text: string): string {
  let out = ''
  let from = 0
  for (;;) {
    const open = text.indexOf(OPEN_TAG, from)
    if (open === -1) break
    const close = text.indexOf(CLOSE_TAG, open + OPEN_TAG.length)
    if (close === -1) break
    out += text.slice(from, open)
    from = close + CLOSE_TAG.length
  }
  return from === 0 ? text : out + text.slice(from)
}

/** `text.replace(/<think>[\s\S]*$/g, '')`: an open tag that never closes
 *  takes the rest of the text with it. */
export function cutAtOpenThinkTag(text: string): string {
  const open = text.indexOf(OPEN_TAG)
  return open === -1 ? text : text.slice(0, open)
}

/**
 * True when the response is non-empty but only think-tag scaffolding (no
 * other non-whitespace content). Such steps should continue rather than end
 * the turn.
 */
export function isThinkOnlyResponse(fullResponse: string): boolean {
  const trimmed = fullResponse.trim()
  if (trimmed.length === 0) {
    return false
  }
  return stripThinkTags(fullResponse).length === 0
}
