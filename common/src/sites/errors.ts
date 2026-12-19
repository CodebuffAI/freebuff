export class SitesClientError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    /** The server's own error code, when it sent one. */
    public serverCode?: string,
    /** From the server's Retry-After header. */
    public retryAfterMs?: number,
  ) {
    super(message)
  }
}

// The API's JSON 502 travels through the edge as a 503. Repeating a throttled
// Analytics read during its cooldown spends the same budget Publish needs.
export function shouldRetrySitesGet(
  path: string,
  response: Response,
  delayMs: number,
) {
  if (![502, 503, 504].includes(response.status)) return false
  if (!/\/environments\/(?:preview|production)\/analytics(?:\?|$)/.test(path))
    return true
  const seconds = Number(response.headers.get('retry-after'))
  return !Number.isFinite(seconds) || seconds * 1000 <= delayMs
}
