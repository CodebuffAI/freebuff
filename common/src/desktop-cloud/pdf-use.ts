/**
 * What someone did with a PDF: the `pdf_use` property of `freebuff.artifact_usage`, sent only for
 * PDFs. The PDF editor card on the KPI wall shows these words as they are, so keep them plain.
 * Opening, uploading, attaching, reading, undo and redo are no use and carry none.
 */
export const PDF_USES = [
  'made_new_pdf',
  'edited_text',
  'edited_pictures',
  'filled_form',
  'signed',
  'redacted',
  'changed_pages',
  'commented',
  /** An edit that is none of the above, such as a link or a highlight. */
  'made_other_edits',
] as const
export type PdfUse = (typeof PDF_USES)[number]
