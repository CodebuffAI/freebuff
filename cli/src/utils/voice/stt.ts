import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { firstAvailable, runCommand } from './run'

export type SttOptions = {
  /** auto | ar | fr | en */
  language?: string
  /** Override the whisper.cpp binary. Defaults to WHISPER_CLI or whisper-cli. */
  cli?: string
  /** Override the ggml model path. Defaults to WHISPER_MODEL. */
  model?: string
}

export type SttResult =
  | { ok: true; text: string; model: string }
  | { ok: false; error: string }

export function resolveWhisperModel(override?: string): string | undefined {
  const candidates = [
    override,
    process.env.WHISPER_MODEL,
    path.join(os.homedir(), 'models', 'ggml-base.bin'),
    path.join(os.homedir(), '.cache', 'whisper.cpp', 'ggml-base.bin'),
  ].filter((value): value is string => !!value)
  return candidates.find((candidate) => fs.existsSync(candidate))
}

export function resolveWhisperCli(override?: string): string | undefined {
  const explicit = override || process.env.WHISPER_CLI
  if (explicit) return explicit
  return firstAvailable(['whisper-cli', 'whisper-cpp', 'whisper'])
}

/** Convert any audio file to 16 kHz mono WAV with ffmpeg when needed. */
export function ensureWav(audioPath: string): { ok: true; wavPath: string; converted: boolean } | { ok: false; error: string } {
  if (path.extname(audioPath).toLowerCase() === '.wav') {
    return { ok: true, wavPath: audioPath, converted: false }
  }
  const ffmpeg = firstAvailable(['ffmpeg'])
  if (!ffmpeg) {
    return {
      ok: false,
      error: 'ffmpeg is needed to convert this audio file. Install ffmpeg or pass a WAV file.',
    }
  }
  const wavPath = path.join(os.tmpdir(), `freebuff-voice-${Date.now()}-${Math.floor(Math.random() * 1e6)}.wav`)
  const run = runCommand(
    ffmpeg,
    ['-y', '-i', audioPath, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wavPath],
    { timeoutMs: 120_000 },
  )
  if (!run.ok || !fs.existsSync(wavPath)) {
    return { ok: false, error: `ffmpeg conversion failed: ${run.stderr.trim().slice(0, 300)}` }
  }
  return { ok: true, wavPath, converted: true }
}

/**
 * Transcribe an audio file locally with whisper.cpp. No cloud, no key.
 */
export function transcribeAudio(audioPath: string, options: SttOptions = {}): SttResult {
  if (!fs.existsSync(audioPath)) {
    return { ok: false, error: `Audio file not found: ${audioPath}` }
  }

  const cli = resolveWhisperCli(options.cli)
  if (!cli) {
    return {
      ok: false,
      error:
        'whisper.cpp was not found. Install it and make `whisper-cli` available in PATH, or set WHISPER_CLI.',
    }
  }
  const model = resolveWhisperModel(options.model)
  if (!model) {
    return {
      ok: false,
      error:
        'No whisper.cpp model found. Download ggml-base.bin (or another ggml model) and set WHISPER_MODEL to its path.',
    }
  }

  const wav = ensureWav(audioPath)
  if (!wav.ok) return wav

  const outBase = path.join(os.tmpdir(), `freebuff-transcript-${Date.now()}-${Math.floor(Math.random() * 1e6)}`)
  const language = (options.language || 'auto').toLowerCase()
  const run = runCommand(
    cli,
    ['-m', model, '-f', wav.wavPath, '-otxt', '-of', outBase, '-nt', '-l', language],
    { timeoutMs: 180_000 },
  )

  if (wav.converted) {
    try {
      fs.unlinkSync(wav.wavPath)
    } catch {
      // best effort
    }
  }

  const txtPath = `${outBase}.txt`
  let text = fs.existsSync(txtPath) ? fs.readFileSync(txtPath, 'utf8').trim() : ''
  try {
    if (fs.existsSync(txtPath)) fs.unlinkSync(txtPath)
  } catch {
    // best effort
  }

  if (!run.ok) {
    return { ok: false, error: `whisper.cpp failed: ${(run.stderr || run.stdout).trim().slice(0, 400)}` }
  }
  if (!text) {
    return { ok: false, error: 'whisper.cpp returned an empty transcript. Check the audio and the model.' }
  }
  return { ok: true, text, model }
}
