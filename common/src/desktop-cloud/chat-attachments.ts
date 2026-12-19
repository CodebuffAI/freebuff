import { z } from 'zod/v4'
import { PROJECT_FILE_MAX_BYTES, validProjectFileName } from './project-files'

/** Only unscoped ZIP originals get the larger budget. Chat project files keep their own limit. */
export const ARCHIVE_MAX_BYTES = 96 * 1024 * 1024
export const isZipName = (name: string) => /\.zip$/i.test(name)
function withinUploadLimit(file: { name: string; bytes: number; scope?: unknown }) {
  return file.bytes <= PROJECT_FILE_MAX_BYTES || (!file.scope && isZipName(file.name))
}

/** Optional bounded vision/thumbnail derivative stored alongside a large or non-vision image. */
export const chatAttachmentVisionSchema = z
  .object({
    id: z.string().uuid(),
    mediaType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
    bytes: z.number().int().min(1).max(2_000_000),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict()
export type ChatAttachmentVision = z.infer<typeof chatAttachmentVisionSchema>

const fields = {
  id: z.string().uuid(),
  name: z.string().refine(validProjectFileName),
  mediaType: z.string().regex(/^[\w.+-]+\/[\w.+-]+$/).max(120),
  bytes: z.number().int().min(0).max(PROJECT_FILE_MAX_BYTES),
  width: z.number().int().min(1).max(20_000).optional(),
  height: z.number().int().min(1).max(20_000).optional(),
  vision: chatAttachmentVisionSchema.optional(),
}

export const chatAttachmentScopeSchema = z
  .object({ kind: z.enum(['project', 'chat']), id: z.string().min(1).max(200) })
  .strict()
export type ChatAttachmentScope = z.infer<typeof chatAttachmentScopeSchema>

export const chatAttachmentUploadSchema = z
  .object({
    ...fields,
    kind: z.literal('upload'),
    bytes: z.number().int().min(0).max(ARCHIVE_MAX_BYTES),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict()
  .refine(withinUploadLimit)

/** Originals awaiting a new chat, or files already added to its shared sources. */
export const chatAttachmentSchema = z.discriminatedUnion('kind', [
  chatAttachmentUploadSchema,
  z
    .object({
      ...fields,
      kind: z.literal('stored'),
      scope: chatAttachmentScopeSchema,
    })
    .strict(),
])

export type ChatAttachment = z.infer<typeof chatAttachmentSchema>
export type ChatAttachmentUpload = z.infer<typeof chatAttachmentUploadSchema>
export const CHAT_ATTACHMENT_MAX_COUNT = 9
export const CHAT_ATTACHMENT_BATCH_READ_MAX = 32

export const VISION_IMAGE_MEDIA_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
])

export const RASTER_IMAGE_MEDIA_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
])

/** The largest original a turn shows a model as it is; a larger one is shown by its `vision` derivative. */
export const TURN_IMAGE_ORIGINAL_MAX_BYTES = 4 * 1024 * 1024

/**
 * Whether a turn can show this image to a model (web `hydrateTurnImages`): by its bounded
 * `vision` derivative, or a small PNG, JPEG or WebP original. Any other one reaches no model.
 */
export function modelReadableImage(file: { mediaType: string; bytes: number; vision?: unknown }): boolean {
  return Boolean(file.vision) || (
    VISION_IMAGE_MEDIA_TYPES.has(file.mediaType.toLowerCase()) &&
    file.bytes > 0 &&
    file.bytes <= TURN_IMAGE_ORIGINAL_MAX_BYTES
  )
}

const IMAGE_NAME_PATTERN = /\.(?:png|jpe?g|webp|gif|avif|bmp|svg)$/i

export function isImageAttachment(file: { name: string; mediaType?: string }): boolean {
  const type = (file.mediaType ?? '').toLowerCase()
  return (
    type.startsWith('image/') ||
    IMAGE_NAME_PATTERN.test(file.name)
  )
}

export function isPdfAttachmentRef(file: { name: string; mediaType?: string }): boolean {
  return (
    (file.mediaType ?? '').toLowerCase() === 'application/pdf' ||
    /\.pdf$/i.test(file.name)
  )
}

export const chatAttachmentReadVariantSchema = z.enum(['original', 'vision'])
export type ChatAttachmentReadVariant = z.infer<typeof chatAttachmentReadVariantSchema>

export const chatAttachmentPresignUploadRequestSchema = z
  .object({
    name: z.string().refine(validProjectFileName),
    mediaType: z.string().regex(/^[\w.+-]+\/[\w.+-]+$/).max(120),
    bytes: z.number().int().min(1).max(ARCHIVE_MAX_BYTES),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    scope: chatAttachmentScopeSchema.optional(),
  })
  .strict()
  .refine(withinUploadLimit)
export type ChatAttachmentPresignUploadRequest = z.infer<
  typeof chatAttachmentPresignUploadRequestSchema
>

export const chatAttachmentPresignUploadResponseSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('upload'),
      uploadUrl: z.string().url(),
      attachment: chatAttachmentUploadSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('stored'),
      uploadUrl: z.string().url(),
      pendingId: z.string().uuid(),
      mediaType: z.string().regex(/^[\w.+-]+\/[\w.+-]+$/).max(120),
    })
    .strict(),
])
export type ChatAttachmentPresignUploadResponse = z.infer<
  typeof chatAttachmentPresignUploadResponseSchema
>

export const chatAttachmentCommitRequestSchema = z
  .object({
    scope: chatAttachmentScopeSchema,
    id: z.string().uuid(),
    name: z.string().refine(validProjectFileName),
    mediaType: z.string().regex(/^[\w.+-]+\/[\w.+-]+$/).max(120),
    bytes: z.number().int().min(1).max(PROJECT_FILE_MAX_BYTES),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict()
export type ChatAttachmentCommitRequest = z.infer<
  typeof chatAttachmentCommitRequestSchema
>

export const chatAttachmentReadUrlRequestSchema = z
  .object({
    attachment: chatAttachmentSchema,
    variant: chatAttachmentReadVariantSchema.optional(),
    chatId: z.string().min(1).max(200).optional(),
    /** The run of `chatId` whose message carries it: whose files a teammate's upload is in. */
    runId: z.string().min(1).max(200).optional(),
  })
  .strict()
export type ChatAttachmentReadUrlRequest = z.infer<
  typeof chatAttachmentReadUrlRequestSchema
>

export const chatAttachmentReadUrlResponseSchema = z
  .object({
    url: z.string().url(),
  })
  .strict()
export type ChatAttachmentReadUrlResponse = z.infer<
  typeof chatAttachmentReadUrlResponseSchema
>

export const chatAttachmentReadUrlsItemSchema = z
  .object({
    attachment: chatAttachmentSchema,
    variant: chatAttachmentReadVariantSchema.optional(),
    runId: z.string().min(1).max(200).optional(),
  })
  .strict()
export type ChatAttachmentReadUrlsItem = z.infer<
  typeof chatAttachmentReadUrlsItemSchema
>

export const chatAttachmentReadUrlsRequestSchema = z
  .object({
    items: z
      .array(chatAttachmentReadUrlsItemSchema)
      .min(1)
      .max(CHAT_ATTACHMENT_BATCH_READ_MAX),
    chatId: z.string().min(1).max(200).optional(),
  })
  .strict()
export type ChatAttachmentReadUrlsRequest = z.infer<
  typeof chatAttachmentReadUrlsRequestSchema
>

export const chatAttachmentReadUrlsResponseSchema = z
  .object({
    urls: z.array(z.string().url().nullable()),
  })
  .strict()
export type ChatAttachmentReadUrlsResponse = z.infer<
  typeof chatAttachmentReadUrlsResponseSchema
>
