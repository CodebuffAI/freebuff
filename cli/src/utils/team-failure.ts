/**
 * Data-driven classification of teammate failures.
 *
 * Rules are ordered: the first matching pattern wins. Only `transient`
 * failures are retried automatically by the team store; the others need the
 * user (auth), a new session (session_ended), a different model, or a wait.
 */

export type TeamFailureKind =
  | 'session_ended'
  | 'auth'
  | 'quota'
  | 'model_unavailable'
  | 'transient'
  | 'unknown'

type TeamFailureRule = {
  kind: TeamFailureKind
  pattern: RegExp
  /** Safe to retry automatically: the same request can succeed again. */
  retryable: boolean
}

export const TEAM_FAILURE_RULES: readonly TeamFailureRule[] = [
  {
    kind: 'session_ended',
    pattern:
      /session ended|session_expired|session_superseded|start a new session/i,
    retryable: false,
  },
  {
    kind: 'auth',
    pattern: /not authenticated|unauthorized|invalid api key|\b401\b/i,
    retryable: false,
  },
  {
    kind: 'quota',
    pattern:
      /credit|quota|limit reached|rate limit|\b429\b|too many requests/i,
    retryable: false,
  },
  {
    kind: 'model_unavailable',
    pattern: /model_unavailable|model unavailable|withdrawn|no longer available/i,
    retryable: false,
  },
  {
    kind: 'transient',
    pattern:
      /timed? ?out|timeout|econnreset|econnrefused|fetch failed|network|socket hang up|temporarily unavailable|\b50[0234]\b|stream interrupted|connection (closed|lost)/i,
    retryable: true,
  },
]

export function classifyTeamFailure(message: string): {
  kind: TeamFailureKind
  retryable: boolean
} {
  for (const rule of TEAM_FAILURE_RULES) {
    if (rule.pattern.test(message)) {
      return { kind: rule.kind, retryable: rule.retryable }
    }
  }
  return { kind: 'unknown', retryable: false }
}
