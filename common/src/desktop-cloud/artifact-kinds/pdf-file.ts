import { z } from 'zod/v4'

import { ARTIFACT_ASSET_ID_PATTERN, ARTIFACT_PDF_MAX_PAGES } from '../artifacts'

export const pdfFileBodySchema = z.strictObject({
  version: z.literal(2),
  pages: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(64),
        width: z.number().positive(),
        height: z.number().positive(),
      }),
    )
    .max(ARTIFACT_PDF_MAX_PAGES)
    .refine((pages) => new Set(pages.map(({ id }) => id)).size === pages.length, 'Page ids must be unique'),
})
export type PdfFileBody = z.infer<typeof pdfFileBodySchema>

export const EMPTY_PDF_FILE_BODY: PdfFileBody = { version: 2, pages: [] }

function parsed(body: string): unknown {
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}

export function parsePdfFileBody(body: string): PdfFileBody | null {
  return pdfFileBodySchema.safeParse(parsed(body)).data ?? null
}

const pdfV1SourcesSchema = z.object({
  version: z.literal(1),
  sources: z.tuple([z.object({ assetId: z.string().regex(ARTIFACT_ASSET_ID_PATTERN) })]),
})

export function pdfV1OriginalAssetId(body: string): string | null {
  return pdfV1SourcesSchema.safeParse(parsed(body)).data?.sources[0].assetId ?? null
}
