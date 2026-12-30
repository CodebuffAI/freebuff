/**
 * Enrolls one folder with Cloud's device bridge and keeps it connected, so a
 * Freebuff turn Cloud runs reaches this computer's files and terminal
 * (docs/desktop/device-execution.md). The CLI's connection: protocol 3,
 * advertising nothing beyond native tools, answered by `createDeviceExecutor`.
 *
 * One `POST connect` registers the folder, binds its Cloud project and opens
 * the NDJSON event stream. Each operation is authorized, run, and answered on
 * `results`; a `cancel` frame aborts it. The server closes the stream every
 * few minutes, and a stream with no frame for three heartbeats is treated as
 * dead: it is reopened on the same session and token (`GET {id}/events`), as
 * Desktop does, so an operation in flight keeps a token its result is taken
 * with. Only a lapsed session (410) registers again; an execution device's
 * session id is derived from its binding, so it comes back the same.
 */
import {
  DEVICE_HEARTBEAT_MS,
  DEVICE_PROJECT_HEADER,
  DEVICE_SESSION_HEADER,
  DEVICE_TOKEN_HEADER,
  deviceCapabilities,
  deviceFrame,
  deviceOperationMs,
  type DeviceExecutionTarget,
  type DeviceOperation,
  type DeviceResult,
  type DeviceSession,
  unreadableOperationRefusal,
} from '@codebuff/common/desktop-cloud/device-execution'
import {
  deviceFolderBinding,
  deviceFolderIdentity,
  type FolderIdentityRecords,
} from '@codebuff/common/desktop-cloud/device-binding'

import type { DeviceExecutor } from './executor'

const RECONNECT_DELAYS_MS = [250, 1000, 3000, 10_000, 30_000]
const WATCHDOG_MS = DEVICE_HEARTBEAT_MS * 3
const REQUEST_MS = 15_000

export type DeviceProject = { id: string; name: string; repoKey?: string }

export type DeviceConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'stopped'

export class DeviceConnectionError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'DeviceConnectionError'
  }
}

export type DeviceConnection = {
  /** What a run names in `deviceExecution`. */
  target: DeviceExecutionTarget
  /** The Cloud project the folder is bound to. */
  projectId: string
  state(): DeviceConnectionState
  stop(): Promise<void>
}

export async function connectDevice(params: {
  /** The web origin the CLI talks to; part of the folder's binding. */
  apiHost: string
  token: string
  accountId: string
  /** This install's stable id: the registration's `deviceId`. */
  installId: string
  root: string
  project: DeviceProject
  executor: DeviceExecutor
  records?: FolderIdentityRecords
  fetch?: typeof fetch
  /** Why a reconnect happened, for the CLI's logs; never shown to the model. */
  onError?: (error: unknown) => void
}): Promise<DeviceConnection> {
  const fetcher = params.fetch ?? fetch
  const base = `${params.apiHost}/api/v1/cloud/device-execution`
  const auth = { Authorization: `Bearer ${params.token}` }
  const life = new AbortController()
  let state: DeviceConnectionState = 'connecting'
  const setState = (next: DeviceConnectionState) => {
    if (state !== 'stopped') state = next
  }

  const request = async (path: string, init: RequestInit, session?: DeviceSession) => {
    const response = await fetcher(`${base}/${path}`, {
      ...init,
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        ...auth,
        ...(session ? { [DEVICE_TOKEN_HEADER]: session.token } : {}),
      },
    })
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: unknown } | null
      throw new DeviceConnectionError(
        typeof body?.error === 'string' ? body.error.slice(0, 512) : `Device bridge answered ${response.status}`,
        response.status,
      )
    }
    return response
  }

  const capabilities = deviceCapabilities.parse(
    await (
      await request('capabilities?protocolVersion=3&connect=1', {
        method: 'GET',
        signal: AbortSignal.timeout(REQUEST_MS),
      })
    ).json(),
  )
  if (!capabilities.enabled) throw new DeviceConnectionError('Running tools on this computer is unavailable for this account', 403)
  if (capabilities.nativeProtocolVersion !== 3 || !capabilities.connect)
    throw new DeviceConnectionError('The server does not support this CLI version; update Freebuff', 426)

  const identity = await deviceFolderIdentity(params.root, undefined, params.records)
  params.records?.remember(identity)
  const bindingId = deviceFolderBinding(params.apiHost, params.accountId, params.installId, identity)
  const registration = {
    protocolVersion: 3 as const,
    deviceId: params.installId,
    bindingId,
    context: params.executor.context,
  }

  let session: DeviceSession | undefined
  let projectId: string | undefined
  const pending = new Map<string, AbortController>()

  /** One stream: the same session's events, or `POST connect` the first time and after a lapse. */
  async function openStream(signal: AbortSignal) {
    if (session) {
      const response = await request(`${session.sessionId}/events`, { method: 'GET', signal }, session).catch(error => {
        if (error instanceof DeviceConnectionError && error.status === 410) return null
        throw error
      })
      if (response?.body) return response.body
    }
    const response = await request('connect', {
      method: 'POST',
      body: JSON.stringify({
        registration,
        project: params.project,
        ...(session ? { sessionId: session.sessionId } : {}),
      }),
      signal,
    })
    const sessionId = response.headers.get(DEVICE_SESSION_HEADER)
    const token = response.headers.get(DEVICE_TOKEN_HEADER)
    if (!sessionId || !token || !response.body) throw new DeviceConnectionError('Invalid device connection')
    session = { sessionId, token }
    projectId = response.headers.get(DEVICE_PROJECT_HEADER) ?? projectId
    return response.body
  }

  async function answer(op: DeviceOperation) {
    const abort = new AbortController()
    pending.set(op.id, abort)
    const signal = AbortSignal.any([
      life.signal,
      abort.signal,
      AbortSignal.timeout(Math.max(1, Math.min(deviceOperationMs(op.request), op.expiresAt - Date.now()))),
    ])
    let result: DeviceResult
    try {
      // Nothing has run yet: a failed authorize changes nothing.
      await (
        await request(`${op.sessionId}/authorize`, { method: 'POST', body: JSON.stringify({ id: op.id }), signal }, session)
      ).body?.cancel()
      result = await params.executor.execute(op, signal)
    } catch (error) {
      params.onError?.(error)
      result = { kind: 'error', code: 'unavailable' }
    } finally {
      pending.delete(op.id)
    }
    if (op.expiresAt <= Date.now() || life.signal.aborted) return
    await postResult(op.sessionId, op.id, result)
  }

  /** With the current token: a lapse may have registered again while the operation ran. */
  function postResult(sessionId: string, id: string, result: DeviceResult) {
    return request(
      `${sessionId}/results`,
      {
        method: 'POST',
        body: JSON.stringify({ id, result }),
        signal: AbortSignal.any([life.signal, AbortSignal.timeout(REQUEST_MS)]),
      },
      session,
    )
      .then(response => response.body?.cancel())
      .catch(params.onError)
  }

  /** Reads frames until the stream ends, is cancelled, or goes quiet. */
  async function readFrames(body: ReadableStream<Uint8Array>, onReady: () => void) {
    const reader = body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    let lastFrameAt = Date.now()
    const watchdog = setInterval(() => {
      if (Date.now() - lastFrameAt > WATCHDOG_MS) void reader.cancel().catch(() => {})
    }, DEVICE_HEARTBEAT_MS)
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) return
        buffer += decoder.decode(value, { stream: true })
        for (let end = buffer.indexOf('\n'); end >= 0; end = buffer.indexOf('\n')) {
          const line = buffer.slice(0, end).trim()
          buffer = buffer.slice(end + 1)
          if (!line) continue
          lastFrameAt = Date.now()
          const raw: unknown = JSON.parse(line)
          const parsed = deviceFrame.safeParse(raw)
          if (!parsed.success) {
            // A newer Cloud's operation this build cannot read is refused, as Desktop does.
            const sessionId = session?.sessionId
            const refusal = sessionId && unreadableOperationRefusal(raw, sessionId, bindingId)
            if (refusal) void postResult(sessionId, refusal.id, refusal.result)
            continue
          }
          const frame = parsed.data
          if (frame.type === 'ready') onReady()
          else if (frame.type === 'cancel') pending.get(frame.id)?.abort()
          else if (frame.type === 'operation') {
            const op = frame.operation
            if (
              session &&
              op.sessionId === session.sessionId &&
              op.bindingId === bindingId &&
              op.expiresAt > Date.now() &&
              !pending.has(op.id)
            )
              void answer(op)
          }
        }
      }
    } finally {
      clearInterval(watchdog)
      reader.releaseLock()
    }
  }

  // The first stream must come up before the caller submits a run.
  let firstReady: () => void = () => {}
  let firstFailed: (error: unknown) => void = () => {}
  const ready = new Promise<void>((resolveReady, rejectReady) => {
    firstReady = resolveReady
    firstFailed = rejectReady
  })
  void (async () => {
    let attempt = 0
    let everReady = false
    while (!life.signal.aborted) {
      try {
        const body = await openStream(life.signal)
        await readFrames(body, () => {
          attempt = 0
          everReady = true
          setState('connected')
          firstReady()
        })
      } catch (error) {
        if (life.signal.aborted) return
        params.onError?.(error)
        // A refusal of the account or the folder will not pass on retry.
        if (error instanceof DeviceConnectionError && error.status && [400, 401, 403, 409].includes(error.status)) {
          if (!everReady) firstFailed(error)
          setState('stopped')
          return
        }
      }
      if (life.signal.aborted) return
      setState('reconnecting')
      const wait = RECONNECT_DELAYS_MS[Math.min(attempt++, RECONNECT_DELAYS_MS.length - 1)]!
      await new Promise(resolveWait => setTimeout(resolveWait, wait))
    }
  })()

  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([
    ready,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new DeviceConnectionError('Device connection timed out')), REQUEST_MS)
    }),
  ])
    .catch(error => {
      life.abort()
      throw error
    })
    .finally(() => clearTimeout(timer))

  return {
    target: { sessionId: session!.sessionId, bindingId },
    projectId: projectId ?? params.project.id,
    state: () => state,
    async stop() {
      if (state === 'stopped') return
      setState('stopped')
      life.abort()
      for (const abort of pending.values()) abort.abort()
      const issued = session
      if (issued)
        await request(`${issued.sessionId}/connection`, { method: 'DELETE', signal: AbortSignal.timeout(5000) }, issued)
          .then(response => response.body?.cancel())
          .catch(() => {})
    },
  }
}
