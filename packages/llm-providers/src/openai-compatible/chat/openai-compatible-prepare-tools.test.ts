import { expect, test } from 'bun:test'

import { prepareTools } from './openai-compatible-prepare-tools'

test('keeps keyword-named tool properties while inlining their schemas', () => {
  const { tools } = prepareTools({
    tools: [
      {
        type: 'function',
        name: 'create_definitions',
        inputSchema: {
          type: 'object',
          $defs: { text: { type: 'string' } },
          properties: {
            definitions: { $ref: '#/$defs/text' },
            $defs: { $ref: '#/$defs/text' },
            name: { $ref: '#/$defs/text' },
          },
          required: ['definitions', '$defs', 'name'],
          additionalProperties: false,
        },
      },
    ],
  })

  expect(tools?.[0].function.parameters).toEqual({
    type: 'object',
    properties: {
      definitions: { type: 'string' },
      $defs: { type: 'string' },
      name: { type: 'string' },
    },
    required: ['definitions', '$defs', 'name'],
    additionalProperties: false,
  })
})
