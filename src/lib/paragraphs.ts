/** Splits sentences, already in reading order, into paragraphs. The first one always opens a paragraph. */
export function groupIntoParagraphs<T extends { startsParagraph: boolean }>(sentences: readonly T[]): T[][] {
  const paragraphs: T[][] = [];
  for (const sentence of sentences) {
    if (sentence.startsParagraph || paragraphs.length === 0) paragraphs.push([sentence]);
    else paragraphs[paragraphs.length - 1].push(sentence);
  }
  return paragraphs;
}

/** Breaks belong to positions, not sentences: moving a sentence must not drag its paragraph break along. */
export function keepBreaksInPlace<T extends { startsParagraph: boolean }>(
  before: readonly { startsParagraph: boolean }[],
  after: readonly T[]
): T[] {
  return after.map((sentence, i) => ({ ...sentence, startsParagraph: before[i]?.startsParagraph ?? false }));
}

/** Removes a sentence. If it opened a paragraph, the next sentence takes over, so paragraphs do not merge. */
export function removeSentence<T extends { id: string; startsParagraph: boolean }>(
  sentences: readonly T[],
  id: string
): T[] {
  const index = sentences.findIndex((sentence) => sentence.id === id);
  if (index === -1) return [...sentences];
  const opensParagraph = sentences[index].startsParagraph;
  return sentences
    .map((sentence, i) => (opensParagraph && i === index + 1 ? { ...sentence, startsParagraph: true } : sentence))
    .filter((sentence) => sentence.id !== id);
}
