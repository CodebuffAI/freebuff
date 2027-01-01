/**
 * Freebuff vision + voice phone page.
 *
 * Start: bun run vision-voice/server.ts   (from the repo root)
 * Phone: open http://<computer-ip>:8787 on the same Wi-Fi.
 *
 * - Upload a photo: saved to <config>/vision-voice/inbox/, then run `/look photo`
 *   in the Freebuff CLI.
 * - Record audio: sent to this computer and transcribed locally by whisper.cpp.
 *   No cloud and no key are used.
 *
 * Env:
 *   PORT (default 8787)
 *   WHISPER_CLI (default whisper-cli)
 *   WHISPER_MODEL (default ~/models/ggml-base.bin)
 *   FREEBUFF_CONFIG_DIR (default ~/.config/freebuff or the CLI config dir)
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PORT = Number(process.env.PORT || 8787)
const WHISPER_CLI = process.env.WHISPER_CLI || 'whisper-cli'
const WHISPER_MODEL =
  process.env.WHISPER_MODEL || path.join(os.homedir(), 'models', 'ggml-base.bin')

function configDir(): string {
  if (process.env.FREEBUFF_CONFIG_DIR) return process.env.FREEBUFF_CONFIG_DIR
  if (process.env.XDG_CONFIG_HOME) return path.join(process.env.XDG_CONFIG_HOME, 'freebuff')
  if (process.platform === 'win32' && process.env.APPDATA) {
    return path.join(process.env.APPDATA, 'freebuff')
  }
  return path.join(os.homedir(), '.config', 'freebuff')
}

function inboxDir(): string {
  const dir = path.join(configDir(), 'vision-voice', 'inbox')
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

function run(command: string, args: string[], timeout = 180_000) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout, windowsHide: true })
  const error = result.error as NodeJS.ErrnoException | undefined
  return {
    ok: result.status === 0 && !error,
    missing: error?.code === 'ENOENT',
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? (error ? error.message : ''),
  }
}

function has(command: string): boolean {
  return (process.platform === 'win32' ? run('where', [command]) : run('which', [command])).ok
}

function transcribe(inputPath: string, language: string, originalName: string): { ok: true; text: string } | { ok: false; error: string } {
  const ext = path.extname(originalName).toLowerCase()
  let wavPath = inputPath
  if (ext !== '.wav') {
    if (!has('ffmpeg')) {
      return {
        ok: false,
        error: 'The phone sent a non-WAV recording and ffmpeg is not installed on the computer. Install ffmpeg, or record in WAV/upload a WAV file.',
      }
    }
    wavPath = path.join(os.tmpdir(), `vision-voice-${Date.now()}.wav`)
    const convert = run('ffmpeg', ['-y', '-i', inputPath, '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wavPath], 120_000)
    if (!convert.ok || !fs.existsSync(wavPath)) {
      return { ok: false, error: `ffmpeg conversion failed: ${convert.stderr.trim().slice(0, 300)}` }
    }
  }

  let model = WHISPER_MODEL
  if (!fs.existsSync(model)) {
    model = path.join(os.homedir(), '.cache', 'whisper.cpp', 'ggml-base.bin')
  }
  if (!fs.existsSync(model)) {
    return { ok: false, error: `Whisper model not found. Set WHISPER_MODEL to a ggml model file (looked for ${WHISPER_MODEL}).` }
  }
  if (!has(WHISPER_CLI)) {
    return { ok: false, error: `whisper.cpp binary not found: ${WHISPER_CLI}. Install whisper.cpp or set WHISPER_CLI.` }
  }

  const outBase = path.join(os.tmpdir(), `vision-voice-transcript-${Date.now()}`)
  const lang = ['auto', 'ar', 'fr', 'en'].includes(language) ? language : 'auto'
  const result = run(WHISPER_CLI, ['-m', model, '-f', wavPath, '-otxt', '-of', outBase, '-nt', '-l', lang])
  const txtPath = `${outBase}.txt`
  const text = fs.existsSync(txtPath) ? fs.readFileSync(txtPath, 'utf8').trim() : ''
  for (const file of [txtPath, wavPath === inputPath ? '' : wavPath]) {
    if (!file) continue
    try {
      fs.unlinkSync(file)
    } catch {
      // best effort
    }
  }
  if (!result.ok) {
    return { ok: false, error: `whisper.cpp failed: ${(result.stderr || result.stdout).trim().slice(0, 400)}` }
  }
  if (!text) return { ok: false, error: 'No speech was recognized. Try again closer to the microphone.' }
  return { ok: true, text }
}

function localUrls(): string[] {
  const urls: string[] = []
  for (const list of Object.values(os.networkInterfaces())) {
    for (const item of list ?? []) {
      if (item.family === 'IPv4' && !item.internal) urls.push(`http://${item.address}:${PORT}`)
    }
  }
  return urls
}

const server = Bun.serve({
  port: PORT,
  hostname: '0.0.0.0',
  idleTimeout: 255,
  async fetch(request) {
    const url = new URL(request.url)

    if (request.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
      return new Response(Bun.file(path.join(import.meta.dir, 'public', 'index.html')), {
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
      })
    }

    if (request.method === 'GET' && url.pathname === '/api/status') {
      return Response.json({
        whisperCli: has(WHISPER_CLI),
        whisperModel: fs.existsSync(WHISPER_MODEL),
        ffmpeg: has('ffmpeg'),
        inbox: inboxDir(),
      })
    }

    if (request.method === 'POST' && url.pathname === '/api/transcribe') {
      try {
        const form = await request.formData()
        const audio = form.get('audio')
        const language = String(form.get('language') ?? 'auto')
        if (!(audio instanceof File)) {
          return Response.json({ ok: false, error: 'No audio file received.' }, { status: 400 })
        }
        if (audio.size > 40 * 1024 * 1024) {
          return Response.json({ ok: false, error: 'Audio is too large (limit 40 MB).' }, { status: 413 })
        }
        const ext = path.extname(audio.name).toLowerCase() || '.webm'
        const safeExt = /^\.(wav|webm|ogg|mp4|m4a|3gp|mp3|flac|aac|opus)$/.test(ext) ? ext : '.webm'
        const inputPath = path.join(os.tmpdir(), `vision-voice-${Date.now()}-${Math.floor(Math.random() * 1e6)}${safeExt}`)
        fs.writeFileSync(inputPath, Buffer.from(await audio.arrayBuffer()))
        const result = transcribe(inputPath, language, audio.name || inputPath)
        try {
          fs.unlinkSync(inputPath)
        } catch {
          // best effort
        }
        return Response.json(result, { status: result.ok ? 200 : 500 })
      } catch (error) {
        return Response.json({ ok: false, error: `Upload failed: ${error instanceof Error ? error.message : String(error)}` }, { status: 500 })
      }
    }

    if (request.method === 'POST' && url.pathname === '/api/look') {
      try {
        const form = await request.formData()
        const image = form.get('image')
        if (!(image instanceof File)) {
          return Response.json({ ok: false, error: 'No image file received.' }, { status: 400 })
        }
        if (image.size > 25 * 1024 * 1024) {
          return Response.json({ ok: false, error: 'Image is too large (limit 25 MB).' }, { status: 413 })
        }
        const ext = (path.extname(image.name).toLowerCase() || '.jpg').replace(/[^a-z0-9.]/g, '')
        const allowed = ['.jpg', '.jpeg', '.png', '.webp', '.gif']
        const safeExt = allowed.includes(ext) ? ext : '.jpg'
        const stamp = new Date().toISOString().replace(/[:.]/g, '-')
        const filename = `phone-${stamp}${safeExt}`
        const savedPath = path.join(inboxDir(), filename)
        fs.writeFileSync(savedPath, Buffer.from(await image.arrayBuffer()))
        const cliPath = savedPath.replace(/\\/g, '/')
        return Response.json({
          ok: true,
          path: savedPath,
          cliCommand: `/look photo`,
          message: `Image saved. In the Freebuff CLI run /look photo (newest photo), or /look ${cliPath}`,
        })
      } catch (error) {
        return Response.json({ ok: false, error: `Upload failed: ${error instanceof Error ? error.message : String(error)}` }, { status: 500 })
      }
    }

    return new Response('Not found', { status: 404 })
  },
})

console.log('Freebuff vision + voice page is running.')
console.log(`Local:  http://localhost:${server.port}`)
for (const url of localUrls()) console.log(`Phone:  ${url}  (same Wi-Fi)`)
console.log(`Inbox:  ${inboxDir()}`)
console.log('Phone microphone in the browser needs HTTPS or localhost. On plain HTTP use the "Record with phone app" button or upload a voice file.')
