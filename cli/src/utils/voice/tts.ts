import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { commandExists, firstAvailable, runCommand } from './run'

export type TtsResult =
  | { ok: true; engine: string }
  | { ok: false; error: string }

/** Strip Markdown so the voice does not read stars, backticks and links. */
export function speechText(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/[*_>~]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function localeFor(language: string): { short: string; full: string } {
  const value = language.toLowerCase()
  if (value.startsWith('ar')) return { short: 'ar', full: 'ar-SA' }
  if (value.startsWith('fr')) return { short: 'fr', full: 'fr-FR' }
  if (value.startsWith('en')) return { short: 'en', full: 'en-US' }
  const system = (process.env.LANG || process.env.LC_ALL || 'en_US').split('.')[0] || 'en_US'
  return { short: system.split('_')[0] || 'en', full: system.replace('_', '-') }
}

function playFile(filePath: string): { ok: true; player: string } | { ok: false; error: string } {
  const players = [
    'ffplay',
    'paplay',
    'aplay',
  ]
  for (const player of players) {
    if (!commandExists(player)) continue
    const args =
      player === 'ffplay'
        ? ['-nodisp', '-autoexit', '-loglevel', 'quiet', filePath]
        : player === 'paplay'
          ? [filePath]
          : ['-q', filePath]
    const run = runCommand(player, args, { timeoutMs: 180_000 })
    if (run.ok) return { ok: true, player }
  }
  return {
    ok: false,
    error: 'No audio player found. Install ffmpeg, pulseaudio-utils (paplay), or alsa-utils (aplay).',
  }
}

/**
 * Speak text with a local engine: PowerShell SAPI on Windows, `say` on macOS,
 * Piper when a model is set, otherwise speech-dispatcher/espeak on Linux.
 */
export function speakText(rawText: string, language = 'auto'): TtsResult {
  const text = speechText(rawText)
  if (!text) return { ok: false, error: 'Nothing to speak.' }
  const locale = localeFor(language)
  const tmpText = path.join(os.tmpdir(), `freebuff-speak-${Date.now()}.txt`)
  fs.writeFileSync(tmpText, text, 'utf8')

  try {
    if (process.platform === 'win32') {
      const script = path.join(os.tmpdir(), `freebuff-speak-${Date.now()}.ps1`)
      fs.writeFileSync(
        script,
        [
          'Add-Type -AssemblyName System.Speech',
          '$t = Get-Content -Raw -Encoding UTF8 -LiteralPath $args[0]',
          '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer',
          '$s.Speak($t)',
        ].join('\n'),
        'utf8',
      )
      const run = runCommand(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, tmpText],
        { timeoutMs: 180_000 },
      )
      try {
        fs.unlinkSync(script)
      } catch {
        // best effort
      }
      if (run.ok) return { ok: true, engine: 'Windows SAPI' }
      return { ok: false, error: `Windows speech failed: ${(run.stderr || run.stdout).trim().slice(0, 300)}` }
    }

    if (process.platform === 'darwin' && commandExists('say')) {
      const run = runCommand('say', ['-f', tmpText], { timeoutMs: 180_000 })
      if (run.ok) return { ok: true, engine: 'macOS say' }
    }

    const piperModel = process.env.PIPER_MODEL
    if (process.env.FREEBUFF_TTS !== 'system' && piperModel && fs.existsSync(piperModel)) {
      const piper = firstAvailable(['piper', 'piper-tts'])
      if (piper) {
        const wavPath = path.join(os.tmpdir(), `freebuff-piper-${Date.now()}.wav`)
        const run = runCommand(piper, ['--model', piperModel, '--output_file', wavPath], {
          input: text,
          timeoutMs: 180_000,
        })
        if (run.ok && fs.existsSync(wavPath)) {
          const playback = playFile(wavPath)
          try {
            fs.unlinkSync(wavPath)
          } catch {
            // best effort
          }
          if (playback.ok) return { ok: true, engine: `Piper (${playback.player})` }
          return { ok: false, error: playback.error }
        }
      }
    }

    const spdSay = firstAvailable(['spd-say'])
    if (spdSay) {
      const run = runCommand(spdSay, ['-w', '-l', locale.short, text], { timeoutMs: 180_000 })
      if (run.ok) return { ok: true, engine: 'speech-dispatcher' }
    }

    const espeak = firstAvailable(['espeak-ng', 'espeak'])
    if (espeak) {
      const run = runCommand(espeak, ['-v', locale.short, text], { timeoutMs: 180_000 })
      if (run.ok) return { ok: true, engine: 'espeak' }
    }

    return {
      ok: false,
      error:
        'No local speech engine found. Install speech-dispatcher or espeak-ng, or set PIPER_MODEL to a Piper voice .onnx file.',
    }
  } finally {
    try {
      fs.unlinkSync(tmpText)
    } catch {
      // best effort
    }
  }
}
