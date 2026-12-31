import { setTimeout as delay } from 'node:timers/promises'

// Existing sites keep their original platform domain on redeploy. Never
// follow redirects into a custom domain or use the authenticated Sites client.
const PLATFORM_ROOT =
  /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.freebuff\.(?:site|page)\/?$/

export function nextRootRequest(
  url: string,
  signal: AbortSignal,
): [string, RequestInit] | null {
  if (!PLATFORM_ROOT.test(url)) return null
  return [
    url,
    {
      method: 'GET',
      redirect: 'manual',
      credentials: 'omit',
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
    },
  ]
}

type NextRootResult =
  | { failure: 500 | 502 }
  | { observed: '2xx' | '3xx' | '404' | 'other' | 'inconclusive' }

/**
 * Next.js can return HTTP 500 without throwing a Worker exception. Count
 * that separately from the dispatcher's exact 502. A change of status or
 * an inconclusive check leaves the deployment result alone. Report the
 * final observation separately so a timeout never looks like a 2xx.
 */
export async function checkNextRoot(
  url: string,
  signal: AbortSignal,
  fetchRoot: (url: string, init: RequestInit) => Promise<Response> = fetch,
  wait: (ms: number, signal: AbortSignal) => Promise<void> = (ms, signal) =>
    delay(ms, undefined, { signal }),
): Promise<NextRootResult> {
  try {
    // Allow for propagation. A healthy site costs one GET, without a
    // Cloudflare management API call.
    let failure: 500 | 502 | undefined
    for (const ms of [0, 2000, 5000]) {
      if (ms) await wait(ms, signal)
      signal.throwIfAborted()
      const request = nextRootRequest(url, signal)
      if (!request) return { observed: 'inconclusive' }
      const response = await fetchRoot(...request)
      const { status } = response
      if (
        (failure !== undefined && status !== failure) ||
        (status !== 500 && status !== 502)
      ) {
        await response.body?.cancel()
        if (status >= 200 && status < 300) return { observed: '2xx' }
        if (status >= 300 && status < 400) return { observed: '3xx' }
        return { observed: status === 404 ? '404' : 'other' }
      }
      if (status === 500) {
        // An application error page may contain sensitive diagnostics.
        await response.body?.cancel()
      } else {
        if (
          response.headers.get('content-length') !== '16' ||
          response.headers.has('content-encoding') ||
          !response.headers.get('content-type')?.startsWith('text/plain')
        ) {
          await response.body?.cancel()
          return { observed: 'other' }
        }
        if ((await response.text()) !== 'Site unavailable') return { observed: 'other' }
      }
      failure = status
    }
    if (failure) return { failure }
  } catch {
    signal.throwIfAborted()
  }
  return { observed: 'inconclusive' }
}
