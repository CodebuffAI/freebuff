import type {
  Message,
  UserMessage,
} from '@codebuff/common/types/messages/codebuff-message'

// Separate from tool results so a screenshot cannot evict the user's prompt.
// Like tool-images.ts, trim in batches to avoid invalidating the prompt cache
// on every upload. Base64 characters are bytes in the outgoing JSON.
const MAX_USER_IMAGE_CHARS = 16_000_000
const KEPT_USER_IMAGE_CHARS = 8_000_000

function imageChars(part: UserMessage['content'][number]): number {
  if (
    part.type !== 'image' &&
    !(part.type === 'file' && part.mediaType?.startsWith('image/'))
  )
    return 0
  const data = part.type === 'image' ? part.image : part.data
  if (typeof data === 'string')
    return /^https?:\/\//i.test(data) ? 0 : data.length
  if (data instanceof URL)
    return data.protocol === 'data:' ? data.href.length : 0
  return data?.byteLength ? 4 * Math.ceil(data.byteLength / 3) : 0
}

function userImageChars(message: Message): number {
  if (message.role !== 'user' || !Array.isArray(message.content)) return 0
  return message.content.reduce((sum, part) => sum + imageChars(part), 0)
}

/**
 * Reserve space for the incoming prompt without ever editing it. Keep whole
 * groups of photos, newest first. A text follow-up can still refer to the
 * latest group even when that group alone exceeds the smaller trim target.
 * Only the model history changes. The chat's original uploads stay intact.
 */
export function capUserImageHistory(
  history: Message[],
  incoming: Message[],
): Message[] {
  let chars = incoming.reduce(
    (sum, message) => sum + userImageChars(message),
    0,
  )
  let firstKept = history.length
  for (let i = history.length - 1; i >= 0; i--) {
    const size = userImageChars(history[i]!)
    if (!size) continue
    const newest = chars === 0
    chars += size
    if (chars > MAX_USER_IMAGE_CHARS) break
    if (newest || chars <= KEPT_USER_IMAGE_CHARS) firstKept = i
  }
  if (chars <= MAX_USER_IMAGE_CHARS) return history

  let out: Message[] | undefined
  for (let i = 0; i < firstKept; i++) {
    const message = history[i]!
    if (message.role !== 'user' || !userImageChars(message)) continue
    out ??= history.slice()
    out[i] = {
      ...message,
      content: message.content.map((part) =>
        imageChars(part)
          ? { type: 'text', text: '[Earlier image omitted from context]' }
          : part,
      ),
    }
  }
  return out ?? history
}
