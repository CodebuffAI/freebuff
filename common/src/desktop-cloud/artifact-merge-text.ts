/**
 * Three-way merge of one piece of text (a doc block's Markdown), diff3-style over word tokens:
 * a run of letters or digits is one token, as is each run of spaces and each other character
 * (and each Han, Hiragana or Katakana character, which run on without spaces). Each side's
 * changes are hunks over base's tokens; hunks of the two sides that overlap (or two insertions
 * at one spot) must be identical, else the text conflicts; so must hunks that touch end to start
 * (typing right after a word the other side replaced is an edit of that word). Words are kept
 * apart by their space tokens, so edits to different words, even neighbours, both land: two
 * people typing in different sentences of one paragraph both keep their words, and two people
 * rewriting the same word do not get a blend of letters.
 *
 * Bounded: past `MAX_TEXT_CELLS` cells of the alignment table it gives up (`null`), and the
 * caller treats the block as one unit.
 */

/** Above this many cells of one side's token alignment, the text is not merged inside. */
export const MAX_TEXT_CELLS = 4_000_000

const TOKEN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}\p{M}_]+|\s+|[\s\S]/gu

export function textTokens(text: string): string[] {
  return text.match(TOKEN) ?? []
}

/** Base tokens `start`..`end` replaced by `tokens` (an insertion when start === end). */
type TextHunk = { start: number; end: number; tokens: string[] }

export type TextMerge =
  | { ok: true; text: string }
  /** `ranges`: the clashing base character ranges, `[start, end)`. */
  | { ok: false; ranges: Array<[number, number]> }

export function mergeText(base: string, mine: string, theirs: string): TextMerge | null {
  if (mine === base || mine === theirs) return { ok: true, text: theirs }
  if (theirs === base) return { ok: true, text: mine }
  const b = textTokens(base)
  const mh = textHunks(b, textTokens(mine))
  const th = textHunks(b, textTokens(theirs))
  if (!mh || !th) return null
  type Sided = TextHunk & { side: 0 | 1 }
  const all: Sided[] = [...mh.map((h) => ({ ...h, side: 0 as const })), ...th.map((h) => ({ ...h, side: 1 as const }))]
  all.sort((x, y) => x.start - y.start || x.end - x.start - (y.end - y.start) || x.side - y.side)
  const runs: Sided[][] = []
  for (const h of all) {
    const run = runs[runs.length - 1]
    if (run && run.some((other) => overlaps(h, other))) run.push(h)
    else runs.push([h])
  }
  const offsets = [0]
  for (const token of b) offsets.push(offsets[offsets.length - 1]! + token.length)
  const chosen: TextHunk[] = []
  const ranges: Array<[number, number]> = []
  for (const run of runs) {
    const m = run.filter((h) => h.side === 0)
    const t = run.filter((h) => h.side === 1)
    if (m.length === 0 || t.length === 0 || (m.length === t.length && m.every((h, i) => sameHunk(h, t[i]!)))) {
      chosen.push(...(m.length ? m : t))
      continue
    }
    const start = Math.min(...run.map((h) => h.start))
    const end = Math.max(...run.map((h) => h.end))
    ranges.push([offsets[start]!, offsets[end]!])
  }
  if (ranges.length) return { ok: false, ranges }
  chosen.sort((x, y) => x.start - y.start || x.end - x.start - (y.end - y.start))
  let out = ''
  let pos = 0
  for (const h of chosen) {
    out += b.slice(pos, Math.max(pos, h.start)).join('') + h.tokens.join('')
    pos = Math.max(pos, h.end)
  }
  return { ok: true, text: out + b.slice(pos).join('') }
}

/**
 * A stretch of base lines both sides changed in different ways, with what each side made of it.
 * Null: the side removed the lines and put nothing in their place.
 */
export type LineClash = { start: number; end: number; base: string; mine: string | null; theirs: string | null }

/**
 * Three-way merge of code, by lines. A change by one side alone is taken. Changes that only
 * touch (one side's new lines next to lines the other changed) are both taken. Where both sides
 * changed the same lines, in this order: the same change is taken once; new lines both sides put
 * at one spot are both kept, theirs first (two people each adding an element); changes to
 * different words of those lines are merged by words (`mergeText`); anything else is a clash, and
 * `settle` gives the lines to use (null: none). Null past the alignment cap.
 *
 * The result is text, not checked code: the caller checks it before it is kept.
 */
export function mergeLines(
  base: string,
  mine: string,
  theirs: string,
  settle: (clash: LineClash) => string | null,
): string | null {
  if (mine === base || mine === theirs) return theirs
  if (theirs === base) return mine
  const b = base.split('\n')
  const keys = new Map<string, LineKey>()
  const split = (hunks: TextHunk[] | null) => hunks?.flatMap((h) => splitHunk(b, h, keys)) ?? null
  const mh = split(lineHunks(b, mine.split('\n')))
  const th = split(lineHunks(b, theirs.split('\n')))
  if (!mh || !th) return null
  type Sided = TextHunk & { side: 0 | 1 }
  const all: Sided[] = [...mh.map((h) => ({ ...h, side: 0 as const })), ...th.map((h) => ({ ...h, side: 1 as const }))]
  // By place; at one place new lines go before a change of the line they sit above, and theirs
  // before mine.
  all.sort((x, y) => x.start - y.start || x.end - x.start - (y.end - y.start) || y.side - x.side)
  const runs: Sided[][] = []
  for (const h of all) {
    const run = runs[runs.length - 1]
    if (run && run.some((other) => other.side !== h.side && linesOverlap(h, other))) run.push(h)
    else runs.push([h])
  }
  const out: string[] = []
  let pos = 0
  /** Base lines `start`..`end` as one side left them. */
  const applied = (hunks: TextHunk[], start: number, end: number): string[] => {
    const lines: string[] = []
    let at = start
    for (const h of hunks) {
      lines.push(...b.slice(at, h.start), ...h.tokens)
      at = h.end
    }
    return [...lines, ...b.slice(at, end)]
  }
  for (const run of runs) {
    const m = run.filter((h) => h.side === 0)
    const t = run.filter((h) => h.side === 1)
    const start = Math.min(...run.map((h) => h.start))
    const end = Math.max(...run.map((h) => h.end))
    out.push(...b.slice(pos, start))
    pos = end
    if (m.length === 0 || t.length === 0 || (m.length === t.length && m.every((h, i) => sameHunk(h, t[i]!)))) {
      out.push(...applied(m.length ? m : t, start, end))
      continue
    }
    if (start === end) {
      // Both only added lines here: each side's block is kept whole, theirs first. A block that
      // holds the other's lines already (the same lines sent twice, one with more) stands alone.
      const [tt, tm] = [t.flatMap((h) => h.tokens), m.flatMap((h) => h.tokens)]
      out.push(...(holdsLines(tm, tt) ? tm : holdsLines(tt, tm) ? tt : [...tt, ...tm]))
      continue
    }
    const mineLines = applied(m, start, end)
    const theirLines = applied(t, start, end)
    const clash: LineClash = {
      start,
      end,
      base: b.slice(start, end).join('\n'),
      mine: mineLines.length ? mineLines.join('\n') : null,
      theirs: theirLines.length ? theirLines.join('\n') : null,
    }
    // A side that removed the lines changed no word of them: that is the caller's to settle.
    // Word merge needs the same lines on both sides; an added or removed line is a line-level
    // change, and merging its words across line boundaries can splice two lines together.
    const lineCount = clash.base.split('\n').length
    const words =
      clash.mine === null ||
      clash.theirs === null ||
      clash.mine.split('\n').length !== lineCount ||
      clash.theirs.split('\n').length !== lineCount
        ? null
        : mergeText(clash.base, clash.mine, clash.theirs)
    const lines = words?.ok ? words.text : settle(clash)
    if (lines !== null) out.push(...lines.split('\n'))
  }
  return [...out, ...b.slice(pos)].join('\n')
}

/** Whether `small` is a run of lines inside `big`. */
function holdsLines(big: string[], small: string[]): boolean {
  for (let at = 0; at + small.length <= big.length; at += 1) if (small.every((line, i) => big[at + i] === line)) return true
  return false
}

/** What tells a line apart from its neighbours: the id of the element it opens, or else its words. */
type LineKey = { id: string | null; words: string[] }

const LINE_ID = /\bid=(?:"([^"\n]+)"|'([^'\n]+)')/

function lineKey(line: string, keys: Map<string, LineKey>): LineKey {
  let key = keys.get(line)
  if (!key) {
    const id = LINE_ID.exec(line)
    key = { id: id ? (id[1] ?? id[2]!) : null, words: line.match(/[\p{L}\p{N}_$#.-]+/gu) ?? [] }
    keys.set(line, key)
  }
  return key
}

/** One line edited into the other: the same element id, or with no id on either, half their words shared. */
function sameLineEdited(a: LineKey, b: LineKey): boolean {
  if (a.id !== null || b.id !== null) return a.id === b.id
  if (a.words.length === 0 || b.words.length === 0) return false
  const left = [...b.words]
  let shared = 0
  for (const word of a.words) {
    const at = left.indexOf(word)
    if (at < 0) continue
    left.splice(at, 1)
    shared += 1
  }
  return shared * 4 >= a.words.length + b.words.length
}

/** Past this many line pairs a changed stretch is kept as one hunk. */
const MAX_SPLIT_CELLS = 40_000

/**
 * A stretch of changed lines as the smallest changes that make it. `textHunks` joins every
 * changed line that touches another into one hunk, so a prop changed on one line next to a line
 * the same side added is one change of both; a side that changed only one of those lines would
 * then clash with all of it. Here each base line is paired with the line it became
 * (`sameLineEdited`), in order: a pair is its own one-line change, and the lines between two
 * pairs are a change of their own. Lines only removed stay one change: an element removed is
 * one unit, whatever the other side did inside it.
 */
function splitHunk(base: string[], h: TextHunk, keys: Map<string, LineKey>): TextHunk[] {
  const n = h.end - h.start
  const m = h.tokens.length
  if (n === 0 || m === 0 || (n === 1 && m === 1) || n * m > MAX_SPLIT_CELLS) return [h]
  const from = base.slice(h.start, h.end).map((line) => lineKey(line, keys))
  const to = h.tokens.map((line) => lineKey(line, keys))
  const out: TextHunk[] = []
  /** Base lines `bi`..`bj` of the stretch replaced by its new lines `ti`..`tj`, with no pair among them. */
  const unpaired = (bi: number, bj: number, ti: number, tj: number) => {
    if (bi < bj || ti < tj) out.push({ start: h.start + bi, end: h.start + bj, tokens: h.tokens.slice(ti, tj) })
  }
  const width = m + 1
  const lcs = new Uint16Array((n + 1) * width)
  const paired = (i: number, j: number) => sameLineEdited(from[i]!, to[j]!)
  for (let i = n - 1; i >= 0; i -= 1)
    for (let j = m - 1; j >= 0; j -= 1)
      lcs[i * width + j] = paired(i, j) ? lcs[(i + 1) * width + j + 1]! + 1 : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!)
  let [i, j, pi, pj] = [0, 0, 0, 0]
  while (i < n && j < m) {
    if (paired(i, j) && lcs[i * width + j] === lcs[(i + 1) * width + j + 1]! + 1) {
      unpaired(pi, i, pj, j)
      if (base[h.start + i] !== h.tokens[j]) out.push({ start: h.start + i, end: h.start + i + 1, tokens: [h.tokens[j]!] })
      i += 1
      j += 1
      ;[pi, pj] = [i, j]
    } else if (lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!) i += 1
    else j += 1
  }
  unpaired(pi, n, pj, m)
  return out
}

/**
 * The hunks turning `base` lines into `side` lines. Within the alignment cap this is `textHunks`.
 * Past it (thousands of lines changed from top to bottom) the lines found once on each side, in
 * the same order, are fixed points, and only the lines between two of them are aligned: code has
 * few repeated lines, so the gaps are small. Null when a gap is still past the cap.
 */
function lineHunks(base: string[], side: string[]): TextHunk[] | null {
  const out: TextHunk[] = []
  const align = (b0: number, b1: number, s0: number, s1: number): boolean => {
    while (b0 < b1 && s0 < s1 && base[b0] === side[s0]) {
      b0 += 1
      s0 += 1
    }
    while (b0 < b1 && s0 < s1 && base[b1 - 1] === side[s1 - 1]) {
      b1 -= 1
      s1 -= 1
    }
    if (b0 === b1 && s0 === s1) return true
    if (b0 === b1 || s0 === s1) {
      out.push({ start: b0, end: b1, tokens: side.slice(s0, s1) })
      return true
    }
    if ((b1 - b0 + 1) * (s1 - s0 + 1) <= MAX_TEXT_CELLS) {
      const hunks = textHunks(base.slice(b0, b1), side.slice(s0, s1))
      if (!hunks) return false
      for (const h of hunks) out.push({ start: h.start + b0, end: h.end + b0, tokens: h.tokens })
      return true
    }
    // Lines found once in each range, paired; the longest run of pairs in one order are the fixed points.
    const seen = new Map<string, { b: number; s: number; bn: number; sn: number }>()
    for (let i = b0; i < b1; i += 1) {
      const entry = seen.get(base[i]!)
      if (entry) entry.bn += 1
      else seen.set(base[i]!, { b: i, s: -1, bn: 1, sn: 0 })
    }
    for (let j = s0; j < s1; j += 1) {
      const entry = seen.get(side[j]!)
      if (!entry) continue
      entry.sn += 1
      entry.s = j
    }
    const pairs = [...seen.values()].filter((e) => e.bn === 1 && e.sn === 1).sort((x, y) => x.b - y.b)
    if (pairs.length === 0) return false
    const tails: number[] = []
    const before = new Array<number>(pairs.length).fill(-1)
    for (let k = 0; k < pairs.length; k += 1) {
      let lo = 0
      let hi = tails.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (pairs[tails[mid]!]!.s < pairs[k]!.s) lo = mid + 1
        else hi = mid
      }
      if (lo > 0) before[k] = tails[lo - 1]!
      tails[lo] = k
    }
    const fixed: Array<{ b: number; s: number }> = []
    for (let k = tails[tails.length - 1]!; k >= 0; k = before[k]!) fixed.push(pairs[k]!)
    fixed.reverse()
    let [pb, ps] = [b0, s0]
    for (const point of fixed) {
      if (!align(pb, point.b, ps, point.s)) return false
      ;[pb, ps] = [point.b + 1, point.s + 1]
    }
    return align(pb, b1, ps, s1)
  }
  return align(0, base.length, 0, side.length) ? out : null
}

/**
 * Lines both hunks change: a shared base line, new lines put inside the other's changed lines,
 * or new lines both put at one spot. New lines at the edge of the other's change are not.
 */
function linesOverlap(a: TextHunk, b: TextHunk): boolean {
  if (a.start === a.end && b.start === b.end) return a.start === b.start
  return a.start < b.end && b.start < a.end
}

/** Overlapping or touching: an insertion at the edge of the other side's replaced word is that word's edit too. */
function overlaps(a: TextHunk, b: TextHunk): boolean {
  return a.start <= b.end && b.start <= a.end
}

const sameHunk = (a: TextHunk, b: TextHunk) =>
  a.start === b.start && a.end === b.end && a.tokens.length === b.tokens.length && a.tokens.every((token, i) => token === b.tokens[i])

/** The hunks turning `base` into `side` (longest common subsequence of tokens), or null past the cap. */
function textHunks(base: string[], side: string[]): TextHunk[] | null {
  let prefix = 0
  while (prefix < base.length && prefix < side.length && base[prefix] === side[prefix]) prefix += 1
  let suffix = 0
  while (suffix < base.length - prefix && suffix < side.length - prefix && base[base.length - 1 - suffix] === side[side.length - 1 - suffix])
    suffix += 1
  const rows = base.length - prefix - suffix
  const cols = side.length - prefix - suffix
  if (rows === 0 && cols === 0) return []
  if ((rows + 1) * (cols + 1) > MAX_TEXT_CELLS) return null
  const width = cols + 1
  const lcs = new Uint32Array((rows + 1) * width)
  for (let i = rows - 1; i >= 0; i -= 1)
    for (let j = cols - 1; j >= 0; j -= 1)
      lcs[i * width + j] =
        base[prefix + i] === side[prefix + j] ? lcs[(i + 1) * width + j + 1]! + 1 : Math.max(lcs[(i + 1) * width + j]!, lcs[i * width + j + 1]!)
  const out: TextHunk[] = []
  let i = 0
  let j = 0
  let [hi, hj] = [0, 0]
  const flush = () => {
    if (i > hi || j > hj) out.push({ start: prefix + hi, end: prefix + i, tokens: side.slice(prefix + hj, prefix + j) })
  }
  while (i < rows || j < cols) {
    if (i < rows && j < cols && base[prefix + i] === side[prefix + j]) {
      flush()
      i += 1
      j += 1
      ;[hi, hj] = [i, j]
    } else if (j >= cols || (i < rows && lcs[(i + 1) * width + j]! >= lcs[i * width + j + 1]!)) i += 1
    else j += 1
  }
  flush()
  return out
}
