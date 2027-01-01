import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { firstAvailable, runCommand } from './run'

export type RecordResult =
  | { ok: true; filePath: string; tool: string }
  | { ok: false; error: string }

export function defaultRecordSeconds(): number {
  const raw = Number(process.env.FREEBUFF_VOICE_SECONDS)
  return Number.isFinite(raw) && raw >= 1 && raw <= 120 ? Math.floor(raw) : 6
}

/**
 * Record one mono 16 kHz WAV clip. Uses the first available system recorder:
 * ffmpeg (macOS/Windows/Linux), arecord/sox/rec (Linux). No network, no key.
 */
export function recordVoiceClip(
  seconds: number,
  outPath?: string,
): RecordResult {
  const out = outPath ?? path.join(os.tmpdir(), `freebuff-voice-${Date.now()}.wav`)
  const duration = String(seconds)
  const platform = process.platform

  if (platform === 'win32') {
    const ffmpeg = firstAvailable(['ffmpeg'])
    if (!ffmpeg) {
      return {
        ok: false,
        error:
          'No recorder found on Windows. Install ffmpeg and add it to PATH, or use `/voice file <wav>`.',
      }
    }
    const run = runCommand(
      ffmpeg,
      ['-y', '-f', 'dshow', '-i', 'audio=Microphone', '-t', duration, '-ar', '16000', '-ac', '1', out],
      { timeoutMs: (seconds + 15) * 1000 },
    )
    if (run.ok && fs.existsSync(out)) return { ok: true, filePath: out, tool: 'ffmpeg' }
    return {
      ok: false,
      error: `Recording failed: ${(run.stderr || 'microphone not available').trim().slice(0, 300)}`,
    }
  }

  if (platform === 'darwin') {
    const ffmpeg = firstAvailable(['ffmpeg'])
    if (ffmpeg) {
      const run = runCommand(
        ffmpeg,
        ['-y', '-f', 'avfoundation', '-i', ':0', '-t', duration, '-ar', '16000', '-ac', '1', out],
        { timeoutMs: (seconds + 15) * 1000 },
      )
      if (run.ok && fs.existsSync(out)) return { ok: true, filePath: out, tool: 'ffmpeg' }
    }
    return {
      ok: false,
      error:
        'No recorder worked. Install ffmpeg (`brew install ffmpeg`) and allow microphone access, or use `/voice file <wav>`.',
    }
  }

  const arecord = firstAvailable(['arecord'])
  if (arecord) {
    const run = runCommand(
      arecord,
      ['-q', '-f', 'S16_LE', '-c', '1', '-r', '16000', '-d', duration, out],
      { timeoutMs: (seconds + 15) * 1000 },
    )
    if (run.ok && fs.existsSync(out)) return { ok: true, filePath: out, tool: 'arecord' }
  }

  const sox = firstAvailable(['sox'])
  if (sox) {
    const run = runCommand(
      sox,
      ['-d', '-r', '16000', '-c', '1', '-b', '16', out, 'trim', '0', duration],
      { timeoutMs: (seconds + 15) * 1000 },
    )
    if (run.ok && fs.existsSync(out)) return { ok: true, filePath: out, tool: 'sox' }
  }

  const ffmpeg = firstAvailable(['ffmpeg'])
  if (ffmpeg) {
    const run = runCommand(
      ffmpeg,
      ['-y', '-f', 'pulse', '-i', 'default', '-t', duration, '-ar', '16000', '-ac', '1', out],
      { timeoutMs: (seconds + 15) * 1000 },
    )
    if (run.ok && fs.existsSync(out)) return { ok: true, filePath: out, tool: 'ffmpeg' }
  }

  return {
    ok: false,
    error:
      'No recorder found. Install arecord (alsa-utils), sox, or ffmpeg, or use `/voice file <wav>`.',
  }
}
