import {
  FREEBUFF_BASE3_FAST_WORKER_AGENT_ID,
  FREEBUFF_REVIEWER_AGENT_ID_BY_MODEL,
  FREE_MODE_AGENT_MODELS,
  isFreeModeAllowedAgentModel,
} from '@codebuff/common/constants/free-agents'
import {
  FREEBUFF_DEEPSEEK_V4_FLASH_FAST_MODEL_ID,
  FREEBUFF_DEEPSEEK_V4_FLASH_MODEL_ID,
} from '@codebuff/common/constants/freebuff-models'
import { describe, expect, test } from 'bun:test'

import { createBase3CliRoot } from '../base3'
import {
  buildFreeTeamGuidance,
  formatFreeTeamRoles,
  getFreeTeamAgents,
} from '../base3-team'

describe('free-only automatic team', () => {
  test('every offered agent is free for its bundled model or programmatic', () => {
    const models = [
      FREEBUFF_DEEPSEEK_V4_FLASH_MODEL_ID,
      FREEBUFF_DEEPSEEK_V4_FLASH_FAST_MODEL_ID,
    ]
    for (const model of models) {
      for (const agent of getFreeTeamAgents({ model })) {
        if (agent.id === 'code-searcher') continue // programmatic, no model call
        // Every offered agent has a non-empty free-mode allowlist entry, and
        // the session-model roles match this session's model.
        expect(FREE_MODE_AGENT_MODELS[agent.id]?.size ?? 0).toBeGreaterThan(0)
        if (
          agent.id === FREEBUFF_BASE3_FAST_WORKER_AGENT_ID ||
          agent.id === FREEBUFF_REVIEWER_AGENT_ID_BY_MODEL[model]
        ) {
          expect(isFreeModeAllowedAgentModel(agent.id, model)).toBe(true)
        }
      }
    }
  })

  test('offers the editing worker only on the fast model it is allowlisted for', () => {
    const fast = getFreeTeamAgents({
      model: FREEBUFF_DEEPSEEK_V4_FLASH_FAST_MODEL_ID,
    })
    const regular = getFreeTeamAgents({
      model: FREEBUFF_DEEPSEEK_V4_FLASH_MODEL_ID,
    })
    expect(fast.map((a) => a.id)).toContain(FREEBUFF_BASE3_FAST_WORKER_AGENT_ID)
    expect(regular.map((a) => a.id)).not.toContain(
      FREEBUFF_BASE3_FAST_WORKER_AGENT_ID,
    )
  })

  test('picks the reviewer of the session model, including catalog models', () => {
    const reviewer =
      FREEBUFF_REVIEWER_AGENT_ID_BY_MODEL[FREEBUFF_DEEPSEEK_V4_FLASH_MODEL_ID]
    const agents = getFreeTeamAgents({
      model: 'fbm1.opaque-handle',
      compiledModelId: FREEBUFF_DEEPSEEK_V4_FLASH_MODEL_ID,
    })
    expect(agents.map((a) => a.id)).toContain(reviewer)
  })

  test('the guidance is built from the offered roles only', () => {
    const agents = getFreeTeamAgents({
      model: FREEBUFF_DEEPSEEK_V4_FLASH_MODEL_ID,
    })
    const guidance = buildFreeTeamGuidance(agents)
    expect(guidance).toContain(formatFreeTeamRoles(agents))
    expect(guidance).toContain('Detect complex requests yourself')
    expect(guidance).toContain('Failure sweep')
    expect(guidance).toContain('start the team in ONE `spawn_agents` call')
    for (const agent of agents) {
      expect(guidance).toContain(agent.id)
    }
    // No editing worker on this model, so the guidance says to edit yourself.
    expect(guidance).not.toContain(FREEBUFF_BASE3_FAST_WORKER_AGENT_ID)
    expect(guidance).toContain('Make code edits yourself')
  })

  test('the CLI root exposes spawn_agents with the same free roles only when team is enabled', () => {
    const plain = createBase3CliRoot({
      model: FREEBUFF_DEEPSEEK_V4_FLASH_FAST_MODEL_ID,
      isFreebuff: true,
    })
    expect(plain.toolNames).not.toContain('spawn_agents')
    expect(plain.spawnableAgents).toBeUndefined()
    expect(plain.systemPrompt).not.toContain('# Team mode (automatic)')

    const root = createBase3CliRoot({
      model: FREEBUFF_DEEPSEEK_V4_FLASH_FAST_MODEL_ID,
      isFreebuff: true,
      team: true,
    })
    const agents = getFreeTeamAgents({
      model: FREEBUFF_DEEPSEEK_V4_FLASH_FAST_MODEL_ID,
    })
    expect(root.toolNames).toContain('spawn_agents')
    expect(root.spawnableAgents).toEqual(agents.map((a) => a.id))
    expect(root.systemPrompt).toContain('# Team mode (automatic)')
    expect(root.systemPrompt).toContain(FREEBUFF_BASE3_FAST_WORKER_AGENT_ID)
  })

  test('team stays off for default, non-free, eval and withheld-tool roots', () => {
    for (const root of [
      createBase3CliRoot({
        model: FREEBUFF_DEEPSEEK_V4_FLASH_MODEL_ID,
        isFreebuff: true,
      }),
      createBase3CliRoot({
        model: FREEBUFF_DEEPSEEK_V4_FLASH_MODEL_ID,
        isFreebuff: false,
        team: true,
      }),
      createBase3CliRoot({
        model: FREEBUFF_DEEPSEEK_V4_FLASH_MODEL_ID,
        isFreebuff: true,
        noAskUser: true,
        team: true,
      }),
      createBase3CliRoot({
        model: FREEBUFF_DEEPSEEK_V4_FLASH_MODEL_ID,
        isFreebuff: true,
        noWeb: true,
        team: true,
      }),
    ]) {
      expect(root.toolNames).not.toContain('spawn_agents')
      expect(root.spawnableAgents).toBeUndefined()
      expect(root.systemPrompt).not.toContain('# Team mode (automatic)')
    }
  })
})
