/**
 * A Cloud route's refusal as its sentence: a code like `service_overloaded` comes with its
 * sentence in `message`, otherwise `error` is the sentence. Undefined when the body has neither.
 * The hosted workspace (freebuff/web workspace/client.ts) reads it here; any client of Cloud's
 * routes can, so a code never reaches the user as its own text.
 */
export function cloudRefusalText(data: unknown): string | undefined {
  const body = data as { error?: unknown; message?: unknown } | null
  if (typeof body?.error !== 'string') return undefined
  return typeof body.message === 'string' && /^[a-z]+(?:_[a-z]+)+$/.test(body.error)
    ? body.message
    : body.error
}
