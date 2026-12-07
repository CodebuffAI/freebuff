import { describe, expect, test } from 'bun:test'
import z from 'zod/v4'

import { toolParams } from '../list'
import { toolParamsV2 } from '../list-v2'

/** A schema's JSON Schema with every description dropped: what a call must look like. */
const shape = (schema: z.ZodType): unknown => {
  const strip = (value: unknown): unknown =>
    Array.isArray(value)
      ? value.map(strip)
      : value && typeof value === 'object'
        ? Object.fromEntries(
            Object.entries(value)
              .filter(([key]) => key !== 'description')
              .map(([key, inner]) => [key, strip(inner)]),
          )
        : value
  return strip(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }))
}

// The new agent's model is shown toolParamsV2, but its calls are checked and run
// with toolParams (tool-executor.ts). A schema that drifts apart refuses calls the
// model was told are valid, or runs ones it was told are not.
describe('the new agent tool list', () => {
  for (const name of Object.keys(toolParams) as (keyof typeof toolParams)[]) {
    if (toolParamsV2[name] === toolParams[name]) continue
    test(`${name} takes the same input as the old one`, () => {
      const v1 = toolParams[name].inputSchema as z.ZodType
      const v2 = toolParamsV2[name].inputSchema as z.ZodType
      if (name === 'spawn_agents') {
        // v2 lists no hint fields under params; both take any params object.
        const call = { agents: [{ agent_type: 'basher', params: { command: 'ls', anything: 1 } }] }
        expect(v2.safeParse(call).success).toBe(true)
        expect(v1.safeParse(call).success).toBe(true)
        return
      }
      expect(shape(v2)).toEqual(shape(v1))
      expect(toolParamsV2[name].endsAgentStep).toBe(toolParams[name].endsAgentStep)
    })
  }
})
