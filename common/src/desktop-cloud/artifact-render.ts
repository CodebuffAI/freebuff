import { z } from 'zod/v4'

import { ARTIFACT_ID_PATTERN, ARTIFACT_KINDS, ARTIFACT_MEDIA_UPLOAD_MAX_BYTES, type ArtifactKind } from './artifacts'

/**
 * render_artifact: a picture of an artifact, drawn by the user's open workspace tab, or by a
 * browser the run starts itself when no tab can.
 *
 * The run inserts one `artifact_render` event (the request below). It reaches every open window
 * of the run's user, whichever chat the window shows: over the user's own live line (the
 * notifications stream, opened with `renders=<window>`), and, as before, over the run's stream to
 * a window watching that run. One window draws it:
 *
 * 1. A window that can draw (it runs animation frames) takes the request with
 *    `POST .../picked` and its own name (`window`). The first to ask has it; the others are
 *    refused (409) and leave it alone. A window that cannot draw says so (`POST .../passed`).
 * 2. The window that has it says it is still drawing every ARTIFACT_RENDER_BEAT_MS
 *    (`POST .../beat`, with the step it is on). It renders the kind's bare read-only view
 *    offscreen, rasterises it and posts the PNG to `POST runs/:runId/renders/:eventId/:revision`
 *    (raw bytes), or posts `.../unavailable` with a reason. A video's frames are pictures of
 *    their own: each is posted to `.../frames/:index` (raw bytes), then
 *    `.../:revision/:meta/frames` with their times closes the request. A window that stops being
 *    able to draw midway (it was hidden) gives the request back with `passed`.
 * 3. The bytes wait under the run's own object prefix only until the run reads (and deletes)
 *    them or the request expires; they are never an artifact asset, so they never show in the
 *    asset list or count against its quota.
 *
 * The run draws it itself, in a browser of its own, only when no window does: no window is
 * listening, every listening window passed, none took it within ARTIFACT_RENDER_PICKUP_MS, or
 * the one that took it gave it back, went quiet for ARTIFACT_RENDER_STALE_MS or ran out of time.
 * The browser opens the bare render page (ARTIFACT_RENDER_PAGE_PATH) with a token that opens it
 * once; from then on no window may take the request. The page trades the token for a session
 * that can read that one artifact and answer that one request, and answers as a window does. The
 * run keeps that one page open and gives it its later requests (a new token in the address's
 * fragment), so the page, its code and a video's media are loaded once a run, not once a render.
 * Nothing answers at all: the tool tells the model no render is available and to use the
 * textual checks instead.
 *
 * A window from before `window` names (an older build still open) says `picked` with no name,
 * never `beat` or `passed`, and draws whatever it is told: the run then waits for it as it used
 * to, and the first answer still wins.
 *
 * export_artifact_video is the same request with `export` set: whoever draws it encodes the
 * whole video instead (the editor's own export, in a frame nobody watches) and sends the file
 * in pieces, each through the server to storage (`.../file`, `.../file/parts/:part` with
 * `ARTIFACT_UPLOAD_PIECE_HEADER`, then `.../:revision/file`). The file
 * waits under the run's prefix, like a picture, and the run's owner downloads it from
 * `GET runs/:runId/exports/:eventId/download`. A chat keeps one file for each video: a new export
 * deletes the earlier one, and its link then answers 410.
 */

export const ARTIFACT_RENDER_TOOL_NAME = 'render_artifact'
export const ARTIFACT_RENDER_EVENT_KIND = 'artifact_render'

/** Output width bounds (CSS px of the rendered picture). */
export const ARTIFACT_RENDER_MAX_WIDTH = 1600
export const ARTIFACT_RENDER_MIN_WIDTH = 320
/** A tall picture is cut, never squeezed: at most this many pixels in all. */
export const ARTIFACT_RENDER_MAX_PIXELS = 1600 * 2000
/** One PNG's bytes at most; the client downscales until it fits. */
export const ARTIFACT_RENDER_MAX_BYTES = 1_500_000
/** How long the run waits for a tab to answer. */
export const ARTIFACT_RENDER_TIMEOUT_MS = 20_000
/** A video's tab loads its media and seeks to each time first, so it gets longer. */
export const ARTIFACT_VIDEO_RENDER_TIMEOUT_MS = 60_000
export const artifactRenderTimeoutMs = (kind: ArtifactKind) =>
  kind === 'video' ? ARTIFACT_VIDEO_RENDER_TIMEOUT_MS : ARTIFACT_RENDER_TIMEOUT_MS
/** A window says it has a request within this long, or the run draws it in a browser of its own. */
export const ARTIFACT_RENDER_PICKUP_MS = 5_000
/** The window or page drawing a request says so this often. */
export const ARTIFACT_RENDER_BEAT_MS = 3_000
/** A window that has a request and has said nothing for this long is taken to be gone. */
export const ARTIFACT_RENDER_STALE_MS = 10_000
/**
 * A window's name for itself, made when its page loads: it rides on its live line
 * (`renders=<window>`) and on what it says of a request, so the run can tell its windows apart.
 * It names a page, never a person or a device, and is kept nowhere once the request is over.
 */
export const ARTIFACT_RENDER_WINDOW = /^[A-Za-z0-9_-]{8,64}$/
const renderWindow = z.string().regex(ARTIFACT_RENDER_WINDOW)
/**
 * Where a drawing window or page is, said with its beat: the first time each is said is kept on
 * the request's row, and the run logs how long each took (`artifact_render`).
 */
export const ARTIFACT_RENDER_STEPS = ['loaded', 'mounted', 'media', 'drawn', 'sending'] as const
export type ArtifactRenderStep = (typeof ARTIFACT_RENDER_STEPS)[number]
/** `POST runs/:runId/renders/:eventId/picked`: this window takes the request. No `window`: a build from before names. */
export const artifactRenderPickedSchema = z.object({ window: renderWindow.optional() })
/** `POST .../beat`: still drawing. The render page, which has no name, sends none. */
export const artifactRenderBeatSchema = z.object({ window: renderWindow.optional(), step: z.enum(ARTIFACT_RENDER_STEPS).optional() })
/** `POST .../passed`: this window does not draw it, or stops drawing it. */
export const ARTIFACT_RENDER_PASS_REASONS = ['hidden', 'busy', 'stalled', 'failed', 'closing'] as const
export type ArtifactRenderPassReason = (typeof ARTIFACT_RENDER_PASS_REASONS)[number]
export const artifactRenderPassedSchema = z.object({ window: renderWindow, reason: z.enum(ARTIFACT_RENDER_PASS_REASONS).optional() })
/** Windows whose pass one request keeps: more than a person has open. */
export const ARTIFACT_RENDER_MAX_PASSES = 16
/** One request on a user's live line: what a window needs to find and draw it. */
export const artifactRenderLineSchema = z.object({
  runId: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
  eventId: z.string().regex(/^[1-9]\d{0,18}$/),
  payload: z.unknown(),
})
export type ArtifactRenderLine = { runId: string; eventId: string; payload: unknown }
/** How long the run's own browser gets: it starts, opens the page, loads the artifact and draws. */
export const ARTIFACT_RENDER_BROWSER_TIMEOUT_MS = 75_000
/** The bare page the run's own browser opens; its token rides in the fragment, never in a request line. */
export const ARTIFACT_RENDER_PAGE_PATH = '/artifact-render'
/**
 * The page's token (`frt_`, opens the page once) and the session it is traded for (`frs_`, the
 * page's bearer until the request is answered or expires): the run, the request, and 32 random
 * bytes. Only a hash of either is stored.
 */
const renderCredential = (prefix: string) => new RegExp(`^${prefix}_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\\.([1-9]\\d{0,18})\\.([A-Za-z0-9_-]{43})$`)
export const ARTIFACT_RENDER_PAGE_TOKEN = renderCredential('frt')
export const ARTIFACT_RENDER_SESSION = renderCredential('frs')
/** `POST render-sessions/claim`: the page's one use of its token. */
export const artifactRenderClaimSchema = z.object({ token: z.string().regex(ARTIFACT_RENDER_PAGE_TOKEN) }).strict()
/** How long an export gets in all, whoever draws it (a tab, or the run's own browser after one): every frame is drawn and encoded. */
export const ARTIFACT_EXPORT_TIMEOUT_MS = 10 * 60_000
/** One exported file at most, sent in pieces. */
export const ARTIFACT_EXPORT_MAX_BYTES = ARTIFACT_MEDIA_UPLOAD_MAX_BYTES
/** Exports one run may ask for: each is a whole encode and a file kept with the run. */
export const ARTIFACT_EXPORTS_PER_RUN = 20
export const ARTIFACT_EXPORT_TOOL_NAME = 'export_artifact_video'
/** `POST runs/:runId/renders/:eventId/file`: an exported file of this many bytes is about to be sent. */
export const artifactExportBeginSchema = z.object({ bytes: z.number().int().min(1).max(ARTIFACT_EXPORT_MAX_BYTES) }).strict()
/** `POST runs/:runId/renders/:eventId/file` answers this: what names the begun upload in storage. */
export type ArtifactExportBegun = { storage: string }
/** `POST runs/:runId/renders/:eventId/:revision/file`: every piece is in. `storage` is the begin's own answer. */
export const artifactExportFinishSchema = z
  .object({ storage: z.string().min(1).max(1024), bytes: z.number().int().min(1).max(ARTIFACT_EXPORT_MAX_BYTES) })
  .strict()
/** Frames of a video one render shows, each a picture of its own. */
export const ARTIFACT_RENDER_MAX_TIMES = 8
/**
 * The longer side of a video frame's picture: a 16:9 scene comes out 1280×720, large enough to
 * read its text and check its layout. A frame is never drawn smaller to fit the byte cap: it is
 * a JPEG, which holds a whole frame well inside ARTIFACT_RENDER_MAX_BYTES.
 */
export const ARTIFACT_RENDER_FRAME_SIDE = 1280
/**
 * Renders one run may ask for, and their bytes in all: a video is checked after each scene, so a
 * build takes dozens of looks, and one look is up to ARTIFACT_RENDER_MAX_TIMES pictures.
 */
export const ARTIFACT_RENDERS_PER_RUN = 100
export const ARTIFACT_RENDER_BYTES_PER_RUN = 250_000_000

const id = z.string().min(1).max(128)

/**
 * What to draw. Every key is optional and the kind decides which apply; nothing (or
 * `overview`) draws the kind's default view. Plain optional keys, never a union, so every model
 * provider accepts the schema.
 */
export const artifactRenderTargetSchema = z
  .object({
    /** Slides: a contact sheet of the deck. Design: every board of the first page. Whiteboard, data, doc: the whole artifact. */
    overview: z.boolean().optional(),
    /** Slides: one slide at its design size. */
    slideId: id.optional(),
    /** Slides: crop the rendered slide to the selected elements and/or layout image. */
    composition: z.literal(true).optional(),
    region: z.literal('image').optional(),
    /** Design: one board. */
    boardId: id.optional(),
    /** Design: the authored breakpoint on that board. Output width only scales the PNG. */
    breakpoint: id.optional(),
    /** Data: one block (kpi, chart, table). Doc: start at this block (its outline id). */
    blockId: id.optional(),
    /** Sheet: the tab (its id or name); doc: the tab. */
    tabId: id.optional(),
    /** Sheet: an A1 range such as A1:F20 (capped to 60 rows × 20 columns). */
    range: z.string().regex(/^\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6}(?::\$?[A-Za-z]{1,3}\$?[1-9]\d{0,6})?$/).optional(),
    /** Whiteboard: crop to these elements. Design: crop the board to these nodes. */
    elementIds: z.array(id).min(1).max(50).optional(),
    /** Video: the frames at these seconds, in one picture. None: frames spread over the video. */
    times: z.array(z.number().min(0).max(86_400)).min(1).max(ARTIFACT_RENDER_MAX_TIMES).optional(),
  })
  .strict()
export type ArtifactRenderTarget = z.infer<typeof artifactRenderTargetSchema>

/** The `artifact_render` event's payload: what a tab needs to draw it, and no content. */
export const artifactRenderRequestSchema = z.object({
  artifactId: z.string().regex(ARTIFACT_ID_PATTERN),
  kind: z.enum(ARTIFACT_KINDS),
  /** The revision the run read; the tab renders what it loads and reports that revision. */
  revision: z.number().int().positive(),
  target: artifactRenderTargetSchema,
  width: z.number().int().min(ARTIFACT_RENDER_MIN_WIDTH).max(ARTIFACT_RENDER_MAX_WIDTH),
  /** A video: encode the whole video and send the file, instead of pictures (export_artifact_video). */
  export: z.literal(true).optional(),
  /** An export: the file's size at most, met by lowering the picture's bitrate. None: ARTIFACT_EXPORT_MAX_BYTES. */
  maxBytes: z.number().int().min(1).max(ARTIFACT_EXPORT_MAX_BYTES).optional(),
  /** The run has no browser of its own: a window that is hidden draws it all the same, as well as it can. */
  alone: z.literal(true).optional(),
  /** The run's user: a tab signed in as anyone else ignores the request. */
  userId: z.string().min(1).max(128),
  /** Epoch ms. A tab never starts a request past it (a replayed transcript). */
  expiresAt: z.number().int().positive(),
})
export type ArtifactRenderRequest = z.infer<typeof artifactRenderRequestSchema>

/** Why a tab did not draw it. The model hears the reason and falls back to the textual checks. */
export const ARTIFACT_RENDER_UNAVAILABLE = [
  'not_readable',
  'unsupported_target',
  'render_failed',
  'too_large',
] as const
export type ArtifactRenderUnavailable = (typeof ARTIFACT_RENDER_UNAVAILABLE)[number]
export const artifactRenderUnavailableSchema = z.object({
  reason: z.enum(ARTIFACT_RENDER_UNAVAILABLE),
  /** One line for the model (e.g. "no slide with id intro"). */
  detail: z.string().max(300).optional(),
})

/**
 * What the tab found while it drew (a video's problems: an error in the code as it ran, a file
 * that did not load, text off the picture), one line each for the model. Posted before the
 * picture, to `POST runs/:runId/renders/:eventId/notes`, and kept on the request's row.
 */
export const artifactRenderNotesSchema = z.object({ notes: z.array(z.string().min(1).max(300)).max(30) }).strict()

/** What a picture may be missing, told to the model with it. */
export type RenderMeta = { missingImages: number; fontsMissing: boolean; hidden: boolean; cut: boolean }

/** `m<missing images>f<fonts missing>h<tab hidden>c<cut>`: the answer path's last segment. */
export function renderMetaSegment(meta: RenderMeta): string {
  return `m${Math.min(999, Math.max(0, Math.round(meta.missingImages)))}f${meta.fontsMissing ? 1 : 0}h${meta.hidden ? 1 : 0}c${meta.cut ? 1 : 0}`
}
export const RENDER_META_SEGMENT = /^m(\d{1,3})f([01])h([01])c([01])$/
export function parseRenderMeta(segment: string): RenderMeta | null {
  const match = RENDER_META_SEGMENT.exec(segment)
  return match ? { missingImages: Number(match[1]), fontsMissing: match[2] === '1', hidden: match[3] === '1', cut: match[4] === '1' } : null
}

/** A video's frames, closed by the tab once every one is posted: their times, in order. */
export const artifactRenderFramesSchema = z
  .object({ times: z.array(z.number().min(0).max(86_400)).min(1).max(ARTIFACT_RENDER_MAX_TIMES) })
  .strict()

/** One posted frame, as the row keeps it until the request is closed. */
export type ArtifactRenderFrame = { width: number; height: number; bytes: number; mediaType: 'image/png' | 'image/jpeg' }

/** What the row keeps once answered: a pointer, never the bytes. */
export type ArtifactRenderAnswer =
  | { image: { key: string; width: number; height: number; bytes: number; revision: number; meta: RenderMeta } }
  | { frames: { times: number[]; revision: number; meta: RenderMeta } }
  /** An export: the file is in storage under the run's prefix, its type read from its own bytes. */
  | { file: { bytes: number; mediaType: 'video/mp4' | 'video/webm'; revision: number } }
  | { unavailable: z.infer<typeof artifactRenderUnavailableSchema> }
  | { expired: true }

export const isRenderKind = (kind: string): kind is ArtifactKind => (ARTIFACT_KINDS as readonly string[]).includes(kind)

/**
 * The output size for content `w`×`h` drawn at `width`: the width capped to the bounds, the
 * height following the aspect, and the picture cut (never squeezed) to the pixel budget.
 * `scale` maps content px to output px; `cropHeight` is the content height that fits.
 */
export function fitRenderSize(
  contentWidth: number,
  contentHeight: number,
  width: number = contentWidth,
): { width: number; height: number; scale: number; cropHeight: number; cut: boolean } {
  const w = Math.max(1, contentWidth)
  const h = Math.max(1, contentHeight)
  const outWidth = Math.round(Math.min(ARTIFACT_RENDER_MAX_WIDTH, Math.max(ARTIFACT_RENDER_MIN_WIDTH, width)))
  const scale = outWidth / w
  const maxHeight = Math.max(1, Math.floor(ARTIFACT_RENDER_MAX_PIXELS / outWidth))
  const fullHeight = Math.max(1, Math.round(h * scale))
  const height = Math.min(fullHeight, maxHeight)
  return { width: outWidth, height, scale, cropHeight: Math.min(h, height / scale), cut: fullHeight > maxHeight }
}

/**
 * The next scale to try when an encoded picture came out `bytes` long against `limit`: area,
 * and so roughly bytes, goes with the square of the scale, with a margin so one retry usually
 * fits. Null once it fits, or when another try would drop under the minimum width.
 */
export function shrinkForBytes(bytes: number, limit: number, width: number): number | null {
  if (bytes <= limit) return null
  const factor = Math.sqrt(limit / bytes) * 0.9
  const next = Math.floor(width * Math.min(factor, 0.9))
  return next >= ARTIFACT_RENDER_MIN_WIDTH / 2 ? next / width : null
}

/**
 * A PNG's size from its IHDR chunk, or null when the bytes are not a PNG. The server checks
 * this itself rather than trusting what a client says it drew.
 */
export function pngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
  if (bytes.length < 33 || signature.some((value, index) => bytes[index] !== value)) return null
  // Length (13), then "IHDR".
  if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  return width > 0 && height > 0 ? { width, height } : null
}

/**
 * A JPEG's size from its frame header, or null when the bytes are not a JPEG. As with a PNG, the
 * server reads this itself.
 */
export function jpegDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let at = 2
  while (at + 8 < bytes.length) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1]!
    // Fill bytes before a marker.
    if (marker === 0xff) {
      at++
      continue
    }
    const length = (bytes[at + 2]! << 8) | bytes[at + 3]!
    if (length < 2) return null
    // A start of frame (SOF0 to SOF15), which is not a table (DHT, DAC) or the reserved JPG.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = (bytes[at + 5]! << 8) | bytes[at + 6]!
      const width = (bytes[at + 7]! << 8) | bytes[at + 8]!
      return width > 0 && height > 0 ? { width, height } : null
    }
    at += 2 + length
  }
  return null
}

/** A posted frame's type and size, read from its own bytes: a PNG or a JPEG, or null. */
export function renderFrameDimensions(bytes: Uint8Array): { width: number; height: number; mediaType: 'image/png' | 'image/jpeg' } | null {
  const png = pngDimensions(bytes)
  if (png) return { ...png, mediaType: 'image/png' }
  const jpeg = jpegDimensions(bytes)
  return jpeg ? { ...jpeg, mediaType: 'image/jpeg' } : null
}
