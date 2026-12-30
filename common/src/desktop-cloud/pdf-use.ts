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

/** The PDF engine's actions that have a use of their own (PdfAction in packages/pdf-engine). */
const USE_OF_ACTION: Partial<Record<string, PdfUse>> = {
  editText: 'edited_text',
  editBlock: 'edited_text',
  addText: 'edited_text',
  moveAdded: 'edited_text',
  removeAdded: 'edited_text',
  watermark: 'edited_text',
  headerFooter: 'edited_text',
  addImage: 'edited_pictures',
  moveImage: 'edited_pictures',
  replaceImage: 'edited_pictures',
  removeImage: 'edited_pictures',
  fillFields: 'filled_form',
  sign: 'signed',
  redact: 'redacted',
  rotatePages: 'changed_pages',
  cropPages: 'changed_pages',
  uncropPages: 'changed_pages',
  resizePages: 'changed_pages',
  arrangePages: 'changed_pages',
  insertBlankPages: 'changed_pages',
  insertPdfPages: 'changed_pages',
}

/**
 * What one edit did, each use once. `made_other_edits` only when nothing in it has a use of its own.
 * Unlocking a PDF only comes before an edit, so alone it is no use.
 */
export function pdfUsesOf(actions: readonly { type: string }[]): PdfUse[] {
  if (actions.length && actions.every(({ type }) => type === 'unlock')) return []
  const uses = new Set(actions.flatMap(({ type }) => USE_OF_ACTION[type] ?? []))
  return uses.size ? [...uses] : ['made_other_edits']
}
