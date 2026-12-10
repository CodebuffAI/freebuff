/**
 * A small non-React driver for the Freebuff model session.
 *
 * The TUI's `useFreebuffSession` hook owns the same lifecycle, but it needs a
 * mounted React tree. A headless run has no tree, so this class speaks the
 * same protocol with the same `callFreebuffSession` and writes the same store:
 * POST to admit, GET every 30 s, DELETE on exit.
 *
 * The guard is a check, not a promise: `admit` throws unless the server said
 * `active`, and the runner does not start a model turn otherwise.
 */
import { useFreebuffSessionStore } from '../state/freebuff-session-store'
import { getAuthToken } from '../utils/auth'
import { freebuffModelCatalogInitialLoad } from '../utils/freebuff-model-catalog'
import { newFreebuffCliInstanceId } from '../utils/freebuff-session-identity'
import {
  callFreebuffSession,
  type FreebuffSessionMethod,
} from '../utils/freebuff-session-api'
import { logger } from '../utils/logger'

import type { FreebuffSessionResponse } from '../types/freebuff-session'

const POLL_INTERVAL_MS = 30_000

type SessionCall = (
  method: FreebuffSessionMethod,
  token: string,
  options?: {
    instanceId?: string
    multiSession?: boolean
    takeoverInstanceId?: string
    model?: string
    signal?: AbortSignal
    compact?: boolean
  },
) => Promise<FreebuffSessionResponse>

export interface HeadlessSessionOptions {
  call?: SessionCall
  loadCatalog?: () => Promise<void> | null
  authToken?: () => string | null
}

export class HeadlessSession {
  private readonly call: SessionCall
  private readonly loadCatalog: () => Promise<void> | null
  private readonly authToken: () => string | null
  private timer: ReturnType<typeof setTimeout> | null = null
  private ended = false
  private _instanceId: string | undefined
  private _accessTier: string | undefined
  private token: string | undefined

  constructor(options: HeadlessSessionOptions = {}) {
    this.call = options.call ?? callFreebuffSession
    this.loadCatalog = options.loadCatalog ?? freebuffModelCatalogInitialLoad
    this.authToken = options.authToken ?? (() => getAuthToken() ?? null)
  }

  get instanceId(): string | undefined {
    return this._instanceId
  }

  get accessTier(): string | undefined {
    return this._accessTier
  }

  /** Admit one model. Throws unless the server answers `active`. */
  async admit(model: string): Promise<void> {
    const token = this.authToken()
    if (!token) throw new Error('Not authenticated: no Freebuff token.')
    this.token = token

    const catalogLoad = this.loadCatalog()
    if (catalogLoad) await catalogLoad

    const instanceId = newFreebuffCliInstanceId()
    // Record the claim before the request. If the reply is lost, `end()` can
    // still DELETE this exact instance instead of leaving a server row behind.
    useFreebuffSessionStore
      .getState()
      .setPendingAdmission({ instanceId, token })
    const next = await this.call('POST', token, {
      instanceId,
      multiSession: true,
      model,
    })

    if (next.status !== 'active') {
      // Keep the pending claim. A non-active answer can still own a server row
      // (for example an ended grace slot), and `end()` must be able to DELETE
      // this exact instance. Clearing it here would leak the row.
      const detail =
        'message' in next && next.message ? `: ${next.message}` : ''
      throw new Error(`Freebuff session is not active (${next.status})${detail}`)
    }

    useFreebuffSessionStore.getState().setPendingAdmission(null)
    this._instanceId = 'instanceId' in next ? next.instanceId : instanceId
    this._accessTier = 'accessTier' in next ? next.accessTier : undefined
    useFreebuffSessionStore.getState().setSession(next)
  }

  /** Keep the server heartbeat alive while the run streams. */
  startPolling(): void {
    if (this.ended || !this.token || !this._instanceId) return
    const poll = async () => {
      if (this.ended) return
      try {
        const next = await this.call('GET', this.token!, {
          instanceId: this._instanceId,
          multiSession: true,
          compact: true,
        })
        useFreebuffSessionStore.getState().setSession(next)
        if (next.status !== 'active') return
      } catch (error) {
        logger.debug({ error }, '[headless] Session poll failed')
      }
      if (this.ended) return
      this.timer = setTimeout(poll, POLL_INTERVAL_MS)
      this.timer.unref?.()
    }
    this.timer = setTimeout(poll, POLL_INTERVAL_MS)
    this.timer.unref?.()
  }

  /** Release the slot. Safe to call more than once and after a failed admit. */
  async end(): Promise<void> {
    if (this.ended) return
    this.ended = true
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    try {
      await useFreebuffSessionStore.getState().releaseSlot()
    } catch (error) {
      logger.debug({ error }, '[headless] Could not end the session')
    }
  }
}
