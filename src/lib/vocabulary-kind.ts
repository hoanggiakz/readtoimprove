import type { VocabularyKind } from '@prisma/client';

/** Parts of speech that name a phrase learnt as a whole. Keep in step with the 20261225090000 migration. */
const FIXED_EXPRESSION_POS = new Set(['idiom', 'phrase', 'fixed expression', 'expression', 'prepositional phrase', 'verb phrase']);

/** What kind of Word Bank item a part of speech makes: take over is a phrasal verb, in charge of a fixed expression. */
export function vocabularyKindFromPos(pos: string | null | undefined): VocabularyKind {
  const value = pos?.trim().toLowerCase() ?? '';
  if (value === 'phrasal verb') return 'PHRASAL_VERB';
  if (FIXED_EXPRESSION_POS.has(value)) return 'FIXED_EXPRESSION';
  return 'WORD';
}

export const VOCABULARY_KIND_LABELS: Record<VocabularyKind, string> = {
  WORD: 'Từ vựng',
  PHRASAL_VERB: 'Cụm động từ',
  FIXED_EXPRESSION: 'Cụm từ cố định',
};

export function isPhraseKind(kind: VocabularyKind | null | undefined): boolean {
  return kind === 'PHRASAL_VERB' || kind === 'FIXED_EXPRESSION';
}
