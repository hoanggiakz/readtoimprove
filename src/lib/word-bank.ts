import type { HighlightMetadata, VocabularyDetailDTO } from '@/lib/sentence-slicer';

/** The distinct words of an article, in the order a reader meets them. */
export function collectWordBank(
  sentences: ReadonlyArray<{ vocabularies: HighlightMetadata[] }>
): VocabularyDetailDTO[] {
  const words = new Map<string, VocabularyDetailDTO>();

  for (const { vocabularies } of sentences) {
    // The query returns the words of a sentence in no particular order.
    const inTextOrder = [...vocabularies].sort((a, b) => a.startOffset - b.startOffset);
    for (const { vocabulary } of inTextOrder) {
      if (vocabulary && !words.has(vocabulary.id)) words.set(vocabulary.id, vocabulary);
    }
  }

  return [...words.values()];
}
