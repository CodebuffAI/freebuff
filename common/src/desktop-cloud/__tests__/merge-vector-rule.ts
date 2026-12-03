import type { ArtifactMergeAuthorKind, ArtifactMergeConflict, ArtifactMergeSide } from '../artifact-merge'

/**
 * The server's conflict rule (COD-2067, applied by MP 09; the merge only classifies), as the
 * vectors state it. `mine` is the incoming save (the later one), `theirs` the stored head.
 *
 * Live base (the saver's base was head until moments ago):
 * - whole-body conflict, or one no side choice settles → reject (409);
 * - delete versus edit → the edit wins and the unit is kept (whichever side edited);
 * - Buffy versus a person → the person wins;
 * - competing replacement, and reorder versus edit → the later save (mine) wins.
 * Stale base: every conflict → reject (409). A clean merge commits either way.
 *
 * Assumptions the decided rule leaves open, stated here so MP 09 can confirm or change them in
 * one place: delete-versus-edit's "edit wins" goes before Buffy-versus-person (no unit is lost
 * to an agent's delete or a person's), and reorder-versus-edit follows competing replacement.
 */
export type VectorRuleOutcome = ArtifactMergeSide | 'reject' | 'merged'

export type VectorAuthors = { mine?: ArtifactMergeAuthorKind; theirs?: ArtifactMergeAuthorKind }

export function ruleSide(conflict: ArtifactMergeConflict, base: 'live' | 'stale', authors: VectorAuthors = {}): ArtifactMergeSide | 'reject' {
  if (conflict.class === 'whole_body' || !conflict.settleable) return 'reject'
  if (base === 'stale') return 'reject'
  if (conflict.class === 'delete_vs_edit') return conflict.mine !== undefined ? 'mine' : 'theirs'
  const [m, t] = [authors.mine ?? 'person', authors.theirs ?? 'person']
  if (m !== t) return m === 'person' ? 'mine' : 'theirs'
  return 'mine'
}

/** One outcome for a whole merge: merged when clean; reject when any conflict rejects; else the one side every conflict takes, or a per-key map. */
export function ruleOutcome(
  conflicts: ArtifactMergeConflict[],
  base: 'live' | 'stale',
  authors: VectorAuthors = {},
): VectorRuleOutcome | Record<string, ArtifactMergeSide> {
  if (conflicts.length === 0) return 'merged'
  const sides = conflicts.map((c) => [c.key, ruleSide(c, base, authors)] as const)
  if (sides.some(([, side]) => side === 'reject')) return 'reject'
  const distinct = new Set(sides.map(([, side]) => side))
  if (distinct.size === 1) return sides[0]![1] as ArtifactMergeSide
  return Object.fromEntries(sides) as Record<string, ArtifactMergeSide>
}
