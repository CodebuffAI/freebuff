import { afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { createTestRenderer } from '@opentui/core/testing'
import { createRoot, flushSync } from '@opentui/react'
import { createStore, useStore } from 'zustand'

import { MultilineInput } from '../multiline-input'
import { initializeThemeStore } from '../../hooks/use-theme'
import { resetReturnKeySeenForTests } from '../../utils/terminal-enter-detection'

/**
 * A terminal without bracketed paste (a phone keyboard's clipboard, some web
 * terminals) types a paste out as keys, its line breaks as Return, and
 * OpenTUI hands every key of one stdin read to the composer before React
 * re-renders. Submitting on each of those Returns sent the same draft once
 * per pasted line: 2026-11-11, one person's paste became ~400 queued copies
 * of one prompt, each refused as `scripted`.
 */

beforeAll(() => initializeThemeStore())

let cleanup: (() => void) | undefined
afterEach(() => {
  cleanup?.()
  cleanup = undefined
  resetReturnKeySeenForTests()
})

async function mountComposer(
  initial = '',
  options: { focused?: boolean; keyboardEnabled?: boolean } = {},
) {
  const submitted: string[] = []
  // As in chat, the store subscription commits the clear in a React microtask.
  const draftStore = createStore(() => ({
    text: initial,
    cursorPosition: initial.length,
  }))
  const Host = () => {
    const { text, cursorPosition } = useStore(draftStore)
    return (
      <MultilineInput
        value={text}
        cursorPosition={cursorPosition}
        onChange={({ text, cursorPosition }) => {
          draftStore.setState({ text, cursorPosition })
        }}
        onSubmit={() => {
          submitted.push(draftStore.getState().text)
          draftStore.setState({ text: '', cursorPosition: 0 })
        }}
        onPaste={(fallbackText) => {
          if (!fallbackText) return
          const { text, cursorPosition } = draftStore.getState()
          draftStore.setState({
            text:
              text.slice(0, cursorPosition) +
              fallbackText +
              text.slice(cursorPosition),
            cursorPosition: cursorPosition + fallbackText.length,
          })
        }}
        focused={options.focused ?? true}
        keyboardEnabled={options.keyboardEnabled}
      />
    )
  }
  // No kitty keyboard: a legacy terminal sends Return as a bare "\r".
  const setup = await createTestRenderer({ width: 60, height: 8 })
  const root = createRoot(setup.renderer)
  flushSync(() => root.render(<Host />))
  cleanup = () => {
    flushSync(() => root.unmount())
    setup.renderer.destroy()
  }
  await setup.renderOnce()
  const flushInput = async () => {
    // Enter queues the submit, which in turn schedules the React commit.
    await new Promise<void>((resolve) => setImmediate(resolve))
    await setup.renderOnce()
  }
  const read = async (raw: string) => {
    setup.renderer.stdin.emit('data', Buffer.from(raw))
    await flushInput()
  }
  return {
    submitted,
    draft: () => draftStore.getState().text,
    /** One stdin read: every key in `raw` arrives before a render. */
    read,
    async typeThenEnter(text: string) {
      await setup.mockInput.typeText(text)
      await flushInput()
      await read('\r')
    },
  }
}

describe('MultilineInput: Returns that arrive together', () => {
  test('a typed-out multi-line paste is one draft with its line breaks, not a submit per line', async () => {
    const composer = await mountComposer('please check this log:')
    await composer.read('\rerror one\rerror two\rerror three')
    expect(composer.submitted).toEqual([])
    expect(composer.draft()).toBe(
      'please check this log:\nerror one\nerror two\nerror three',
    )
  })

  test('a typed-out paste that ends in Return is submitted once, whole', async () => {
    const composer = await mountComposer('please check this log:')
    await composer.read('\rerror one\rerror two\r')
    expect(composer.submitted).toEqual([
      'please check this log:\nerror one\nerror two',
    ])
    expect(composer.draft()).toBe('')
  })

  test('a burst of Returns in one read submits the draft once', async () => {
    const composer = await mountComposer('Bitte prüfe die Datei')
    await composer.read('\r'.repeat(30))
    expect(composer.submitted).toHaveLength(1)
    expect(composer.submitted[0]!.trim()).toBe('Bitte prüfe die Datei')
    // The next read's Returns find the draft already sent and cleared.
    await composer.read('\r'.repeat(5))
    expect(
      composer.submitted.filter((text) => text.trim().length > 0),
    ).toHaveLength(1)
  })

  test('Return in a read of its own submits, once per press', async () => {
    const composer = await mountComposer()
    await composer.typeThenEnter('first')
    await composer.typeThenEnter('second')
    expect(composer.submitted).toEqual(['first', 'second'])
  })

  test.each([
    { name: 'a terminal that sends \\r for Enter', returnSeen: true },
    { name: 'a terminal that sends \\n for Enter', returnSeen: false },
  ])(
    'line feeds of a typed-out paste are kept ($name)',
    async ({ returnSeen }) => {
      resetReturnKeySeenForTests(returnSeen)
      const composer = await mountComposer()
      await composer.read('line one\nline two\nline three')
      expect(composer.submitted).toEqual([])
      expect(composer.draft()).toBe('line one\nline two\nline three')
    },
  )

  // Terminal focus loss (CSI O) sets focused=false for cursor rendering,
  // but a multiplexer can still deliver a synthetic paste + Enter to the
  // unfocused pane (herdr agent prompt). That Enter must submit.
  test('unfocused with keyboardEnabled: bracketed paste + Enter submits', async () => {
    const composer = await mountComposer('', {
      focused: false,
      keyboardEnabled: true,
    })
    await composer.read('\x1b[200~unfocused-ok\x1b[201~')
    expect(composer.draft()).toBe('unfocused-ok')
    await composer.read('\r')
    expect(composer.submitted).toEqual(['unfocused-ok'])
    expect(composer.draft()).toBe('')
  })

  // The broader semantics are intentional: keyboardEnabled unblocks all
  // keypresses while unfocused, not only the synthetic paste + Enter
  // burst. An unfocused-but-active composer accepting real keypresses is
  // the consistent behaviour once terminal focus is decoupled from
  // keyboard ownership.
  test('unfocused with keyboardEnabled: plain keypresses are accepted', async () => {
    const composer = await mountComposer('', {
      focused: false,
      keyboardEnabled: true,
    })
    await composer.typeThenEnter('plain keys')
    expect(composer.submitted).toEqual(['plain keys'])
    expect(composer.draft()).toBe('')
  })

  test('unfocused without keyboardEnabled: Enter is still dropped', async () => {
    const composer = await mountComposer('unfocused-ok', { focused: false })
    await composer.read('\r')
    expect(composer.submitted).toEqual([])
    expect(composer.draft()).toBe('unfocused-ok')
  })
})
