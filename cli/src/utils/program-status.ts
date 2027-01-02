/**
 * Program Status Protocol (OSC 7501) reporting for generic terminals
 * (kitty, Zellij, ...). Complements the herdr-native reporting in
 * herdr.ts: herdr does not consume OSC 7501, and generic terminals do
 * not speak herdr's report-agent API, so both are emitted from the
 * same derived state (herdr-state.ts).
 *
 * Sequence: ESC ] 7501 ; state=<state>:id=freebuff:app=freebuff[:kind=<kind>] ESC \
 * States emitted: idle, working, blocked, done, clear. A working ->
 * idle transition reports `done` (turn finished); idle is only the
 * initial / blocked-resolved state. `error` is not emitted: turn
 * failures already surface as blocked (login) or idle, and a sticky
 * error record would outlive the failure.
 *
 * Writes go to /dev/tty like terminal-title.ts (OpenTUI captures
 * stdout), wrapped in tmux/screen DCS passthrough. Unknown terminals
 * discard OSC 7501 silently.
 */

import { getCliEnv } from './env'
import { wrapForMultiplexer, writeTerminalControlSync } from './terminal-io'

import type { MultiplexerEnv } from './terminal-io'

export type ProgramStatusState =
  | 'idle'
  | 'working'
  | 'blocked'
  | 'done'
  | 'clear'

export type BlockedKind = 'question' | 'permission' | 'auth'

export const PROGRAM_STATUS_APP = 'freebuff'
export const PROGRAM_STATUS_ID = PROGRAM_STATUS_APP

export const buildProgramStatusSequence = (
  state: ProgramStatusState,
  options: { kind?: BlockedKind } = {},
): string => {
  const fields = [
    `state=${state}`,
    `id=${PROGRAM_STATUS_ID}`,
    `app=${PROGRAM_STATUS_APP}`,
  ]
  if (state === 'blocked' && options.kind) {
    fields.push(`kind=${options.kind}`)
  }
  return `\x1b]7501;${fields.join(':')}\x1b\\`
}

export type ProgramStatusReporter = {
  /** Report a derived lifecycle state; dedupes repeats. */
  report: (state: 'idle' | 'working' | 'blocked', kind?: BlockedKind) => void
  /** Emit `clear` once; a later report re-arms it. */
  clear: () => void
}

export const createProgramStatusReporter = (deps?: {
  write?: (sequence: string) => boolean
  env?: MultiplexerEnv
}): ProgramStatusReporter => {
  const write =
    deps?.write ??
    ((sequence: string) =>
      writeTerminalControlSync(
        wrapForMultiplexer(sequence, deps?.env ?? getCliEnv()),
      ))
  let last: string | null = null
  let wasWorking = false
  let cleared = false

  const emit = (state: ProgramStatusState, kind?: BlockedKind) => {
    const sequence = buildProgramStatusSequence(state, { kind })
    if (sequence === last) return
    last = sequence
    cleared = state === 'clear'
    write(sequence)
  }

  return {
    report(state, kind) {
      if (state === 'idle' && wasWorking) {
        wasWorking = false
        emit('done')
        return
      }
      wasWorking = state === 'working' || (state === 'blocked' && wasWorking)
      emit(state, kind)
    },
    clear() {
      if (cleared) return
      wasWorking = false
      emit('clear')
    },
  }
}

let singleton: ProgramStatusReporter | null = null

export const getProgramStatusReporter = (): ProgramStatusReporter => {
  singleton ??= createProgramStatusReporter()
  return singleton
}

export const resetProgramStatusReporter = (): void => {
  singleton = null
}
