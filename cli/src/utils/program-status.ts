/**
 * Program Status Protocol (OSC 7501) reporting.
 *
 * Terminals and multiplexers treat a program as an agent when it reports its
 * lifecycle through OSC 7501. We write directly to /dev/tty, like
 * terminal-title.ts, because OpenTUI captures stdout.
 *
 * Sequence: ESC ] 7501 ; state=<state>:id=<id>:app=<program>[:kind=<kind>] ESC \
 *
 * Every report carries our own `id` so the record is ours alone. Without it
 * the reports use the terminal's root record, and the `clear` we send on exit
 * would remove every record there, including a `done` another program left in
 * the pane (those are kept across exit on purpose).
 *
 * OSC 7501 is not a registered sequence; it is claimed by convention, and
 * terminal parsers discard OSC codes they do not implement, so xterm-compatible
 * emulators (xterm, VTE, iTerm2, WezTerm, kitty, Alacritty, Windows Terminal)
 * print nothing for this report. There is no visible fallback to design around.
 *
 * Inside tmux or screen the report goes out in a DCS passthrough, because bare
 * escape sequences written to /dev/tty are dropped there.
 */

import { IS_FREEBUFF } from './constants'
import { wrapForMultiplexer, writeTerminalControlSync } from './terminal-io'

import type { MultiplexerEnv } from './terminal-io'

export type ProgramStatusState =
  | 'idle'
  | 'working'
  | 'blocked'
  | 'done'
  | 'error'
  | 'clear'

/**
 * Only sent alongside `blocked`.
 *
 * `ask_user` is the CLI's only blocking prompt, so it is the only kind we can
 * report truthfully. Permission prompts do not exist in the CLI yet; adding
 * `permission` before one is wired up would make the terminal announce a state
 * the UI never shows.
 */
export type BlockedKind = 'question'

export type ProgramStatusUpdate =
  | { state: 'idle' | 'working' | 'done' | 'error' }
  | { state: 'blocked'; kind: BlockedKind }

export const PROGRAM_STATUS_APP = IS_FREEBUFF ? 'freebuff' : 'codebuff'

/** Record id, so our `clear` never touches records written by other programs. */
export const PROGRAM_STATUS_ID = PROGRAM_STATUS_APP

const OSC_7501 = '\x1b]7501;'
const OSC_TERMINATOR = '\x1b\\' // ST

/**
 * Decide the next report from the CLI's turn and prompt state.
 *
 * A turn that just ended reports `done`, or `error` when it failed; only a CLI
 * that has not worked yet reports `idle`. `isAsking` means the `ask_user`
 * prompt is waiting for the user, which is the `blocked`/`question` report.
 *
 * `hasError` also covers the message arriving after the chain lock is released:
 * in that case the `done` report has already gone out and this replaces it.
 */
export function nextProgramStatusUpdate(params: {
  isChainInProgress: boolean
  isAsking: boolean
  wasWorking: boolean
  hasError: boolean
}): { update: ProgramStatusUpdate; wasWorking: boolean } {
  if (params.isAsking) {
    return { update: { state: 'blocked', kind: 'question' }, wasWorking: true }
  }
  if (params.isChainInProgress) {
    return { update: { state: 'working' }, wasWorking: true }
  }
  if (params.wasWorking) {
    return {
      update: { state: params.hasError ? 'error' : 'done' },
      wasWorking: false,
    }
  }
  if (params.hasError) {
    return { update: { state: 'error' }, wasWorking: false }
  }
  return { update: { state: 'idle' }, wasWorking: false }
}

export function buildProgramStatusSequence(
  state: ProgramStatusState,
  options: { kind?: BlockedKind } = {},
): string {
  const fields = [
    `state=${state}`,
    `id=${PROGRAM_STATUS_ID}`,
    `app=${PROGRAM_STATUS_APP}`,
  ]
  if (state === 'blocked' && options.kind) {
    fields.push(`kind=${options.kind}`)
  }
  return `${OSC_7501}${fields.join(':')}${OSC_TERMINATOR}`
}

/**
 * Report one state transition. Unknown terminals ignore OSC 7501, and a
 * non-interactive process has no /dev/tty, so failures are silent.
 */
export function reportProgramStatus(
  state: ProgramStatusState,
  options: { kind?: BlockedKind; ttyPath?: string; env?: MultiplexerEnv } = {},
): boolean {
  return writeTerminalControlSync(
    wrapForMultiplexer(
      buildProgramStatusSequence(state, { kind: options.kind }),
      options.env,
    ),
    options.ttyPath,
  )
}

export function reportIdle(): boolean {
  return reportProgramStatus('idle')
}

export function reportWorking(): boolean {
  return reportProgramStatus('working')
}

export function reportBlocked(kind: BlockedKind): boolean {
  return reportProgramStatus('blocked', { kind })
}

export function reportDone(): boolean {
  return reportProgramStatus('done')
}

export function reportError(): boolean {
  return reportProgramStatus('error')
}

/** Stop being an agent in terminals that track agents by status. */
export function reportClear(): boolean {
  return reportProgramStatus('clear')
}
