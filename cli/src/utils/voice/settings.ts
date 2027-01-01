import fs from 'node:fs'
import path from 'node:path'

import { getConfigDir } from '../auth'

export type VoiceSettings = {
  /** Read new assistant replies aloud with the local TTS engine. */
  speakEnabled?: boolean
  /** Local speech language: auto, ar, fr, en. */
  voiceLanguage?: 'auto' | 'ar' | 'fr' | 'en'
  /** Optional whisper.cpp model path (ggml .bin). */
  whisperModel?: string
  /** Optional whisper.cpp binary path or name. */
  whisperCli?: string
}

function settingsPath(): string {
  return path.join(getConfigDir(), 'voice-settings.json')
}

export function loadVoiceSettings(): VoiceSettings {
  try {
    const parsed = JSON.parse(fs.readFileSync(settingsPath(), 'utf8'))
    if (!parsed || typeof parsed !== 'object') return {}
    return parsed as VoiceSettings
  } catch {
    return {}
  }
}

export function saveVoiceSettings(patch: VoiceSettings): void {
  const next = { ...loadVoiceSettings(), ...patch }
  try {
    const file = settingsPath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, JSON.stringify(next, null, 2))
  } catch {
    // Best effort: voice still works for this session.
  }
}
