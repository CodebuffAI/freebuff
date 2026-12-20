import { afterEach, describe, expect, test } from 'bun:test'
import { createTestRenderer } from '@opentui/core/testing'
import { createRoot, flushSync } from '@opentui/react'
import React, { useState } from 'react'

import {
  FocusLayer,
  KeyboardFocusProvider,
  useFocusable,
  useKeyboardOwner,
} from '../focus-react'
import { KeyboardFocusManager } from '../keyboard-focus-manager'

let cleanup: (() => void) | undefined
afterEach(() => {
  cleanup?.()
  cleanup = undefined
})

function Probe({
  id,
  order,
  enabled = true,
}: {
  id: string
  order?: number
  enabled?: boolean
}) {
  const { isKeyboardOwner } = useFocusable(id, { order, enabled })
  return (
    <box>
      <text>{`${id}:${isKeyboardOwner ? 'owner' : 'idle'}`}</text>
    </box>
  )
}

function OwnerLine() {
  const owner = useKeyboardOwner()
  return (
    <box>
      <text>{`owner=${owner ? `${owner.layerId}/${owner.elementId}` : 'none'}`}</text>
    </box>
  )
}

async function mount(node: React.ReactNode, manager: KeyboardFocusManager) {
  const setup = await createTestRenderer({ width: 60, height: 12 })
  const root = createRoot(setup.renderer)
  const render = async (next: React.ReactNode) => {
    root.render(
      <KeyboardFocusProvider manager={manager}>{next}</KeyboardFocusProvider>,
    )
    // Effect cleanups of unmounted layers run after the commit.
    await new Promise<void>((resolve) => setTimeout(resolve, 50))
    await setup.renderOnce()
  }
  await render(node)
  cleanup = () => {
    flushSync(() => root.unmount())
    setup.renderer.destroy()
  }
  const read = async (raw: string) => {
    setup.renderer.stdin.emit('data', Buffer.from(raw))
    await new Promise<void>((resolve) => setImmediate(resolve))
    await setup.renderOnce()
  }
  const settle = async () => {
    await new Promise<void>((resolve) => setTimeout(resolve, 50))
    await setup.renderOnce()
  }
  return { render, read, settle, frame: () => setup.captureCharFrame() }
}

const chatLayer = (
  <FocusLayer id="chat">
    <Probe id="composer" />
    <OwnerLine />
  </FocusLayer>
)

function ChatWithDialog({ showDialog = true }: { showDialog?: boolean }) {
  return (
    <>
      {chatLayer}
      {showDialog && (
        <FocusLayer id="ad-report" modal tabNavigation>
          <Probe id="explanation" order={0} />
          <Probe id="submit" order={1} />
          <Probe id="cancel" order={2} />
        </FocusLayer>
      )}
    </>
  )
}

const chatWithDialog = <ChatWithDialog />

describe('React bindings for KeyboardFocusManager', () => {
  test('mounted elements register and the composer owns the keyboard', async () => {
    const manager = new KeyboardFocusManager()
    const app = await mount(chatLayer, manager)
    expect(app.frame()).toContain('composer:owner')
    expect(app.frame()).toContain('owner=chat/composer')
  })

  test('mounting a dialog layer suspends the composer, unmounting restores it', async () => {
    const manager = new KeyboardFocusManager()
    let setShowDialog: (show: boolean) => void = () => {}
    function Host() {
      const [showDialog, setShow] = useState(false)
      setShowDialog = setShow
      return <ChatWithDialog showDialog={showDialog} />
    }
    const app = await mount(<Host />, manager)
    expect(app.frame()).toContain('composer:owner')
    flushSync(() => setShowDialog(true))
    await app.settle()
    expect(app.frame()).toContain('explanation:owner')
    expect(app.frame()).toContain('composer:idle')
    expect(app.frame()).toContain('owner=ad-report/explanation')
    flushSync(() => setShowDialog(false))
    await app.settle()
    expect(app.frame()).toContain('composer:owner')
    expect(manager.getSnapshot().map((layer) => layer.id)).toEqual(['chat'])
  })

  test('Tab and Shift+Tab move ownership inside the top layer', async () => {
    const manager = new KeyboardFocusManager()
    const app = await mount(chatWithDialog, manager)
    await app.read('\t')
    expect(app.frame()).toContain('submit:owner')
    await app.read('\t')
    expect(app.frame()).toContain('cancel:owner')
    await app.read('\x1b[Z')
    expect(app.frame()).toContain('submit:owner')
  })

  test('disabling every dialog element leaves no owner and no fall-through', async () => {
    const manager = new KeyboardFocusManager()
    const busyDialog = (
      <>
        {chatLayer}
        <FocusLayer id="ad-report" modal tabNavigation>
          <Probe id="explanation" order={0} enabled={false} />
          <Probe id="submit" order={1} enabled={false} />
        </FocusLayer>
      </>
    )
    const app = await mount(busyDialog, manager)
    expect(app.frame()).toContain('owner=none')
    expect(app.frame()).toContain('composer:idle')
    await app.read('\t')
    expect(app.frame()).toContain('owner=none')
  })

  test('enabled changes after mount are synced to the manager', async () => {
    const manager = new KeyboardFocusManager()
    const app = await mount(chatLayer, manager)
    await app.render(
      <FocusLayer id="chat">
        <Probe id="composer" enabled={false} />
        <OwnerLine />
      </FocusLayer>,
    )
    expect(app.frame()).toContain('owner=none')
    await app.render(chatLayer)
    expect(app.frame()).toContain('owner=chat/composer')
  })

  test('unmounting everything unregisters all layers', async () => {
    const manager = new KeyboardFocusManager()
    await mount(chatWithDialog, manager)
    cleanup?.()
    cleanup = undefined
    expect(manager.getSnapshot()).toEqual([])
    expect(manager.getKeyboardOwner()).toBeNull()
  })
})
