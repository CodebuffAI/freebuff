import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { getConfigDir } from '../utils/auth'
import { resolveFilePath } from '../utils/image-handler'
import { getSystemMessage, getUserMessage } from '../utils/message-history'
import { validateAndAddImage } from '../utils/pending-attachments'
import { captureScreenshot } from '../utils/screenshot'

import type { RouterParams } from './command-registry'

export const LOOK_USAGE = [
  'Use `/look` to attach what is on screen, or `/look <image path>` to attach an image file.',
  '',
  '- `/look` — take a screenshot and attach it.',
  '- `/look photo` — attach the newest image uploaded from the phone page.',
  '- `/look <path>` — attach an image (PNG, JPEG, WebP, GIF).',
  '',
  'The image stays pending until you send your next message. Type your question after it, for example: `/look` then "what is this error?".',
  '',
  'Local tools: PowerShell on Windows, screencapture on macOS, grim/gnome-screenshot/spectacle/scrot/import on Linux.',
].join('\n')

function newestPhonePhoto(): string | undefined {
  const inbox = path.join(getConfigDir(), 'vision-voice', 'inbox')
  if (!fs.existsSync(inbox)) return undefined
  const files = fs
    .readdirSync(inbox)
    .filter((name) => /\.(png|jpe?g|webp|gif)$/i.test(name))
    .map((name) => ({
      path: path.join(inbox, name),
      mtime: fs.statSync(path.join(inbox, name)).mtimeMs,
    }))
    .sort((a, b) => b.mtime - a.mtime)
  return files[0]?.path
}

export async function handleLookCommand(
  params: RouterParams,
  args: string,
): Promise<void> {
  const trimmed = args.trim()
  const cwd = process.cwd()
  const echo = () =>
    params.setMessages((prev) => [
      ...prev,
      getUserMessage(params.inputValue.trim()),
    ])
  const say = (text: string) =>
    params.setMessages((prev) => [...prev, getSystemMessage(text)])

  echo()

  if (trimmed === 'help' || trimmed === '--help') {
    say(LOOK_USAGE)
    return
  }

  let imagePath: string | undefined
  if (!trimmed) {
    const shot = captureScreenshot()
    if (!shot.ok) {
      say(`❌ ${shot.error}`)
      return
    }
    imagePath = shot.filePath
  } else if (trimmed === 'photo' || trimmed === 'phone') {
    imagePath = newestPhonePhoto()
    if (!imagePath) {
      say('❌ No phone photo found. Open the phone page, upload an image, then run `/look photo` again.')
      return
    }
  } else {
    const raw = trimmed.replace(/^["']|["']$/g, '')
    const expanded = raw.startsWith('~')
      ? path.join(os.homedir(), raw.slice(1))
      : raw
    imagePath = resolveFilePath(expanded, cwd)
  }

  const result = await validateAndAddImage(imagePath, cwd)
  if (!result.success) {
    say(`❌ Could not attach image: ${result.error}`)
    return
  }
  say(
    `📎 Image attached: ${path.basename(imagePath)}\nNow type your question and press Enter.`,
  )
}
