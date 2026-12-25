import { describe, expect, it } from 'vitest';
import {
  LESSON_SYSTEM,
  MAX_PHRASES,
  findQuote,
  lessonOutputSchema,
  lessonPrompt,
  planLesson,
  readGrammarPoints,
  type LessonOutput,
  type LessonSentence,
} from '@/lib/lesson/plan';
import { vocabularyKindFromPos } from '@/lib/vocabulary-kind';

const sentences: LessonSentence[] = [
  { id: 's1', textEn: 'The firm, founded in 1998, was taken over by a rival last year.', highlights: [] },
  { id: 's2', textEn: 'Officials said the plan would be pushed back, as talks hinge on funding.', highlights: [{ startOffset: 55, endOffset: 63 }] },
  { id: 's3', textEn: "She is in charge of the bank’s new unit.", highlights: [] },
];

const grammar = (over: Partial<LessonOutput['grammarPoints'][number]> = {}) => ({
  sentence: 1,
  quote: 'founded in 1998',
  title: 'Mệnh đề quan hệ rút gọn',
  pattern: 'N, V3 ..., + V',
  explanationVi: 'Dùng V3 thay cho "which was founded".',
  exampleEn: 'The car, made in Japan, is cheap.',
  exampleVi: 'Chiếc xe, sản xuất tại Nhật, rẻ.',
  ...over,
});

const phrase = (over: Partial<LessonOutput['phrases'][number]> = {}): LessonOutput['phrases'][number] => ({
  sentence: 1,
  text: 'taken over',
  lemma: 'take over',
  kind: 'phrasal_verb',
  meaningVi: 'tiếp quản, thâu tóm',
  ipa: '/teɪk ˈəʊvə/',
  cefrLevel: 'B2',
  exampleEn: 'A new manager took over the team.',
  exampleVi: 'Một quản lý mới đã tiếp quản đội.',
  ...over,
});

describe('findQuote', () => {
  it('ignores case and curly apostrophes and gives offsets of the original', () => {
    const text = sentences[2].textEn;
    const at = findQuote(text, "IN CHARGE OF THE BANK'S");
    expect(at && text.slice(at.start, at.end)).toBe('in charge of the bank’s');
  });

  it('drops trailing punctuation the model added', () => {
    expect(findQuote('Prices rose.', 'Prices rose.')).toEqual({ start: 0, end: 12 });
    expect(findQuote('Prices rose sharply', 'Prices rose,')).toEqual({ start: 0, end: 11 });
  });

  it('with wholeWords, skips a match inside a word', () => {
    expect(findQuote('a takeover of take over', 'take over', { wholeWords: true })).toEqual({ start: 14, end: 23 });
    expect(findQuote('overtaken', 'take', { wholeWords: true })).toBeNull();
  });
});

describe('planLesson', () => {
  it('keeps grammar points whose quote is in the article, with exact offsets', () => {
    const plan = planLesson({ grammarPoints: [grammar()], phrases: [] }, sentences, []);
    expect(plan.grammar).toHaveLength(1);
    const [point] = plan.grammar;
    expect(point.sentenceId).toBe('s1');
    expect(sentences[0].textEn.slice(point.start, point.end)).toBe('founded in 1998');
  });

  it('finds a quote in another sentence when the number is wrong, and drops one that is nowhere', () => {
    const plan = planLesson(
      { grammarPoints: [grammar({ sentence: 3, quote: 'would be pushed back' }), grammar({ quote: 'was invented' })], phrases: [] },
      sentences,
      []
    );
    expect(plan.grammar.map((p) => p.sentenceId)).toEqual(['s2']);
    expect(plan.dropped[0]).toMatch(/not in the article/);
  });

  it('keeps at most two grammar points', () => {
    const plan = planLesson({ grammarPoints: [grammar(), grammar(), grammar()], phrases: [] }, sentences, []);
    expect(plan.grammar).toHaveLength(2);
  });

  it('places phrases as whole words, as phrasal verbs or fixed expressions', () => {
    const plan = planLesson(
      {
        grammarPoints: [grammar()],
        phrases: [phrase(), phrase({ sentence: 3, text: 'in charge of', lemma: 'In Charge Of', kind: 'fixed_expression' })],
      },
      sentences,
      []
    );
    expect(plan.phrases.map((p) => [p.sentenceId, p.highlightedText, p.lemma, p.kind])).toEqual([
      ['s1', 'taken over', 'take over', 'PHRASAL_VERB'],
      ['s3', 'in charge of', 'in charge of', 'FIXED_EXPRESSION'],
    ]);
  });

  it('drops a phrase a Word Bank item covers, one already known, a repeat and a single word', () => {
    const plan = planLesson(
      {
        grammarPoints: [grammar()],
        phrases: [
          phrase({ sentence: 2, text: 'hinge on', lemma: 'hinge on' }), // covered by the highlight at 55-63
          phrase({ sentence: 2, text: 'pushed back', lemma: 'push back' }), // known
          phrase(),
          phrase({ text: 'taken over' }), // same lemma again
          phrase({ text: 'rival', lemma: 'rival' }),
        ],
      },
      sentences,
      ['push back']
    );
    expect(plan.phrases.map((p) => p.lemma)).toEqual(['take over']);
    expect(plan.dropped).toHaveLength(4);
  });

  it('drops phrases a B1 learner already knows, by list or by the level the AI gave', () => {
    const basic: LessonSentence = { id: 'b', textEn: 'According to officials, prices rose because of demand and were taken over.', highlights: [] };
    const plan = planLesson(
      {
        grammarPoints: [grammar({ quote: 'prices rose' })],
        phrases: [
          phrase({ text: 'According to', lemma: 'according to', kind: 'fixed_expression', cefrLevel: 'B1' }),
          phrase({ text: 'because of', lemma: 'because of', kind: 'fixed_expression', cefrLevel: 'B2' }),
          phrase({ text: 'taken over', lemma: 'take over', cefrLevel: 'A2' }),
        ],
      },
      [basic],
      []
    );
    expect(plan.phrases).toEqual([]);
    expect(plan.dropped.filter((d) => d.includes('too basic'))).toHaveLength(3);
    expect(LESSON_SYSTEM).toContain('according to, as well as, rather than');
  });

  it(`keeps at most ${MAX_PHRASES} phrases`, () => {
    const long: LessonSentence = {
      id: 'long',
      textEn: Array.from({ length: 15 }, (_, i) => `set up${i}`).join(' and '),
      highlights: [],
    };
    const phrases = Array.from({ length: 15 }, (_, i) => phrase({ sentence: 1, text: `set up${i}`, lemma: `set up${i}` }));
    expect(planLesson({ grammarPoints: [grammar({ quote: 'set up0' })], phrases }, [long], []).phrases).toHaveLength(MAX_PHRASES);
  });
});

describe('lesson output', () => {
  it('the schema accepts an answer and the stored points read back', () => {
    const output = lessonOutputSchema.parse({ grammarPoints: [grammar()], phrases: [phrase()] });
    const plan = planLesson(output, sentences, []);
    expect(readGrammarPoints(JSON.parse(JSON.stringify(plan.grammar)))).toEqual(plan.grammar);
    expect(readGrammarPoints([{ title: 'broken' }, null])).toEqual([]);
    expect(readGrammarPoints(null)).toEqual([]);
  });

  it('the prompt numbers the sentences and lists the Word Bank', () => {
    expect(lessonPrompt(['A b.', 'C d.'], ['push back'])).toBe('ARTICLE:\n1. A b.\n2. C d.\n\nALREADY IN THE WORD BANK:\n- push back');
    expect(lessonPrompt(['A b.'], [])).toContain('(none)');
  });
});

describe('vocabularyKindFromPos', () => {
  it('maps parts of speech to the kind of Word Bank item', () => {
    expect(vocabularyKindFromPos('Phrasal verb')).toBe('PHRASAL_VERB');
    expect(vocabularyKindFromPos(' idiom ')).toBe('FIXED_EXPRESSION');
    expect(vocabularyKindFromPos('prepositional phrase')).toBe('FIXED_EXPRESSION');
    expect(vocabularyKindFromPos('noun phrase')).toBe('WORD');
    expect(vocabularyKindFromPos(null)).toBe('WORD');
  });
});
