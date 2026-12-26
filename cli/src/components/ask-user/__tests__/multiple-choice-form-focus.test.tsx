import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { createTestRenderer } from '@opentui/core/testing'
import { createRoot, flushSync } from '@opentui/react'
import React from 'react'

import { MultipleChoiceForm } from '../index'
import { KeyboardFocusProvider } from '../../../focus/focus-react'
import { KeyboardFocusManager } from '../../../focus/keyboard-focus-manager'
import { initializeThemeStore } from '../../../hooks/use-theme'

beforeAll(() => initializeThemeStore())

let cleanup: (() => void) | undefined
afterEach(() => {
  cleanup?.()
  cleanup = undefined
})

describe('MultipleChoiceForm keyboard ownership', () => {
  test('options own the keyboard, Tab moves ownership to Submit', async () => {
    const manager = new KeyboardFocusManager()
    const setup = await createTestRenderer({ width: 80, height: 24 })
    const root = createRoot(setup.renderer)
    flushSync(() =>
      root.render(
        <KeyboardFocusProvider manager={manager}>
          <MultipleChoiceForm
            questions={[
              { question: 'Pick one', options: ['Red', 'Blue'] },
            ]}
            onSubmit={() => {}}
            onSkip={() => {}}
          />
        </KeyboardFocusProvider>,
      ),
    )
    cleanup = () => {
      flushSync(() => root.unmount())
      setup.renderer.destroy()
    }
    const settle = async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 50))
      await setup.renderOnce()
    }
    await settle()
    expect(manager.getKeyboardOwner()).toEqual({
      layerId: 'ask-user',
      elementId: 'options',
    })
    setup.renderer.stdin.emit('data', Buffer.from('\t'))
    await settle()
    expect(manager.getKeyboardOwner()).toEqual({
      layerId: 'ask-user',
      elementId: 'submit',
    })
  })
})
