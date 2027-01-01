import { describe, expect, test } from 'bun:test'

import {
  classifyTeamFailure,
  TEAM_FAILURE_RULES,
  type TeamFailureKind,
} from '../team-failure'

describe('classifyTeamFailure', () => {
  test('classifies the known failure families from the data table', () => {
    const cases: Array<[string, TeamFailureKind, boolean]> = [
      [
        'Your session ended before this request started. Send your message again to start a new one.',
        'session_ended',
        false,
      ],
      ['Not authenticated. Log in to Freebuff.', 'auth', false],
      ['This Freebuff session has ended. Start a new session to try again.', 'session_ended', false],
      ['429 Too Many Requests', 'quota', false],
      ['You reached your credit limit', 'quota', false],
      ['model_unavailable: this model was withdrawn', 'model_unavailable', false],
      ['fetch failed: ECONNRESET', 'transient', true],
      ['The stream interrupted before completion', 'transient', true],
      ['502 Bad Gateway', 'transient', true],
      ['something completely unexpected', 'unknown', false],
    ]
    for (const [message, kind, retryable] of cases) {
      expect(classifyTeamFailure(message)).toEqual({ kind, retryable })
    }
  })

  test('only transient failures are retryable', () => {
    for (const rule of TEAM_FAILURE_RULES) {
      expect(rule.retryable).toBe(rule.kind === 'transient')
    }
  })
})
