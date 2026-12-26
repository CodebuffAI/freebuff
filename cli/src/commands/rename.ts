import { useChatStore } from '../state/chat-store'
import { writeChatTitle } from '../utils/chat-title'
import { getSystemMessage, getUserMessage } from '../utils/message-history'
import { resolveCurrentChatDir } from '../utils/run-state-storage'

import type { RouterParams } from './command-registry'

const USAGE =
  'Usage: /rename <title>. The chat keeps the title you type, here and in /history.'

/**
 * `/rename <title>`: names the chat that is open. The title is written beside
 * the transcript, so `/history` shows it and it survives a resume, and the
 * footer draws it at once. `/rename` alone explains the usage.
 */
export function handleRenameCommand(
  params: RouterParams,
  args: string,
): void {
  const trimmed = params.inputValue.trim()
  if (!args.trim()) {
    params.setMessages((prev) => [
      ...prev,
      getUserMessage(trimmed),
      getSystemMessage(USAGE),
    ])
    params.saveToHistory(trimmed)
    clearInput(params)
    return
  }

  const { messages, setChatTitle } = useChatStore.getState()
  const title = writeChatTitle(resolveCurrentChatDir(), args)
  // The footer draws the title only while the message it names still opens the
  // chat. A chat renamed before its first prompt has no such message yet; the
  // send path attaches the saved title when that prompt arrives, and `/history`
  // reads the file either way.
  const first = messages.find((message) => message.variant === 'user')
  if (title && first) setChatTitle({ messageId: first.id, title })

  params.setMessages((prev) => [
    ...prev,
    getUserMessage(trimmed),
    getSystemMessage(
      title
        ? `Chat renamed to "${title}".`
        : 'The title needs at least one letter or digit. Try /rename <title>.',
    ),
  ])
  params.saveToHistory(trimmed)
  clearInput(params)
}

const clearInput = (params: RouterParams) => {
  params.setInputValue({ text: '', cursorPosition: 0, lastEditDueToNav: false })
}
