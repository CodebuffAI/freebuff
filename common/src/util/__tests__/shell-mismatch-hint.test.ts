import { describe, expect, test } from 'bun:test'

import { shellMismatchHint } from '../shell-mismatch-hint'

const run = (
  platform: string,
  shell: 'bash' | 'powershell',
  command: string,
  stderr: string,
  exitCode: number | null = 1,
) => shellMismatchHint({ platform, shell, command, stderr, exitCode })
const bashWin = (command: string, stderr: string, exitCode?: number | null) =>
  run('win32', 'bash', command, stderr, exitCode)
const ps = (command: string, stderr: string, exitCode?: number | null) =>
  run('win32', 'powershell', command, stderr, exitCode)

describe('bash on Windows', () => {
  test('cmd.exe commands name the POSIX replacement', () => {
    expect(bashWin('dir', 'bash: dir: command not found')).toBe(
      'Hint: this terminal is bash on Windows, not cmd.exe; use ls instead of dir, and forward slashes in paths.',
    )
    expect(
      bashWin('findstr x', '/usr/bin/bash: line 1: findstr: command not found'),
    ).toContain('use grep instead of findstr')
  })

  test('cmdlets', () => {
    expect(
      bashWin('Get-ChildItem', 'bash: Get-ChildItem: command not found'),
    ).toContain('not PowerShell')
  })

  test('a backslash path bash ate, but not one it kept', () => {
    expect(
      bashWin(
        'cd C:\\Users\\me\\project && ls',
        'bash: cd: C:Usersmeproject: No such file or directory',
      ),
    ).toContain('forward slashes')
    expect(
      bashWin(
        "cat 'C:\\Users\\me\\missing.txt'",
        "cat: 'C:\\Users\\me\\missing.txt': No such file or directory",
      ),
    ).toBeUndefined()
  })

  test('a genuinely missing program gets no hint', () => {
    expect(bashWin('pnpm i', 'bash: pnpm: command not found')).toBeUndefined()
  })

  test('a PowerShell $env: variable bash expanded is named', () => {
    // trace 76476574 / bad98d59: `$env:USERNAME` reached the command as
    // `:USERNAME`, and the failure named something else entirely.
    expect(
      bashWin(
        'cd $env:USERPROFILE && ls',
        'bash: cd: :USERPROFILE: No such file or directory',
      ),
    ).toContain('$env:NAME expands to :NAME')
    expect(
      bashWin("powershell -Command '$env:NOPE'", 'Cannot find path'),
    ).toBeUndefined()
    // `$_` and `${x}` are bash too.
    expect(bashWin('echo ${HOME} $_', 'x')).toBeUndefined()
    expect(bashWin('powercfg /list', 'Invalid Parameters')).toBeUndefined()
  })
})

describe('PowerShell host', () => {
  test.each([
    ['npm i && npm test', "The token '&&' is not a valid statement separator in this version.", 'it has no &&'],
    ['git status 2>/dev/null', "out-file : Could not find a part of the path 'C:\\dev\\null'.", '> $null'],
    ['rm -rf node_modules', "Remove-Item : A parameter cannot be found that matches parameter name 'rf'.", 'Remove-Item -Recurse -Force'],
    ['ls -la', "Get-ChildItem : A parameter cannot be found that matches parameter name 'la'.", 'take no POSIX flags'],
    ['npm test | tail -5', "tail : The term 'tail' is not recognized as the name of a cmdlet, function, script file, or operable program.", 'use Get-Content -Tail N instead of tail'],
    ['export A=1', "The term 'export' is not recognized as the name of a cmdlet", "$env:NAME = 'value'"],
    ['NODE_ENV=test npm test', "The term 'NODE_ENV=test' is not recognized as the name of a cmdlet", 'set variables with $env:NAME'],
  ])('%s', (command, stderr, expected) => {
    const hint = ps(command, stderr)
    expect(hint).toContain(expected)
    expect(hint).not.toMatch(/\bbash\b/)
    expect(hint!.length).toBeLessThan(160)
  })

  test('a missing program gets no hint', () => {
    expect(
      ps('pnpm i', "The term 'pnpm' is not recognized as the name of a cmdlet"),
    ).toBeUndefined()
  })
})

describe('a heredoc bash never saw the end of', () => {
  const stderr =
    "bash: line 257: warning: here-document at line 1 delimited by end-of-file (wanted `PY')\nFile \"<stdin>\", line 256\nSyntaxError: unterminated triple-quoted string literal"

  test('says the command was cut off, on every platform', () => {
    // trace 76476574 and 718e6d10: a long paste lost its last line, and bash
    // ran the partial script; the error blamed the script instead.
    for (const platform of ['win32', 'darwin', 'linux'])
      expect(run(platform, 'bash', "python3 - <<'PY'\nprint(1)", stderr)).toContain(
        'never reached its closing PY line',
      )
  })

  test('an indented closing line is named instead of truncation', () => {
    expect(run('darwin', 'bash', "python3 - <<'PY'\nprint(1)\n  PY", stderr)).toContain(
      'Put PY alone at the start of its line',
    )
  })

  test('a heredoc that closed gets no hint', () => {
    expect(run('darwin', 'bash', 'cat <<EOF\nx\nEOF', 'x')).toBeUndefined()
    expect(run('linux', 'bash', 'cat <<EOF\nx\nEOF', 'x', 127)).toBeUndefined()
  })
})

describe('never', () => {
  test('on a zero or missing exit code', () => {
    expect(bashWin('dir', 'bash: dir: command not found', 0)).toBeUndefined()
    expect(bashWin('dir', 'bash: dir: command not found', null)).toBeUndefined()
  })

  test('for bash on Linux or macOS', () => {
    for (const platform of ['linux', 'darwin'])
      expect(
        run(platform, 'bash', 'dir', 'bash: dir: command not found', 127),
      ).toBeUndefined()
  })
})
