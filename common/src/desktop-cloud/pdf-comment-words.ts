import type { ArtifactCommentAnchor } from './artifacts'

type Word = { text: string; quad: readonly (readonly [number, number])[] }
type PdfAnchor = Extract<ArtifactCommentAnchor, { kind: 'pdf' }>

/** The words a PDF comment is on, as the file has them now. Null when it is not on text, or the text is gone. */
export function pdfCommentWords(anchor: PdfAnchor, words: readonly Word[]): string | null {
  const under = words.filter(({ quad }) => {
    const x = quad.reduce((sum, [x]) => sum + x, 0) / quad.length
    const y = quad.reduce((sum, [, y]) => sum + y, 0) / quad.length
    return anchor.lines?.some((line) => x >= line.x && x <= line.x + line.width && y >= line.y && y <= line.y + line.height)
  })
  return under.map(({ text }) => text).join(' ').trim() || null
}
