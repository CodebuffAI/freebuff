import { describe, expect, test } from 'bun:test'

import { KeyboardFocusManager } from '../keyboard-focus-manager'

/** Base chat layer with the composer owning the keyboard. */
function managerWithComposer() {
  const manager = new KeyboardFocusManager()
  manager.registerLayer('chat')
  manager.registerElement('chat', 'composer')
  return manager
}

/** Ad-report dialog layer on top of the chat layer. */
function managerWithAdReport() {
  const manager = managerWithComposer()
  manager.registerLayer('ad-report', { modal: true })
  manager.registerElement('ad-report', 'explanation', { order: 0 })
  manager.registerElement('ad-report', 'submit', { order: 1 })
  manager.registerElement('ad-report', 'cancel', { order: 2 })
  return manager
}

describe('KeyboardFocusManager layer stack (dimension 1)', () => {
  test('the focused element of the only layer owns the keyboard', () => {
    const manager = managerWithComposer()
    expect(manager.getKeyboardOwner()).toEqual({
      layerId: 'chat',
      elementId: 'composer',
    })
    expect(manager.isKeyboardOwner('chat', 'composer')).toBe(true)
  })

  test('opening a dialog suspends the composer without it knowing', () => {
    const manager = managerWithAdReport()
    expect(manager.getKeyboardOwner()).toEqual({
      layerId: 'ad-report',
      elementId: 'explanation',
    })
    expect(manager.isKeyboardOwner('chat', 'composer')).toBe(false)
  })

  test('closing the dialog restores the remembered focus below', () => {
    const manager = managerWithAdReport()
    manager.focusNext()
    expect(manager.getKeyboardOwner()?.elementId).toBe('submit')
    manager.unregisterLayer('ad-report')
    expect(manager.getKeyboardOwner()).toEqual({
      layerId: 'chat',
      elementId: 'composer',
    })
  })

  test('dialog over dialog: only the top layer is active', () => {
    const manager = managerWithAdReport()
    manager.registerLayer('confirm', { modal: true })
    manager.registerElement('confirm', 'yes')
    manager.registerElement('confirm', 'no')
    expect(manager.getKeyboardOwner()).toEqual({
      layerId: 'confirm',
      elementId: 'yes',
    })
    manager.unregisterLayer('confirm')
    expect(manager.getKeyboardOwner()).toEqual({
      layerId: 'ad-report',
      elementId: 'explanation',
    })
  })

  test('a suspended layer remembers where Tab left its focus', () => {
    const manager = managerWithAdReport()
    manager.focusNext()
    manager.focusNext()
    expect(manager.getKeyboardOwner()?.elementId).toBe('cancel')
    manager.registerLayer('confirm', { modal: true })
    manager.registerElement('confirm', 'yes')
    manager.unregisterLayer('confirm')
    expect(manager.getKeyboardOwner()?.elementId).toBe('cancel')
  })

  test('autoFocus in a suspended layer sets its remembered focus', () => {
    const manager = managerWithComposer()
    manager.registerElement('chat', 'queue-editor', { autoFocus: true })
    manager.registerLayer('ad-report', { modal: true })
    manager.registerElement('ad-report', 'explanation')
    manager.unregisterLayer('ad-report')
    expect(manager.getKeyboardOwner()).toEqual({
      layerId: 'chat',
      elementId: 'queue-editor',
    })
  })

  test('unregistering a middle layer keeps the top layer active', () => {
    const manager = managerWithAdReport()
    manager.registerLayer('confirm', { modal: true })
    manager.registerElement('confirm', 'yes')
    manager.unregisterLayer('ad-report')
    expect(manager.getKeyboardOwner()).toEqual({
      layerId: 'confirm',
      elementId: 'yes',
    })
    manager.unregisterLayer('confirm')
    expect(manager.getKeyboardOwner()?.elementId).toBe('composer')
  })
})

describe('KeyboardFocusManager Tab order (dimension 2)', () => {
  test('Tab cycles through the top layer and wraps around', () => {
    const manager = managerWithAdReport()
    expect(manager.focusNext()?.elementId).toBe('submit')
    expect(manager.focusNext()?.elementId).toBe('cancel')
    expect(manager.focusNext()?.elementId).toBe('explanation')
  })

  test('Shift+Tab cycles backwards and wraps around', () => {
    const manager = managerWithAdReport()
    expect(manager.focusPrevious()?.elementId).toBe('cancel')
    expect(manager.focusPrevious()?.elementId).toBe('submit')
    expect(manager.focusPrevious()?.elementId).toBe('explanation')
  })

  test('Tab skips disabled elements', () => {
    const manager = managerWithAdReport()
    manager.setElementEnabled('ad-report', 'submit', false)
    expect(manager.focusNext()?.elementId).toBe('cancel')
    expect(manager.focusNext()?.elementId).toBe('explanation')
  })

  test('Tab only moves within the top layer', () => {
    const manager = managerWithAdReport()
    manager.focusNext()
    manager.focusNext()
    manager.focusNext()
    const snapshot = manager.getSnapshot()
    expect(snapshot[0].focusedId).toBe('composer')
    expect(snapshot[1].focusedId).toBe('explanation')
  })

  test('explicit order wins over registration order', () => {
    const manager = new KeyboardFocusManager()
    manager.registerLayer('dialog', { modal: true })
    manager.registerElement('dialog', 'cancel', { order: 2 })
    manager.registerElement('dialog', 'explanation', { order: 0 })
    manager.registerElement('dialog', 'submit', { order: 1 })
    // First registered enabled element takes initial focus.
    expect(manager.getKeyboardOwner()?.elementId).toBe('cancel')
    expect(manager.focusNext()?.elementId).toBe('explanation')
    expect(manager.focusNext()?.elementId).toBe('submit')
  })

  test('claim moves focus directly, for example after a mouse click', () => {
    const manager = managerWithAdReport()
    expect(manager.claim('ad-report', 'cancel')).toBe(true)
    expect(manager.getKeyboardOwner()?.elementId).toBe('cancel')
  })

  test('elements of a suspended layer cannot claim focus', () => {
    const manager = managerWithAdReport()
    expect(manager.claim('chat', 'composer')).toBe(false)
    expect(manager.getKeyboardOwner()?.elementId).toBe('explanation')
  })

  test('disabled elements cannot claim focus', () => {
    const manager = managerWithAdReport()
    manager.setElementEnabled('ad-report', 'submit', false)
    expect(manager.claim('ad-report', 'submit')).toBe(false)
    expect(manager.getKeyboardOwner()?.elementId).toBe('explanation')
  })
})

describe('KeyboardFocusManager busy and disabled states', () => {
  test('a busy modal layer has no owner and blocks fall-through', () => {
    const manager = managerWithAdReport()
    manager.setElementEnabled('ad-report', 'explanation', false)
    manager.setElementEnabled('ad-report', 'submit', false)
    manager.setElementEnabled('ad-report', 'cancel', false)
    expect(manager.getKeyboardOwner()).toBeNull()
    expect(manager.isKeyboardOwner('chat', 'composer')).toBe(false)
    expect(manager.focusNext()).toBeNull()
  })

  test('re-enabling the focused element restores the owner', () => {
    const manager = managerWithComposer()
    manager.setElementEnabled('chat', 'composer', false)
    expect(manager.getKeyboardOwner()).toBeNull()
    manager.setElementEnabled('chat', 'composer', true)
    expect(manager.getKeyboardOwner()?.elementId).toBe('composer')
  })

  test('Tab escapes a disabled focused element to the next enabled one', () => {
    const manager = managerWithAdReport()
    manager.setElementEnabled('ad-report', 'explanation', false)
    expect(manager.getKeyboardOwner()).toBeNull()
    expect(manager.focusNext()?.elementId).toBe('submit')
  })

  test('unregistering the focused element advances focus', () => {
    const manager = managerWithAdReport()
    manager.unregisterElement('ad-report', 'explanation')
    expect(manager.getKeyboardOwner()?.elementId).toBe('submit')
    manager.unregisterElement('ad-report', 'submit')
    expect(manager.getKeyboardOwner()?.elementId).toBe('cancel')
    manager.unregisterElement('ad-report', 'cancel')
    expect(manager.getKeyboardOwner()).toBeNull()
  })

  test('unregistering a non-focused element keeps the owner', () => {
    const manager = managerWithAdReport()
    manager.unregisterElement('ad-report', 'cancel')
    expect(manager.getKeyboardOwner()?.elementId).toBe('explanation')
  })
})

describe('KeyboardFocusManager registration contract', () => {
  test('registering the same layer twice is reference-counted', () => {
    const manager = managerWithComposer()
    const release = manager.registerLayer('chat')
    release()
    expect(manager.getKeyboardOwner()?.elementId).toBe('composer')
    manager.unregisterLayer('chat')
    expect(manager.getSnapshot()).toEqual([])
  })

  test('registering the same element twice is reference-counted', () => {
    const manager = managerWithComposer()
    const release = manager.registerElement('chat', 'composer')
    release()
    expect(manager.getKeyboardOwner()?.elementId).toBe('composer')
    manager.unregisterElement('chat', 'composer')
    expect(manager.getKeyboardOwner()).toBeNull()
  })

  test('releasing a registration twice does not drop the element', () => {
    const manager = new KeyboardFocusManager()
    manager.registerLayer('chat')
    const release = manager.registerElement('chat', 'composer')
    manager.registerElement('chat', 'composer')
    release()
    release()
    expect(manager.getKeyboardOwner()?.elementId).toBe('composer')
  })

  test('registering an element creates its layer when missing', () => {
    const manager = new KeyboardFocusManager()
    manager.registerElement('dialog', 'field')
    expect(manager.getKeyboardOwner()).toEqual({
      layerId: 'dialog',
      elementId: 'field',
    })
    const release = manager.registerLayer('dialog', { modal: true })
    expect(manager.getSnapshot()[0].modal).toBe(true)
    release()
    // Releasing the explicit layer registration removes the layer.
    expect(manager.getKeyboardOwner()).toBeNull()
  })

  test('the returned functions unregister layer and element', () => {
    const manager = new KeyboardFocusManager()
    const unregisterLayer = manager.registerLayer('chat')
    const unregisterElement = manager.registerElement('chat', 'composer')
    unregisterElement()
    expect(manager.getKeyboardOwner()).toBeNull()
    unregisterLayer()
    expect(manager.getSnapshot()).toEqual([])
  })

  test('subscribers are notified and the version advances', () => {
    const manager = managerWithAdReport()
    let notifications = 0
    const unsubscribe = manager.subscribe(() => notifications++)
    const version = manager.getVersion()
    manager.focusNext()
    expect(notifications).toBe(1)
    expect(manager.getVersion()).toBe(version + 1)
    unsubscribe()
    manager.focusNext()
    expect(notifications).toBe(1)
  })

  test('snapshot shows the stack bottom-first with the top marked', () => {
    const manager = managerWithAdReport()
    const snapshot = manager.getSnapshot()
    expect(snapshot.map((layer) => layer.id)).toEqual(['chat', 'ad-report'])
    expect(snapshot[0].isTop).toBe(false)
    expect(snapshot[1].isTop).toBe(true)
    expect(snapshot[1].modal).toBe(true)
    expect(snapshot[1].elements.map((element) => element.id)).toEqual([
      'explanation',
      'submit',
      'cancel',
    ])
  })
})
