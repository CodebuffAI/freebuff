/**
 * Two-dimensional keyboard focus manager.
 *
 * Dimension 1 is a stack of layers, like a dialog over a dialog. Only the
 * topmost layer is keyboard-active; every layer below it is suspended and
 * remembers which of its elements was focused, so focus is restored when
 * the layer above closes and unregisters.
 *
 * Dimension 2 is the ordered set of focusable elements inside one layer,
 * navigated with Tab and Shift+Tab or claimed directly, for example by a
 * mouse click. Disabled elements are skipped during Tab navigation.
 *
 * The single global keyboard owner is the focused element of the topmost
 * layer, provided that element is enabled. A modal layer whose elements
 * are all temporarily disabled has no keyboard owner, but it still blocks
 * the layers below it, so keys never fall through mid-submission.
 *
 * Terminal focus is deliberately not modeled here. Losing terminal focus
 * (CSI O) only stops the owner's cursor blinking; it never changes
 * ownership, so synthetic input delivered to an unfocused pane still
 * reaches the owner.
 *
 * This module is pure logic with no React dependency, so the ownership
 * invariant can be unit-tested without a renderer. React bindings
 * (a FocusLayer component and a useFocusable hook) register elements on
 * mount and unregister them on unmount.
 */

export interface FocusLayerOptions {
  /**
   * A modal layer blocks the layers below it even when it currently has
   * no eligible element. Non-modal layers behave the same way while they
   * are on top; the flag documents intent and is exposed in snapshots.
   */
  modal?: boolean
}

export interface FocusableOptions {
  /** Tab order within the layer. Defaults to registration order. */
  order?: number
  /** Disabled elements cannot own the keyboard and are skipped by Tab. */
  enabled?: boolean
  /**
   * Claim focus when registering. In a suspended layer this sets the
   * remembered focus that takes effect when the layer becomes top again.
   */
  autoFocus?: boolean
}

export interface KeyboardOwner {
  layerId: string
  elementId: string
}

export interface FocusableSnapshot {
  id: string
  order: number
  enabled: boolean
}

export interface FocusLayerSnapshot {
  id: string
  modal: boolean
  isTop: boolean
  focusedId: string | null
  elements: FocusableSnapshot[]
}

interface FocusableElement {
  id: string
  order: number
  sequence: number
  enabled: boolean
  refCount: number
}

interface FocusLayer {
  id: string
  modal: boolean
  elements: Map<string, FocusableElement>
  focusedId: string | null
  refCount: number
}

type Listener = () => void

export class KeyboardFocusManager {
  private layers: FocusLayer[] = []
  private listeners = new Set<Listener>()
  private nextSequence = 0
  private version = 0

  /** Subscribe to ownership-relevant changes. Returns an unsubscribe. */
  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** Monotonic version for useSyncExternalStore snapshots. */
  getVersion = (): number => this.version

  /**
   * Push a layer onto the stack. The new layer becomes the only
   * keyboard-active layer; layers below keep their remembered focus.
   * Registering the same layer again only raises its reference count,
   * so a React remount that registers the replacement before cleaning
   * up the original does not lose the layer or its remembered focus.
   * Returns a function that releases this registration.
   */
  registerLayer = (
    layerId: string,
    options: FocusLayerOptions = {},
  ): (() => void) => {
    const existing = this.layers.find((layer) => layer.id === layerId)
    if (existing) {
      existing.refCount++
      // An element may have created the layer implicitly before the
      // layer component's own registration ran; adopt its options.
      existing.modal = options.modal ?? existing.modal
    } else {
      this.layers.push({
        id: layerId,
        modal: options.modal ?? false,
        elements: new Map(),
        focusedId: null,
        refCount: 1,
      })
      this.notify()
    }
    let released = false
    return () => {
      if (released) return
      released = true
      this.unregisterLayer(layerId)
    }
  }

  /**
   * Release one registration of a layer. The layer leaves the stack
   * when its last registration is released.
   */
  unregisterLayer = (layerId: string): void => {
    const index = this.layers.findIndex((layer) => layer.id === layerId)
    if (index === -1) return
    const layer = this.layers[index]
    layer.refCount--
    if (layer.refCount > 0) return
    this.layers.splice(index, 1)
    this.notify()
  }

  /**
   * Register a focusable element in a layer, creating the layer on
   * top of the stack first when it does not exist yet. React runs
   * child effects before parent effects, so an element can register
   * before its layer component does; the layer registration that
   * follows only raises the reference count and adopts its options.
   * The first enabled element
   * of a layer becomes its focused element, and an autoFocus element
   * claims focus immediately. Registering the same element again only
   * raises its reference count, for the same remount reason as layers.
   * Returns a function that releases this registration.
   */
  registerElement = (
    layerId: string,
    elementId: string,
    options: FocusableOptions = {},
  ): (() => void) => {
    let layer = this.layers.find((candidate) => candidate.id === layerId)
    if (!layer) {
      layer = {
        id: layerId,
        modal: false,
        elements: new Map(),
        focusedId: null,
        refCount: 0,
      }
      this.layers.push(layer)
    }
    const existing = layer.elements.get(elementId)
    if (existing) {
      existing.refCount++
      if (existing.enabled && options.autoFocus) {
        layer.focusedId = elementId
        this.notify()
      }
    } else {
      const element: FocusableElement = {
        id: elementId,
        order: options.order ?? this.nextSequence,
        sequence: this.nextSequence++,
        enabled: options.enabled ?? true,
        refCount: 1,
      }
      layer.elements.set(elementId, element)
      if (element.enabled && (options.autoFocus || layer.focusedId === null)) {
        layer.focusedId = elementId
      }
      this.notify()
    }
    let released = false
    return () => {
      if (released) return
      released = true
      this.unregisterElement(layerId, elementId)
    }
  }

  /**
   * Release one registration of an element. When the last registration
   * goes away and the element was the layer's focused element, focus
   * moves to the next enabled element in Tab order, wrapping around,
   * or to null when no enabled element remains.
   */
  unregisterElement = (layerId: string, elementId: string): void => {
    const layer = this.layers.find((candidate) => candidate.id === layerId)
    const element = layer?.elements.get(elementId)
    if (!layer || !element) return
    element.refCount--
    if (element.refCount > 0) return
    const ordered = this.orderedElements(layer)
    const removedIndex = ordered.findIndex((element) => element.id === elementId)
    layer.elements.delete(elementId)
    if (layer.focusedId === elementId) {
      layer.focusedId = this.nextEnabledId(layer, removedIndex - 1, 1)
    }
    if (layer.refCount <= 0 && layer.elements.size === 0) {
      this.layers.splice(this.layers.indexOf(layer), 1)
    }
    this.notify()
  }

  /**
   * Enable or disable an element. Disabling the focused element keeps
   * it as the layer's remembered focus but removes the keyboard owner
   * until it is re-enabled or Tab moves focus elsewhere, which is what
   * a busy dialog or an in-flight submission needs.
   */
  setElementEnabled = (
    layerId: string,
    elementId: string,
    enabled: boolean,
  ): void => {
    const layer = this.requireLayer(layerId)
    const element = layer.elements.get(elementId)
    if (!element) {
      throw new Error(`Unknown focusable element: ${layerId}/${elementId}`)
    }
    if (element.enabled === enabled) return
    element.enabled = enabled
    if (enabled && layer.focusedId === null) {
      layer.focusedId = elementId
    }
    this.notify()
  }

  /**
   * Claim focus for an element, for example after a mouse click. Only
   * elements of the top layer can claim, and only while enabled.
   * Returns whether the claim succeeded.
   */
  claim = (layerId: string, elementId: string): boolean => {
    const top = this.topLayer()
    if (!top || top.id !== layerId) return false
    const element = top.elements.get(elementId)
    if (!element || !element.enabled) return false
    if (top.focusedId !== elementId) {
      top.focusedId = elementId
      this.notify()
    }
    return true
  }

  /** Tab: move focus to the next enabled element of the top layer. */
  focusNext = (): KeyboardOwner | null => this.moveFocus(1)

  /** Shift+Tab: move focus to the previous enabled element. */
  focusPrevious = (): KeyboardOwner | null => this.moveFocus(-1)

  /**
   * The single global keyboard owner: the focused element of the
   * topmost layer, or null when there is no layer or that element is
   * disabled. Suspended layers never produce an owner.
   */
  getKeyboardOwner = (): KeyboardOwner | null => {
    const top = this.topLayer()
    if (!top || top.focusedId === null) return null
    const element = top.elements.get(top.focusedId)
    if (!element || !element.enabled) return null
    return { layerId: top.id, elementId: element.id }
  }

  isKeyboardOwner = (layerId: string, elementId: string): boolean => {
    const owner = this.getKeyboardOwner()
    return owner?.layerId === layerId && owner?.elementId === elementId
  }

  /** Immutable view of the stack, bottom layer first. */
  getSnapshot = (): FocusLayerSnapshot[] =>
    this.layers.map((layer, index) => ({
      id: layer.id,
      modal: layer.modal,
      isTop: index === this.layers.length - 1,
      focusedId: layer.focusedId,
      elements: this.orderedElements(layer).map((element) => ({
        id: element.id,
        order: element.order,
        enabled: element.enabled,
      })),
    }))

  private moveFocus(direction: 1 | -1): KeyboardOwner | null {
    const top = this.topLayer()
    if (!top) return null
    const ordered = this.orderedElements(top)
    const currentIndex =
      top.focusedId === null
        ? -1
        : ordered.findIndex((element) => element.id === top.focusedId)
    const nextId = this.nextEnabledId(top, currentIndex, direction)
    if (nextId !== null && nextId !== top.focusedId) {
      top.focusedId = nextId
      this.notify()
    }
    return this.getKeyboardOwner()
  }

  /**
   * First enabled element after `fromIndex` in Tab order, wrapping
   * around the ends. Returns null when no element is enabled.
   */
  private nextEnabledId(
    layer: FocusLayer,
    fromIndex: number,
    direction: 1 | -1,
  ): string | null {
    const ordered = this.orderedElements(layer)
    for (let step = 1; step <= ordered.length; step++) {
      const index =
        (((fromIndex + direction * step) % ordered.length) + ordered.length) %
        ordered.length
      const candidate = ordered[index]
      if (candidate.enabled) return candidate.id
    }
    return null
  }

  private orderedElements(layer: FocusLayer): FocusableElement[] {
    return [...layer.elements.values()].sort(
      (a, b) => a.order - b.order || a.sequence - b.sequence,
    )
  }

  private topLayer(): FocusLayer | null {
    return this.layers[this.layers.length - 1] ?? null
  }

  private requireLayer(layerId: string): FocusLayer {
    const layer = this.layers.find((candidate) => candidate.id === layerId)
    if (!layer) throw new Error(`Unknown focus layer: ${layerId}`)
    return layer
  }

  private notify(): void {
    this.version++
    for (const listener of this.listeners) listener()
  }
}
