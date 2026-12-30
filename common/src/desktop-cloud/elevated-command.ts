/**
 * An administrator command (`request_elevation`) that Windows PowerShell would
 * change before running it.
 *
 * On Windows Desktop runs the approved command as a PowerShell script
 * (`buildWindowsScript` in freebuff-desktop/src/server/services/elevation.ts).
 * PowerShell replaces a variable outside single quotes with its value, and one
 * that was never set with nothing. On 2026-12-29 a person approved
 * `cmd.exe /c rmdir /s /q "C:\$WinREAgent"`, a leftover of Windows Update, and
 * PowerShell ran `rmdir /s /q C:\` with administrator rights. The same rule
 * blanks every `$_` and `$p` in `powershell.exe -Command "... $_ ..."`, so the
 * command that runs is not the one the person read on the card.
 *
 * Refused before the person is asked, with how to write it instead. Checked by
 * Cloud before it sends the command, which covers every released Desktop, and
 * by Desktop. A line it cannot follow (a function's parameters, a variable set
 * by another command) is let through.
 */

import { commandName, lex, POWERSHELLS, rawText, type Word } from './user-folder-delete'

/** Set by PowerShell itself. Not `$PSScriptRoot`: it is empty outside a script file. */
const AUTOMATIC: ReadonlySet<string> = new Set([
  'true', 'false', 'null', 'home', 'host', 'pid', 'pshome', 'pwd', 'profile', 'psversiontable',
  'psculture', 'psuiculture', 'shellid', 'error', 'lastexitcode', 'executioncontext', 'matches',
  'stacktrace', 'nestedpromptlevel', 'consolefilename', 'erroractionpreference', 'warningpreference',
  'informationpreference', 'verbosepreference', 'debugpreference', 'progresspreference',
  'confirmpreference', 'whatifpreference', 'outputencoding', 'psdefaultparametervalues',
  'psmoduleautoloadingpreference', 'pssessionoption', 'formatenumerationlimit', 'errorview',
  'myinvocation', 'psboundparameters', 'pscmdlet', 'event', 'eventargs', 'eventsubscriber', 'sender',
  'foreach', 'switch', 'ofs', 'iswindows', 'islinux', 'ismacos', 'iscoreclr',
])
/** Set inside a script block only. */
const BLOCK_ONLY: ReadonlySet<string> = new Set(['_', 'psitem', 'args', 'input', 'this'])
/** Anything that can set a variable in a way this does not read. */
const SETS_ELSEWHERE =
  /(^|[\s(;|])(param|function|filter|class|set-variable|new-variable|sv|nv)(?=[\s(]|$)|-([a-z]*variable|ov|ev|wv|iv|pv)\b|\[(ref|scriptblock)\]|(^|\s)\.\s/i
const MAX_DEPTH = 4

export type BlankedVariable = {
  /** As written, e.g. `$WinREAgent`. */
  variable: string
  /** The text around it, e.g. `C:\$WinREAgent`. */
  written: string
  /** What PowerShell makes of that text, e.g. `C:\`. */
  becomes: string
}

const VARIABLE = /\$(?:\{([^}]*)\}|([A-Za-z_][A-Za-z0-9_]*)(:(?=[A-Za-z0-9_]))?)/g

/** Every simple command of the line, those inside `$(...)` included. */
function commandsOf(text: string, depth = 0): Word[][] {
  if (depth > MAX_DEPTH) return []
  return lex(text, 'powershell').flatMap((item) =>
    item.kind === 'command' ? [item.words]
      : item.kind === 'nested' ? commandsOf(item.command, depth + 1)
        : [])
}

/** The variables a line sets, lower case, or null when it may set others. */
function variablesSet(commands: Word[][]): Set<string> | null {
  // Quoted text sets nothing at this level: `powershell -Command "$p = 1"` hands `= 1` over.
  const plain = commands.map((words) =>
    words.map((word) =>
      word.map((part) => ('subst' in part ? '"' : part.quote === 'none' ? part.text : '"')).join(''),
    ).join(' '),
  ).join('\n')
  if (SETS_ELSEWHERE.test(plain)) return null
  const set = new Set<string>()
  const found = [...plain.matchAll(/\$\{?(?:[A-Za-z]+:)?([A-Za-z_][A-Za-z0-9_]*)\}?/g)]
  let nextIsSet = false
  for (let at = found.length - 1; at >= 0; at--) {
    const match = found[at]!
    const after = plain.slice(match.index + match[0].length, match.index + match[0].length + 40)
    // `$a = 1`, `$a += 1`, `$a++`, `foreach ($a in ...)`, and the `$a` of `$a, $b = 1, 2`.
    const isSet: boolean = /^\s*(?:(?:[-+*/%]|\?\?)?=|\+\+|--)|^\s+in\b/i.test(after) ||
      (nextIsSet && /^ +\$/.test(after))
    if (isSet) set.add(match[1]!.toLowerCase())
    nextIsSet = isSet
  }
  return set
}

/** The first variable PowerShell would blank in this command, or null. */
export function blankedPowerShellVariable(command: string, depth = 0): BlankedVariable | null {
  if (depth > MAX_DEPTH || !command.includes('$')) return null
  const commands = commandsOf(command)
  const set = variablesSet(commands)
  for (const [index, words] of commands.entries()) {
    const nested = POWERSHELLS.has(commandName(rawText(words[0] ?? [])))
    for (const word of set ? words : []) {
      for (const part of word) {
        if ('subst' in part || part.quote === 'single') continue
        for (const match of part.text.matchAll(VARIABLE)) {
          const name = (match[1] ?? match[2]!).toLowerCase()
          // `$env:TEMP`, `$script:x`: another scope or drive.
          if (match[3] || !/^[a-z_][a-z0-9_]*$/.test(name)) continue
          if (AUTOMATIC.has(name) || set!.has(name)) continue
          // `$_` is real inside a block; a whole line that starts PowerShell again has none.
          if (BLOCK_ONLY.has(name) && !(nested && index === 0)) continue
          const before = /[^\s'"]*$/.exec(part.text.slice(0, match.index))![0].slice(-60)
          const after = /^[^\s'"]*/.exec(part.text.slice(match.index + match[0].length))![0].slice(0, 60)
          return {
            variable: match[0],
            written: before + match[0] + after,
            becomes: before + after,
          }
        }
      }
    }
    if (!nested) continue
    // The inner PowerShell reads what the outer one hands it, where nothing outer is set.
    const inner = handedOver(words)
    const found = inner === null ? null : blankedPowerShellVariable(inner, depth + 1)
    if (found) return found
  }
  return null
}

/** The script a `powershell -Command ...` hands on, its outer variables filled in, or null. */
function handedOver(words: Word[]): string | null {
  const at = words.findIndex((word, index) => {
    const option = rawText(word).toLowerCase()
    return index > 0 && /^[-/]c[a-z]*$/.test(option) && 'command'.startsWith(option.slice(1))
  })
  if (at < 0) return null
  return words.slice(at + 1).map((word) =>
    word.map((part) =>
      'subst' in part ? 'x' : part.quote === 'single' ? part.text : part.text.replace(VARIABLE, 'x'),
    ).join(''),
  ).join(' ')
}

/** Why an administrator command is not put to the person, or null when it may be. */
export function elevatedCommandRefusal(command: string, platform: string): string | null {
  if (platform !== 'win32') return null
  const found = blankedPowerShellVariable(command)
  if (!found) return null
  return `Refused before asking the user, and nothing ran: on Windows this command runs in PowerShell, ` +
    `where \`${found.variable}\` outside single quotes is a variable. It is not set, so ` +
    `\`${found.written}\` would become \`${found.becomes}\`. Put text that contains a $ in single quotes ` +
    `(\`'C:\\$Example'\`). Write PowerShell directly, without a \`powershell -Command "..."\` around it.`
}
