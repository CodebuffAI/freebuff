import { useChatStore } from '../state/chat-store'
import { getSystemMessage, getUserMessage } from '../utils/message-history'
import { speakText } from '../utils/voice'
import { loadVoiceSettings, saveVoiceSettings } from '../utils/voice/settings'

import type { RouterParams } from './command-registry'
import type { ChatMessage } from '../types/chat'

export const SPEAK_USAGE = [
  'Spoken replies use a local voice engine. No cloud, no key.',
  '',
  '- `/speak on` — read every new assistant reply aloud (starts with the last reply).',
  '- `/speak off` — stop reading replies aloud.',
  '- `/speak status` — show whether spoken replies are on and which language is used.',
  '- `/speak last` — read the last assistant reply once.',
  '- `/speak <text>` — speak the text once.',
  '',
  'Engines: Windows SAPI, macOS `say`, Piper (set `PIPER_MODEL` to a voice .onnx file), speech-dispatcher (`spd-say`), or espeak-ng.',
].join('\n')

function lastAssistantText(messages: ChatMessage[]): string | undefined {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]!
    if (message.variant !== 'ai') continue
    if (message.id.startsWith('sys-')) continue
    const content = message.content.trim()
    if (content) return content
  }
  return undefined
}

export async function handleSpeakCommand(
  params: RouterParams,
  args: string,
): Promise<void> {
  const trimmed = args.trim()
  const settings = loadVoiceSettings()
  const language = settings.voiceLanguage ?? 'auto'
  const lastReply = lastAssistantText(useChatStore.getState().messages)

  const push = (text: string) =>
    params.setMessages((prev) => [
      ...prev,
      getUserMessage(params.inputValue.trim()),
      getSystemMessage(text),
    ])

  if (trimmed === 'help' || trimmed === '--help') {
    push(SPEAK_USAGE)
    return
  }

  if (!trimmed || trimmed === 'on') {
    saveVoiceSettings({ speakEnabled: true })
    if (!lastReply) {
      push('🔊 Spoken replies are on. There is no assistant reply to read yet.')
      return
    }
    const result = speakText(lastReply, language)
    push(
      result.ok
        ? `🔊 Spoken replies are on (${result.engine}). Reading assistant replies aloud.`
        : `🔊 Spoken replies are on, but playback failed: ${result.error}`,
    )
    return
  }

  if (trimmed === 'off') {
    saveVoiceSettings({ speakEnabled: false })
    push('🔇 Spoken replies are off.')
    return
  }

  if (trimmed === 'status') {
    push(
      [
        '🔊 Speak status',
        `- Auto-speak: ${settings.speakEnabled ? 'on' : 'off'}`,
        `- Language: ${language}`,
        '- Engine: Windows SAPI / macOS say / Piper (PIPER_MODEL) / spd-say / espeak-ng',
      ].join('\n'),
    )
    return
  }

  if (trimmed === 'last') {
    if (!lastReply) {
      push('❌ No assistant reply to read yet.')
      return
    }
    const result = speakText(lastReply, language)
    push(result.ok ? `🔊 Spoken with ${result.engine}.` : `❌ ${result.error}`)
    return
  }

  const result = speakText(trimmed, language)
  push(result.ok ? `🔊 Spoken with ${result.engine}.` : `❌ ${result.error}`)
}
