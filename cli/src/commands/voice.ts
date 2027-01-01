import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { getSystemMessage, getUserMessage } from '../utils/message-history'
import {
  defaultRecordSeconds,
  firstAvailable,
  recordVoiceClip,
  resolveWhisperCli,
  resolveWhisperModel,
  transcribeAudio,
} from '../utils/voice'
import { loadVoiceSettings, saveVoiceSettings } from '../utils/voice/settings'

import type { RouterParams } from './command-registry'
import type { VoiceSettings } from '../utils/voice/settings'

void fs
void os

export const VOICE_USAGE = [
  'Voice input is local: record with your system recorder, transcribe with whisper.cpp, put the text in the input for you to edit and send.',
  '',
  '- `/voice` — record for a few seconds and transcribe.',
  '- `/voice <seconds>` — record for 1–60 seconds.',
  '- `/voice file <audio>` — transcribe an audio file (WAV works directly; others need ffmpeg).',
  '- `/voice lang auto|ar|fr|en` — set the recognition language.',
  '- `/voice status` — show the current local tools and paths.',
  '',
  'Setup: install whisper.cpp (`whisper-cli` in PATH) and download a ggml model (for example ggml-base.bin). Set `WHISPER_MODEL` to the model path if it is not in `~/models/ggml-base.bin`.',
].join('\n')

function makeEcho(params: RouterParams) {
  return {
    user: () =>
      params.setMessages((prev) => [
        ...prev,
        getUserMessage(params.inputValue.trim()),
      ]),
    say: (text: string) =>
      params.setMessages((prev) => [...prev, getSystemMessage(text)]),
  }
}

function languageOption(value: string): VoiceSettings['voiceLanguage'] | undefined {
  const normalized = value.toLowerCase()
  if (normalized === 'auto') return 'auto'
  if (normalized === 'ar' || normalized === 'arabic' || normalized === 'darija') return 'ar'
  if (normalized === 'fr' || normalized === 'french' || normalized === 'francais' || normalized === 'français') return 'fr'
  if (normalized === 'en' || normalized === 'english') return 'en'
  return undefined
}

export async function handleVoiceCommand(
  params: RouterParams,
  args: string,
): Promise<void> {
  const { user, say } = makeEcho(params)
  const trimmed = args.trim()
  const parts = trimmed.split(/\s+/)
  const settings = loadVoiceSettings()
  const language = settings.voiceLanguage ?? 'auto'

  if (trimmed === 'help' || trimmed === '--help') {
    user()
    say(VOICE_USAGE)
    return
  }

  if (parts[0] === 'status') {
    user()
    const cli = resolveWhisperCli(settings.whisperCli)
    const model = resolveWhisperModel(settings.whisperModel)
    const recorder = firstAvailable(
      process.platform === 'win32'
        ? ['ffmpeg']
        : process.platform === 'darwin'
          ? ['ffmpeg']
          : ['arecord', 'sox', 'ffmpeg'],
    )
    say(
      [
        '🎤 Voice status',
        `- Language: ${language}`,
        `- whisper.cpp: ${cli ?? 'not found (install whisper-cli or set WHISPER_CLI)'}`,
        `- Model: ${model ?? 'not found (set WHISPER_MODEL to a ggml model file)'}`,
        `- Recorder: ${recorder ?? 'not found (install arecord/sox/ffmpeg)'}`,
        `- Web page: run \`bun run vision-voice/server.ts\`, then open it on the phone.`,
      ].join('\n'),
    )
    return
  }

  if (parts[0] === 'lang' || parts[0] === 'language') {
    user()
    const next = languageOption(parts[1] ?? '')
    if (!next) {
      say('❌ Use `/voice lang auto|ar|fr|en`.')
      return
    }
    saveVoiceSettings({ voiceLanguage: next })
    say(`✅ Voice language set to ${next}.`)
    return
  }

  if (parts[0] === 'file') {
    user()
    const raw = trimmed.slice('file'.length).trim().replace(/^["']|["']$/g, '')
    if (!raw) {
      say('❌ Use `/voice file <audio path>`.')
      return
    }
    const expanded = raw.startsWith('~') ? path.join(os.homedir(), raw.slice(1)) : raw
    const audioPath = path.resolve(process.cwd(), expanded)
    say('⏳ Transcribing with whisper.cpp…')
    const result = transcribeAudio(audioPath, {
      language,
      cli: settings.whisperCli,
      model: settings.whisperModel,
    })
    if (!result.ok) {
      say(`❌ ${result.error}`)
      return
    }
    params.setInputValue({
      text: result.text,
      cursorPosition: result.text.length,
      lastEditDueToNav: false,
    })
    params.setInputFocused(true)
    params.inputRef.current?.focus()
    say('📝 Transcript added to the input. Edit it, then press Enter.')
    return
  }

  user()

  let seconds = defaultRecordSeconds()
  if (trimmed) {
    const parsed = Number(trimmed)
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > 60) {
      say('❌ Use `/voice` for a short recording, `/voice <1-60>` for seconds, `/voice file <audio>`, `/voice lang auto|ar|fr|en`, or `/voice status`.')
      return
    }
    seconds = Math.floor(parsed)
  }

  say(`🎙️ Recording for ${seconds}s… speak now.`)
  const recording = recordVoiceClip(seconds)
  if (!recording.ok) {
    say(`❌ ${recording.error}`)
    return
  }

  say('⏳ Transcribing with whisper.cpp…')
  const result = transcribeAudio(recording.filePath, {
    language,
    cli: settings.whisperCli,
    model: settings.whisperModel,
  })
  try {
    fs.unlinkSync(recording.filePath)
  } catch {
    // best effort
  }

  if (!result.ok) {
    say(`❌ ${result.error}`)
    return
  }
  params.setInputValue({
    text: result.text,
    cursorPosition: result.text.length,
    lastEditDueToNav: false,
  })
  params.setInputFocused(true)
  params.inputRef.current?.focus()
  say('📝 Transcript added to the input. Edit it, then press Enter.')
}
