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

// Analytics shares the provider budget with Publish. Metered storage reads
// can also be deferred while the owner's usage check is waiting to run.
const deferredRead =
  /\/environments\/(?:preview|production)\/(?:analytics(?:\?|$)|storage\/)/

// The edge can deliver the API’s JSON 502 as a 503.
export function shouldRetrySitesGet(
  path: string,
  response: Response,
  delayMs: number,
) {
  if (![502, 503, 504].includes(response.status)) return false
  if (!deferredRead.test(path)) return true
  const seconds = Number(response.headers.get('retry-after'))
  return !Number.isFinite(seconds) || seconds * 1000 <= delayMs
}
