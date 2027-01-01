import { describe, expect, test } from 'bun:test'

describe('/rename command', () => {
  test('names the open chat, saves it beside the transcript and shows it in the footer', () => {
    const commandRegistryUrl = new URL(
      '../command-registry.ts',
      import.meta.url,
    ).href
    const slashCommandsUrl = new URL(
      '../../data/slash-commands.ts',
      import.meta.url,
    ).href
    const chatStoreUrl = new URL('../../state/chat-store.ts', import.meta.url)
      .href
    const chatTitleUrl = new URL('../../utils/chat-title.ts', import.meta.url)
      .href
    const runStateUrl = new URL('../../utils/run-state-storage.ts', import.meta.url)
      .href
    const messageHistoryUrl = new URL(
      '../../utils/message-history.ts',
      import.meta.url,
    ).href

    const result = Bun.spawnSync({
      cmd: [
        'bun',
        '--eval',
        `
          import fs from 'node:fs'
          import os from 'node:os'
          import path from 'node:path'
          import { findCommand } from ${JSON.stringify(commandRegistryUrl)}
          import { SLASH_COMMANDS } from ${JSON.stringify(slashCommandsUrl)}
          import { useChatStore } from ${JSON.stringify(chatStoreUrl)}
          import { CHAT_TITLE_FILENAME, readChatTitle } from ${JSON.stringify(chatTitleUrl)}
          import { setChatDirOverrideForTesting } from ${JSON.stringify(runStateUrl)}
          import { getUserMessage } from ${JSON.stringify(messageHistoryUrl)}

          const chatDir = fs.mkdtempSync(path.join(os.tmpdir(), 'freebuff-rename-'))
          setChatDirOverrideForTesting(chatDir)

          const first = getUserMessage('fix ENG-1967 login redirect loop')
          useChatStore.getState().setMessages([first])

          const rename = findCommand('rename')
          if (!rename) throw new Error('rename command missing')
          if (!SLASH_COMMANDS.some((cmd) => cmd.id === 'rename')) {
            throw new Error('rename is missing from the slash menu')
          }

          let messages = useChatStore.getState().messages
          let history = []
          let input
          const params = {
            inputValue: '/rename ENG-1967 Login redirect',
            saveToHistory: (value) => history.push(value),
            setInputValue: (value) => { input = value },
            setMessages: (update) => { messages = update(messages) },
          }

          rename.handler(params, ' ENG-1967 Login redirect')

          const saved = readChatTitle(chatDir)
          if (saved !== 'ENG-1967 Login redirect') {
            throw new Error('rename did not save the title beside the transcript: ' + JSON.stringify(saved))
          }
          const onDisk = fs.readFileSync(path.join(chatDir, CHAT_TITLE_FILENAME), 'utf8')
          if (onDisk.trim() !== saved) {
            throw new Error('chat-title.txt does not hold the typed title: ' + JSON.stringify(onDisk))
          }
          const stored = useChatStore.getState().chatTitle
          if (!stored || stored.title !== saved || stored.messageId !== first.id) {
            throw new Error('the footer would not draw the new title: ' + JSON.stringify(stored))
          }
          const transcript = JSON.stringify(messages)
          if (!transcript.includes('Chat renamed to') || !transcript.includes(saved)) {
            throw new Error('no confirmation was added to the transcript')
          }
          if (input.text !== '') throw new Error('the composer was not cleared')
          if (history.at(-1) !== '/rename ENG-1967 Login redirect') {
            throw new Error('the command was not saved to input history')
          }

          // Bare /rename explains itself and leaves the saved title alone.
          rename.handler({ ...params, inputValue: '/rename' }, '')
          if (readChatTitle(chatDir) !== saved) {
            throw new Error('/rename without a title changed the saved title')
          }
          if (!JSON.stringify(messages).includes('Usage: /rename <title>')) {
            throw new Error('bare /rename did not print its usage')
          }

          // Nothing usable left after stripping quotes and punctuation.
          rename.handler({ ...params, inputValue: '/rename "!!!"' }, ' "!!!"')
          if (readChatTitle(chatDir) !== saved) {
            throw new Error('a punctuation-only title replaced the saved title')
          }
        `,
      ],
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: 'test',
        NEXT_PUBLIC_CB_ENVIRONMENT: 'test',
        NEXT_PUBLIC_CODEBUFF_APP_URL: 'https://app.codebuff.test',
        NEXT_PUBLIC_SUPPORT_EMAIL: 'support@codebuff.test',
        NEXT_PUBLIC_POSTHOG_API_KEY: 'phc_test_key',
        NEXT_PUBLIC_POSTHOG_HOST_URL: 'https://posthog.codebuff.test',
        NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'pk_test_123',
        NEXT_PUBLIC_STRIPE_CUSTOMER_PORTAL: 'https://stripe.codebuff.test',
        NEXT_PUBLIC_WEB_PORT: '3000',
      },
      stderr: 'pipe',
      stdout: 'pipe',
    })

    const stderr = new TextDecoder().decode(result.stderr)
    expect(result.exitCode, stderr).toBe(0)
  }, 15_000)
})
