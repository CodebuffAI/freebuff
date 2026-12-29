import { describe, expect, test } from 'bun:test'

import { blankedPowerShellVariable, elevatedCommandRefusal } from './elevated-command'

describe('an administrator command PowerShell would change', () => {
  // 2026-12-29: approved as written, run as `rmdir /s /q C:\`.
  test('the incident', () => {
    const command = 'cmd.exe /c rmdir /s /q "C:\\$WinREAgent"'
    expect(blankedPowerShellVariable(command)).toEqual({
      variable: '$WinREAgent',
      written: 'C:\\$WinREAgent',
      becomes: 'C:\\',
    })
    expect(elevatedCommandRefusal(command, 'win32')).toContain('nothing ran')
    // `sh -c` on the other systems, never PowerShell.
    expect(elevatedCommandRefusal(command, 'darwin')).toBeNull()
  })

  test.each([
    ['unquoted', 'Remove-Item -Recurse -Force C:\\$WinREAgent'],
    ['another system folder', 'takeown /f "C:\\$Recycle.Bin" /r /d y'],
    ['in braces', 'rd /s /q "C:\\${WinREAgent}"'],
    ['after a command that is fine', "net stop wuauserv; rd -r \"C:\\$SysReset\""],
    ['inside $(...)', 'Write-Output $(cmd /c rd /s /q "C:\\$WinREAgent")'],
    ['only the inner PowerShell', "powershell -NoProfile -Command 'Remove-Item -Recurse \"C:\\$WinREAgent\"'"],
    ['set only in the text handed over', 'powershell.exe -NoProfile -Command "$d = \'C:\\old\'; Remove-Item -Recurse $d\\*"'],
    ['$_ handed over', 'powershell -Command "Get-Process | Where-Object { $_.Name -like \'a*\' } | Stop-Process"'],
    ['a script folder that does not exist here', 'Remove-Item -Recurse "$PSScriptRoot\\*"'],
  ])('refused: %s', (_, command) => {
    expect(blankedPowerShellVariable(command)).not.toBeNull()
  })

  test.each([
    ['single quotes', "cmd.exe /c rmdir /s /q 'C:\\$WinREAgent'"],
    ['an escaped $', 'cmd.exe /c rmdir /s /q "C:\\`$WinREAgent"'],
    ['no variable', 'cmd.exe /c rmdir /s /q "C:\\old folder"'],
    ['set on the line', "$d = 'C:\\old'; Remove-Item -Recurse \"$d\\*\""],
    ['set with a type, in any case', "[string]$Dir='C:\\old'; Remove-Item -Recurse $dir"],
    ['several set at once', '$a, $b = 1, 2; Write-Output $a $b'],
    ['a loop', "foreach ($n in 'a','b') { Stop-Service $n }"],
    ['a loop without a space', "foreach($n in 'a','b'){ $s=Get-Service $n; if($s){ Stop-Service $n } }"],
    ['$_ in a block', "Get-Process | Where-Object { $_.Name -like 'a*' } | ForEach-Object { Stop-Process -Id $_.Id }"],
    ['the environment', 'Copy-Item "$env:TEMP\\a.txt" "${env:ProgramFiles(x86)}\\a.txt"'],
    ['PowerShell’s own', 'Set-Service x -Confirm:$false; exit $LASTEXITCODE'],
    ['a block for the inner PowerShell', 'powershell -Command { Get-Process | Where-Object { $_.Id } }'],
    ['single quotes handed over', "powershell -Command '$d = ''C:\\old''; Remove-Item -Recurse \"$d\\*\"'"],
    ['a path in quotes in quotes', "powershell -Command 'Remove-Item -Recurse ''C:\\$WinREAgent'''"],
    ['an outer variable handed over', "$d = 'C:\\old'; powershell -Command \"Remove-Item $d\""],
    ['a function’s parameters', 'function Clear-It($dir) { Remove-Item $dir }; Clear-It C:\\old'],
    ['set by a cmdlet', 'Get-Service x -OutVariable svc; $svc.Name'],
  ])('left alone: %s', (_, command) => {
    expect(blankedPowerShellVariable(command)).toBeNull()
  })
})
