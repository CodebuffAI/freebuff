import { getCliAdRequestUserAgent } from './ad-client-identity'

/**
 * The `user-agent` header every CLI completions request carries.
 *
 * Lowercase on purpose. The SDK lowercases the provider's own headers before
 * spreading this object over them (`withCodebuffRequestHeaders` in
 * `sdk/src/impl/model-provider.ts`), so `user-agent` replaces the AI SDK token.
 * A title-case `User-Agent` survives as a second value instead, and the backend
 * reads the first token, sees `ai-sdk`, and refuses the request with
 * `403 third_party_client_warning`.
 */
export function completionsUserAgentHeader(): Record<string, string> {
  return { 'user-agent': getCliAdRequestUserAgent() }
}
