/**
 * `freebuff --acp` entry point: serves the Agent Client Protocol (v1) over
 * stdio using the official TypeScript SDK. See acp-agent.ts for the design.
 */
import * as acp from '@agentclientprotocol/sdk'
import { Readable, Writable } from 'node:stream'

import { withTimeoutOr } from '@codebuff/common/util/promise'

import { logger } from '../utils/logger'
import { loadPackageVersion } from '../cli-args'
import { FreebuffAcpAgent } from './acp-agent'
import { acpFreebuffSession } from './freebuff-session'
import { redirectConsoleToStderr } from './stdout-guard'

import type { Logger } from '@codebuff/common/types/contracts/logger'

export const ACP_PROTOCOL_VERSION = acp.PROTOCOL_VERSION

/**
 * How long shutdown waits for the free hour's DELETE before exiting anyway.
 * An editor that closed the pipe expects the process to be gone; a stalled
 * network call must cost the tail of an hour, never the editor's session.
 */
const ACP_SHUTDOWN_RELEASE_TIMEOUT_MS = 2_000

export function serveAcp(options: { logger?: Logger } = {}): void {
  const log: Logger = options.logger ?? logger

  // The constructor takes an options bag, not a bare Logger: passing `log`
  // directly silently dropped it and fell back to the default logger.
  const backend = new FreebuffAcpAgent({ logger: log })

  const app = acp
    .agent({ name: 'freebuff' })
    .onRequest(acp.methods.agent.initialize, () => ({
      protocolVersion: acp.PROTOCOL_VERSION,
      agentCapabilities: {
        loadSession: false,
      },
      authMethods: [],
      agentInfo: {
        name: 'freebuff',
        title: 'Freebuff',
        version: loadPackageVersion(),
      },
    }))
    .onRequest(acp.methods.agent.session.new, ({ params }) => {
      // `params.mcpServers` is deliberately ignored: Freebuff is not an MCP
      // client of the host's servers. It loads its own `mcp.json` from the
      // trusted `.agents` directories. There is no capability to advertise for
      // that, so a host-configured MCP server simply never starts here.
      const sessionId = backend.newSession(params.cwd)
      return {
        sessionId,
        modes: backend.sessionModes(sessionId),
      }
    })
    .onRequest(acp.methods.agent.session.setMode, async ({ params, client }) => {
      backend.setSessionMode(params.sessionId, params.modeId)
      // Hosts (T3/Zed) keep the picker in sync via current_mode_update.
      const { currentModeId } = backend.sessionModes(params.sessionId)
      await client.notify('session/update', {
        sessionId: params.sessionId,
        update: {
          sessionUpdate: 'current_mode_update',
          currentModeId,
        },
      })
      return {}
    })
    .onRequest(acp.methods.agent.session.prompt, async ({ params, client }) => {
      const stop = await backend.prompt(params.sessionId, params.prompt, client)
      return { stopReason: stop }
    })
    .onNotification(acp.methods.agent.session.cancel, ({ params }) => {
      backend.cancel(params.sessionId)
    })

  const stream = acp.ndJsonStream(
    Writable.toWeb(process.stdout) as unknown as WritableStream<Uint8Array>,
    Readable.toWeb(process.stdin) as unknown as ReadableStream<Uint8Array>,
  )

  // Also installed at the top of the `--acp` branch in index.tsx, before
  // startup work can log. Repeated here so `serveAcp` is safe when called
  // directly (tests, embedding).
  redirectConsoleToStderr()

  let shuttingDown = false
  const shutdown = (code: number) => {
    if (shuttingDown) return
    shuttingDown = true
    void withTimeoutOr(
      acpFreebuffSession.release('shutdown'),
      ACP_SHUTDOWN_RELEASE_TIMEOUT_MS,
      undefined,
    )
      // A rejected release must not become an unhandled rejection on exit.
      .catch(() => undefined)
      .finally(() => process.exit(code))
  }

  // The editor owns the lifetime: `closed` settles when the peer closes the
  // pipe or the transport fails. Signals are covered here too, and the held
  // free session is released on the way out.
  process.once('SIGINT', () => shutdown(0))
  process.once('SIGTERM', () => shutdown(0))

  const connection = app.connect(stream)
  connection.closed
    .then(() => shutdown(0))
    .catch((error: unknown) => {
      log.error({ error }, '[acp] protocol stream failed')
      shutdown(1)
    })
  log.info({}, '[acp] serving Agent Client Protocol v1 over stdio')
}
