/**
 * React bindings for the two-dimensional KeyboardFocusManager.
 *
 * A KeyboardFocusProvider owns one manager. FocusLayer pushes a layer
 * onto the stack for as long as it is mounted, and useFocusable
 * registers an element in the nearest enclosing layer for as long as
 * the component is mounted. Both register in layout effects and
 * unregister in their cleanups; because child effects run before
 * parent effects, an element may create its layer implicitly, and
 * the layer registration that follows adopts it.
 *
 * Tab navigation is opt-in per layer, because some surfaces already
 * use Tab for completion or internal navigation. A layer with
 * tabNavigation moves ownership on Tab and Shift+Tab, but only while
 * it is the top layer.
 */
import { useKeyboard } from '@opentui/react'
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react'

import {
  KeyboardFocusManager,
  type FocusableOptions,
  type KeyboardOwner,
} from './keyboard-focus-manager'

const ManagerContext = createContext<KeyboardFocusManager | null>(null)
const LayerContext = createContext<string | null>(null)

export function KeyboardFocusProvider({
  manager: providedManager,
  children,
}: {
  /** Inject a manager for tests or inspection; created otherwise. */
  manager?: KeyboardFocusManager
  children: React.ReactNode
}) {
  const [manager] = useState(() => providedManager ?? new KeyboardFocusManager())
  return (
    <ManagerContext.Provider value={manager}>{children}</ManagerContext.Provider>
  )
}

export function useKeyboardFocusManager(): KeyboardFocusManager {
  const manager = useContext(ManagerContext)
  if (!manager) {
    throw new Error('useKeyboardFocusManager requires a KeyboardFocusProvider')
  }
  return manager
}

/** Re-render whenever ownership-relevant manager state changes. */
function useManagerVersion(manager: KeyboardFocusManager): number {
  return useSyncExternalStore(manager.subscribe, manager.getVersion)
}

/** The current global keyboard owner, or null when nobody owns it. */
export function useKeyboardOwner(): KeyboardOwner | null {
  const manager = useKeyboardFocusManager()
  useManagerVersion(manager)
  return manager.getKeyboardOwner()
}

export function FocusLayer({
  id,
  modal = false,
  tabNavigation = false,
  children,
}: {
  /** Stable for the lifetime of the mounted layer. */
  id: string
  modal?: boolean
  /** Move ownership on Tab and Shift+Tab while this layer is on top. */
  tabNavigation?: boolean
  children: React.ReactNode
}) {
  // Without a provider above, the layer owns a local manager, so a
  // single dialog can migrate before the provider is lifted to the
  // app root. Layers that must suspend each other share a provider.
  const providedManager = useContext(ManagerContext)
  const [localManager] = useState(() => new KeyboardFocusManager())
  const manager = providedManager ?? localManager
  // The id and modal flag are fixed for the lifetime of the layer.
  useLayoutEffect(
    () => manager.registerLayer(id, { modal }),
    [manager, id, modal],
  )

  useKeyboard((key) => {
    if (!tabNavigation || key.name !== 'tab') return
    const snapshot = manager.getSnapshot()
    if (snapshot[snapshot.length - 1]?.id !== id) return
    key.preventDefault()
    if (key.shift) manager.focusPrevious()
    else manager.focusNext()
  })

  return (
    <ManagerContext.Provider value={manager}>
      <LayerContext.Provider value={id}>{children}</LayerContext.Provider>
    </ManagerContext.Provider>
  )
}

export interface UseFocusableResult {
  /** True while this element is the single global keyboard owner. */
  isKeyboardOwner: boolean
  /** Claim ownership, for example after a mouse click. */
  claim: () => boolean
}

/**
 * Register the calling component as a focusable element of the
 * nearest enclosing FocusLayer. The element id and order are fixed
 * for the lifetime of the mounted component; enabled and autoFocus
 * follow the options, with autoFocus applied on mount and whenever
 * it turns true.
 */
export function useFocusable(
  elementId: string,
  options: FocusableOptions = {},
): UseFocusableResult {
  const manager = useKeyboardFocusManager()
  const layerId = useContext(LayerContext)
  if (!layerId) {
    throw new Error('useFocusable requires an enclosing FocusLayer')
  }
  const { order, enabled = true, autoFocus = false } = options

  useLayoutEffect(
    () =>
      manager.registerElement(layerId, elementId, {
        order,
        enabled,
        autoFocus,
      }),
    // Registration identity is fixed on mount; enabled and autoFocus
    // are synced by the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [manager, layerId, elementId],
  )

  // Sync on mount as well as on change: a remounted element may have
  // inherited the previous registration's enabled state.
  useEffect(() => {
    manager.setElementEnabled(layerId, elementId, enabled)
  }, [manager, layerId, elementId, enabled])

  useEffect(() => {
    if (autoFocus) manager.claim(layerId, elementId)
  }, [manager, layerId, elementId, autoFocus])

  const isKeyboardOwner = useSyncExternalStore(manager.subscribe, () =>
    manager.isKeyboardOwner(layerId, elementId),
  )
  const claim = useCallback(
    () => manager.claim(layerId, elementId),
    [manager, layerId, elementId],
  )
  return { isKeyboardOwner, claim }
}
