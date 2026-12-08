import { suggestFollowupsParams } from '@codebuff/common/tools/params/tool-v2/suggest-followups'
import { isFreebuffLimitedOfferModelId } from '@codebuff/common/constants/freebuff-models'
import {
  FREEBUFF_CLI_BASE3_AGENT_ID_BY_MODEL,
  hasFreebuffRootSystemPromptOpening,
} from '@codebuff/common/constants/free-agents'
import {
  compactionPolicyForModel,
  LEAN_COMPACTION_POLICY,
} from '@codebuff/common/constants/compaction-policy'
import { TURN_ENDING_RULE } from '@codebuff/common/constants/turn-ending-rule-v2'
import { BASE3_WRITING_TURN_PROMPT } from '@codebuff/common/constants/base3-step-prompt-v2'
import {
  TURN_ENDING_NOTE_WITH_WRITING_REMINDER,
  withSystemReminderTags,
} from '@codebuff/common/util/system-reminder'
import {
  FREEBUFF_MUSE_SPARK_13_CONTRIBUTOR_MODEL_ID,
  FREEBUFF_SOLAR_MINI_4_MODEL_ID,
  FREEBUFF_SOLAR_PRO_4_MODEL_ID,
  SUPPORTED_FREEBUFF_MODELS,
} from '@codebuff/common/constants/freebuff-models'
import {
  agentChecksGuidance,
  WORKSPACE_QUESTION_GUIDANCE,
} from '@codebuff/common/constants/agent-work-style-v2'
import { describe, test, expect } from 'bun:test'

import {
  createBase3,
  createBase3CliRoot,
} from '../base3-v2'
import { OPUS_MODEL } from '../constants-v2'
import { PLACEHOLDER } from '../types/secret-agent-definition'


describe('a lean compaction policy', () => {
  const { lean: _, ...runtimePolicy } = LEAN_COMPACTION_POLICY
  const lean = createBase3('anthropic/claude-haiku-5.5', {
    compaction: LEAN_COMPACTION_POLICY,
  })
  const plain = createBase3('anthropic/claude-haiku-5.5', {
    compaction: runtimePolicy,
  })

  test('adds the context-budget section, naming where compaction fires', () => {
    expect(lean.systemPrompt).toContain('# Context budget')
    expect(lean.systemPrompt).toContain('past ~88k tokens')
    expect(plain.systemPrompt).not.toContain('# Context budget')
  })

  test('keeps `lean` out of compactContext, whose schema is strict', () => {
    expect(lean.compactContext).toEqual(runtimePolicy)
  })
})

describe('working in batches', () => {
  const FLASH = 'deepseek/deepseek-v4-flash'
  const SECTION = '# Work in batches'

  test('a root gets the section and its reminder only when it asks', () => {
    expect(createBase3(FLASH).systemPrompt).not.toContain(SECTION)
    expect(createBase3(FLASH).stepPrompt).toBeUndefined()
    const batched = createBase3(FLASH, { batching: true })
    expect(batched.systemPrompt).toContain(SECTION)
    expect(batched.stepPrompt).toStartWith('Work in batches:')
    const cli = createBase3CliRoot({ model: FLASH })
    expect(cli.systemPrompt).toContain(SECTION)
    expect(cli.stepPrompt).toBe(batched.stepPrompt)
    const off = createBase3CliRoot({ model: FLASH, batching: false })
    expect(off.systemPrompt).not.toContain(SECTION)
    expect(off.stepPrompt).toBeUndefined()
  })

  test('only on the models it is measured to help', () => {
    // their caches need each request to extend the last: a step prompt,
    // deleted each step, would miss most of every request
    for (const model of ['mimo/mimo-v2.5', 'openai/gpt-6-luna']) {
      const def = createBase3(model, { batching: true })
      expect(def.systemPrompt).not.toContain(SECTION)
      expect(def.stepPrompt).toBeUndefined()
    }
    // a catalog handle is matched by the model it stands for
    const handle = createBase3('fbm1.handle', {
      batching: true,
      compiledModelId: FLASH,
    })
    expect(handle.systemPrompt).toContain(SECTION)
    expect(handle.stepPrompt).toStartWith('Work in batches:')
    // fast mode is the same model on another lane
    const fast = createBase3('deepseek/deepseek-v4-flash-fast', {
      batching: true,
    })
    expect(fast.systemPrompt).toContain(SECTION)
    expect(fast.stepPrompt).toStartWith('Work in batches:')
  })

  test('a lean row never gets it: its context budget says to read narrowly', () => {
    const lean = createBase3(FLASH, {
      compaction: LEAN_COMPACTION_POLICY,
      batching: true,
    })
    expect(lean.systemPrompt).not.toContain(SECTION)
    expect(lean.stepPrompt).toBeUndefined()
  })

  test('batching never reads as economising', () => {
    // "costs less" led Flash to think "my budget is limited" and stop short
    const batched = createBase3(FLASH, { batching: true })
    const section = batched.systemPrompt!.slice(
      batched.systemPrompt!.indexOf(SECTION),
    )
    for (const text of [section, batched.stepPrompt!]) {
      expect(text).not.toMatch(/\bcosts?\b|\bcheap|\bbudget|\bsav(e|ing)\b/i)
    }
    expect(section).toContain(
      'Batching is about fewer round trips, never about doing less: do every part of the request and verify it.',
    )
    expect(batched.stepPrompt).toContain('every part of the request')
  })

  test('it comes after the dynamic context, outside the core the server compares', () => {
    const prompt = createBase3(FLASH, { batching: true }).systemPrompt!
    expect(prompt.indexOf(SECTION)).toBeGreaterThan(
      prompt.indexOf(PLACEHOLDER.KNOWLEDGE_FILES_CONTENTS),
    )
  })
})
