import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { firstAvailable, runCommand } from './voice'

export type CaptureResult =
  | { ok: true; filePath: string; tool: string }
  | { ok: false; error: string }

function tempPng(): string {
  return path.join(os.tmpdir(), `freebuff-look-${Date.now()}.png`)
}

/** Take a screenshot of the primary display with a local OS tool. */
export function captureScreenshot(): CaptureResult {
  const out = tempPng()

  if (process.platform === 'win32') {
    const script = path.join(os.tmpdir(), `freebuff-look-${Date.now()}.ps1`)
    fs.writeFileSync(
      script,
      [
        'Add-Type -AssemblyName System.Windows.Forms',
        'Add-Type -AssemblyName System.Drawing',
        '$b = [System.Windows.Forms.SystemInformation]::VirtualScreen',
        '$bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height',
        '$g = [System.Drawing.Graphics]::FromImage($bmp)',
        '$g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)',
        `$bmp.Save('${out.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)`,
        '$g.Dispose()',
        '$bmp.Dispose()',
      ].join('\n'),
      'utf8',
    )
    const run = runCommand(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
      { timeoutMs: 30_000 },
    )
    try {
      fs.unlinkSync(script)
    } catch {
      // best effort
    }
    if (run.ok && fs.existsSync(out)) return { ok: true, filePath: out, tool: 'PowerShell' }
    return {
      ok: false,
      error: `Screenshot failed: ${(run.stderr || run.stdout).trim().slice(0, 300) || 'PowerShell could not capture the screen'}`,
    }
  }

  if (process.platform === 'darwin') {
    if (firstAvailable(['screencapture'])) {
      const run = runCommand('screencapture', ['-x', '-t', 'png', out], { timeoutMs: 30_000 })
      if (run.ok && fs.existsSync(out)) return { ok: true, filePath: out, tool: 'screencapture' }
    }
    return { ok: false, error: 'screencapture failed or is unavailable.' }
  }

  const candidates: Array<{ tool: string; args: string[] }> = []
  if (process.env.WAYLAND_DISPLAY) {
    candidates.push({ tool: 'grim', args: [out] })
  }
  candidates.push(
    { tool: 'gnome-screenshot', args: ['-f', out] },
    { tool: 'spectacle', args: ['-b', '-n', '-o', out] },
    { tool: 'scrot', args: ['-o', out] },
    { tool: 'import', args: ['-window', 'root', out] },
  )

  const errors: string[] = []
  for (const candidate of candidates) {
    if (!firstAvailable([candidate.tool])) continue
    const run = runCommand(candidate.tool, candidate.args, { timeoutMs: 30_000 })
    if (run.ok && fs.existsSync(out)) return { ok: true, filePath: out, tool: candidate.tool }
    errors.push(candidate.tool)
  }
  return {
    ok: false,
    error:
      errors.length > 0
        ? `Screenshot command failed: ${errors.join(', ')}.`
        : 'No screenshot tool found. Install grim (Wayland), gnome-screenshot, spectacle, scrot, or ImageMagick import.',
  }
}
