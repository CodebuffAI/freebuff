/**
 * `--print`: one prompt, the answer on stdout, tools and the ad on stderr.
 *
 * The order is the account safeguard:
 *   1. Show one ad and wait for its impression to settle.
 *   2. Admit the model session and check that it is active.
 *   3. Run the agent.
 *   4. End the session and flush analytics on every exit path.
 *
 * A printed ad that did not acknowledge stops the run. A session that is not
 * active stops the run. No TUI is mounted and no second app is involved.
 */
import { writeSync } from 'node:fs'

import { AnalyticsEvent } from '@codebuff/common/constants/analytics-events'

import { getSelectedFreebuffModel } from '../state/freebuff-model-store'
import { flushAnalytics, trackEvent } from '../utils/analytics'
import { getAuthToken } from '../utils/auth'
import { getCodebuffClient } from '../utils/codebuff-client'
import { getAgentIdForMode } from '../utils/freebuff-agent-selection'
import {
  clientDescriptorMetadata,
  freebuffSessionMetadata,
} from '../utils/freebuff-session-identity'
import { loadAgentDefinitions } from '../utils/local-agent-registry'
import { logger } from '../utils/logger'
import { drainClientLogs } from '../utils/log-shipper'
import { showHeadlessAd } from './ads'
import { HeadlessSession } from './session'

import type { PrintModeEvent } from '@codebuff/common/types/print-mode'

function writeStderr(line: string): void {
  try {
    writeSync(2, `${line}\n`)
  } catch {
    // A closed stderr must not change the answer on stdout.
  }
}

function printEvent(event: PrintModeEvent, onFatal: () => void): void {
  switch (event.type) {
    case 'text':
      // Synchronous so a closed pipe (for example `| head`) is caught here
      // and stops the run, instead of becoming an async EPIPE later.
      try {
        writeSync(1, event.text)
      } catch {
        onFatal()
      }
      return
    case 'tool_call':
      writeStderr(`[tool] ${event.toolName}`)
      return
    case 'tool_result':
      return
    case 'error':
      if (event.source) {
        writeStderr(`[retry] ${event.message}`)
        return
      }
      writeStderr(`[error] ${event.message}`)
      onFatal()
      return
    default:
      return
  }
}

export async function runPrint({
  prompt,
}: {
  prompt: string
}): Promise<number> {
  if (!getAuthToken()) {
    writeStderr('Not signed in. Run `freebuff login` first.')
    return 1
  }

  let ad: Awaited<ReturnType<typeof showHeadlessAd>>
  try {
    ad = await showHeadlessAd(prompt)
  } catch (error) {
    writeStderr(
      `[error] The ad step failed: ${error instanceof Error ? error.message : String(error)}`,
    )
    return 1
  }
  if (ad.kind === 'print_failed') {
    writeStderr('The ad could not be shown, so the run did not start.')
    return 1
  }
  if (ad.kind === 'ack_failed') {
    writeStderr(
      'The ad was shown, but its impression did not confirm. The run did not start. Try again.',
    )
    return 1
  }

  const session = new HeadlessSession()
  const abort = new AbortController()
  let signalExit: number | null = null
  let runFailed = false
  let exitCode = 0

  const onSigint = () => {
    signalExit = 130
    abort.abort()
  }
  const onSigterm = () => {
    signalExit = 143
    abort.abort()
  }
  process.once('SIGINT', onSigint)
  process.once('SIGTERM', onSigterm)

  try {
    await session.admit(getSelectedFreebuffModel())
    session.startPolling()

    trackEvent(AnalyticsEvent.MESSAGE_SENT, {
      surface: 'cli',
      accessTier: session.accessTier ?? 'unknown',
      mode: 'LITE',
      inputMode: 'default',
      inputLength: prompt.length,
      isSlashCommand: prompt.startsWith('/'),
      isBashCommand: prompt.startsWith('!'),
      hasImages: false,
    })

    const client = await getCodebuffClient()
    if (!client) throw new Error('Unable to create the Codebuff client.')

    // Same root and local definitions as a TUI turn. Without the definitions,
    // the SDK tries to fetch the root from the database and fails on `base3`.
    const result = await client.run({
      agent: getAgentIdForMode(),
      agentDefinitions: loadAgentDefinitions(),
      prompt,
      signal: abort.signal,
      costMode: 'free',
      extraCodebuffMetadata: {
        ...freebuffSessionMetadata(session.instanceId!),
        ...clientDescriptorMetadata(prompt),
      },
      handleEvent: (event) => {
        printEvent(event, () => {
          runFailed = true
        })
      },
    })

    if (result.output?.type === 'error') {
      writeStderr(
        `[error] ${result.output.message ?? 'The run stopped with an error.'}`,
      )
      exitCode = 1
    }
    if (runFailed) exitCode = 1
  } catch (error) {
    if (signalExit === null) {
      writeStderr(
        `[error] ${error instanceof Error ? error.message : String(error)}`,
      )
      exitCode = 1
    }
    logger.debug({ error }, '[headless] Print run failed')
  } finally {
    process.removeListener('SIGINT', onSigint)
    process.removeListener('SIGTERM', onSigterm)
    await session.end()
    try {
      await drainClientLogs()
    } catch (error) {
      logger.debug({ error }, '[headless] Could not flush client logs')
    }
    try {
      await flushAnalytics()
    } catch (error) {
      logger.debug({ error }, '[headless] Could not flush analytics')
    }
  }

  return signalExit ?? exitCode
}
