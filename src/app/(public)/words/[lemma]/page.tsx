import React from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowRight, BookOpen, ChevronLeft, Info } from 'lucide-react';
import { CefrBadge } from '@/components/ui/cefr-badge';
import { JsonLd } from '@/components/seo/json-ld';
import { SpeakWordButton } from '@/components/reader/speak-word-button';
import { KnownWordButton } from '@/components/learner/known-word-button';
import { CountOnMount } from '@/components/activity/count-on-mount';
import { getWordPageData, type WordPageData, type WordSighting } from '@/lib/lexicon/queries';
import { wordHref } from '@/lib/glossary/tokens';

interface WordPageProps {
  params: Promise<{ lemma: string }>;
}

// Same for every visitor; refreshed with the rest of the public pages
// (src/lib/public-cache.ts). Nothing here ever calls Gemini: words without
// data are a 404.
export const revalidate = 600;

export function generateStaticParams(): Array<{ lemma: string }> {
  return [];
}

function decodeParam(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function summary(data: WordPageData): string {
  const meaning = data.lexeme?.meaningVi ?? data.glossaryMeaning?.meaningVi ?? '';
  const pos = data.lexeme?.pos ?? data.glossaryMeaning?.pos;
  return [pos ? `(${pos})` : '', meaning].filter(Boolean).join(' ');
}

export async function generateMetadata({ params }: WordPageProps): Promise<Metadata> {
  const lemma = decodeParam((await params).lemma).toLowerCase();
  const data = await getWordPageData(lemma);
  if (!data) return { title: 'Không tìm thấy từ' };

  const title = `${lemma} nghĩa là gì? Đồng nghĩa, trái nghĩa, ví dụ`;
  const description = `“${lemma}” ${summary(data)}. Từ đồng nghĩa, trái nghĩa, cụm từ hay đi kèm và câu ví dụ song ngữ Anh–Việt.`.slice(0, 300);
  return {
    title,
    description,
    alternates: { canonical: wordHref(lemma) },
    // Pages with no dictionary entry yet are thin; keep them out of search.
    robots: data.lexeme ? undefined : { index: false, follow: true },
    openGraph: { title: `${title} | ReadToImprove`, description, url: wordHref(lemma), type: 'article' },
  };
}

function WordChip({ word, linked }: { word: string; linked: boolean }) {
  const className =
    'inline-flex items-center rounded-full border px-3 py-1 text-sm font-medium transition-colors';
  if (!linked) {
    return <span className={`${className} border-border text-foreground/80`}>{word}</span>;
  }
  return (
    <Link
      href={wordHref(word)}
      className={`${className} border-primary/30 bg-primary/5 text-primary hover:bg-primary/10`}
    >
      {word}
    </Link>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-lg font-bold tracking-tight text-foreground">{title}</h2>
      {children}
    </section>
  );
}

function MarkedText({ sighting }: { sighting: WordSighting }) {
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  sighting.marks.forEach(([start, end], i) => {
    if (start < cursor) return;
    parts.push(sighting.textEn.slice(cursor, start));
    parts.push(
      <mark key={i} className="rounded bg-amber-200/70 px-0.5 text-foreground dark:bg-amber-500/25">
        {sighting.textEn.slice(start, end)}
      </mark>,
    );
    cursor = end;
  });
  parts.push(sighting.textEn.slice(cursor));
  return <>{parts}</>;
}

export default async function WordPage({ params }: WordPageProps) {
  // /words/Rise shows the page of "rise"; its canonical link names the lower-case URL.
  const lemma = decodeParam((await params).lemma).toLowerCase();

  const data = await getWordPageData(lemma);
  if (!data) notFound();

  const { lexeme, glossaryMeaning, sightings, articleCount } = data;
  const linked = new Set(data.linkedWords);
  const pos = lexeme?.pos ?? glossaryMeaning?.pos ?? null;
  const ipa = lexeme?.ipa ?? glossaryMeaning?.ipa ?? null;
  const meaningVi = lexeme?.meaningVi ?? glossaryMeaning?.meaningVi ?? '';

  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '');
  const termSchema = {
    '@context': 'https://schema.org',
    '@type': 'DefinedTerm',
    name: lemma,
    description: [meaningVi, lexeme?.definitionEn].filter(Boolean).join(' — '),
    url: `${baseUrl}${wordHref(lemma)}`,
    inDefinedTermSet: { '@type': 'DefinedTermSet', name: 'ReadToImprove: từ vựng tiếng Anh', url: baseUrl },
  };

  return (
    <article className="container mx-auto max-w-3xl space-y-8 px-4 py-6 sm:px-6 md:py-10 lg:px-8">
      <JsonLd data={termSchema} />
      <CountOnMount counter="wordPageViews" />

      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs text-muted-foreground">
        <Link href="/articles" className="inline-flex items-center gap-1 py-1 transition-colors hover:text-foreground">
          <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Thư viện bài viết</span>
        </Link>
        <span aria-hidden="true">/</span>
        <span className="font-medium text-foreground/70">Từ vựng</span>
      </nav>

      <header className="space-y-4 border-b border-border/60 pb-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">{lemma}</h1>
          <SpeakWordButton text={lemma} />
          <KnownWordButton lemma={lemma} className="px-2.5 py-1 text-xs" />
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {ipa && <span className="font-mono">/{ipa.replace(/^\/|\/$/g, '')}/</span>}
          {pos && <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium italic">{pos}</span>}
          {lexeme?.cefrLevel && <CefrBadge level={lexeme.cefrLevel} showLabel className="px-2 py-0.5 text-xs" />}
        </div>
        <p className="text-xl font-semibold leading-relaxed text-foreground">{meaningVi}</p>
        {lexeme?.definitionEn && (
          <p className="font-serif text-base italic leading-relaxed text-muted-foreground">{lexeme.definitionEn}</p>
        )}
        {lexeme?.usageNoteVi && (
          <p className="flex gap-2 rounded-lg bg-muted/60 p-3 text-sm leading-relaxed text-foreground/90">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
            <span>{lexeme.usageNoteVi}</span>
          </p>
        )}
      </header>

      {!lexeme && (
        <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">
          Mục từ đầy đủ (đồng nghĩa, trái nghĩa, ví dụ) cho “{lemma}” đang được soạn. Dưới đây là nghĩa của từ
          trong các bài đã đăng.
        </p>
      )}

      {lexeme && (lexeme.synonyms.length > 0 || lexeme.antonyms.length > 0) && (
        <div className="grid gap-8 sm:grid-cols-2">
          {lexeme.synonyms.length > 0 && (
            <Section title="Từ đồng nghĩa">
              <div className="flex flex-wrap gap-2">
                {lexeme.synonyms.map((w) => (
                  <WordChip key={w} word={w} linked={linked.has(w)} />
                ))}
              </div>
            </Section>
          )}
          {lexeme.antonyms.length > 0 && (
            <Section title="Từ trái nghĩa">
              <div className="flex flex-wrap gap-2">
                {lexeme.antonyms.map((w) => (
                  <WordChip key={w} word={w} linked={linked.has(w)} />
                ))}
              </div>
            </Section>
          )}
        </div>
      )}

      {lexeme && lexeme.wordFamily.length > 0 && (
        <Section title="Họ từ">
          <ul className="divide-y divide-border/60 rounded-lg border border-border/60">
            {lexeme.wordFamily.map((item) => (
              <li key={`${item.word}-${item.pos}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5">
                {linked.has(item.word) ? (
                  <Link href={wordHref(item.word)} className="font-semibold text-primary hover:underline">
                    {item.word}
                  </Link>
                ) : (
                  <span className="font-semibold text-foreground">{item.word}</span>
                )}
                <span className="text-xs italic text-muted-foreground">{item.pos}</span>
                <span className="text-sm text-foreground/80">{item.meaningVi}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {lexeme && lexeme.collocations.length > 0 && (
        <Section title="Cụm từ hay đi kèm">
          <ul className="grid gap-2 sm:grid-cols-2">
            {lexeme.collocations.map((c) => (
              <li key={c.en} className="rounded-lg bg-muted/50 px-4 py-2.5">
                <p className="font-medium text-foreground">{c.en}</p>
                <p className="text-sm text-muted-foreground">{c.vi}</p>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {lexeme && lexeme.examples.length > 0 && (
        <Section title="Câu ví dụ">
          <ul className="space-y-3">
            {lexeme.examples.map((example) => (
              <li key={example.en} className="flex gap-3 border-l-2 border-primary/40 pl-4">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-serif text-base leading-relaxed text-foreground">{example.en}</p>
                  <p className="text-sm leading-relaxed text-muted-foreground">{example.vi}</p>
                </div>
                <SpeakWordButton text={example.en} label="Nghe câu ví dụ" className="h-8 w-8" />
              </li>
            ))}
          </ul>
        </Section>
      )}

      {sightings.length > 0 && (
        <Section title={`Gặp trong bài (${articleCount} bài)`}>
          <ul className="space-y-4">
            {sightings.map((sighting, i) => (
              <li key={`${sighting.articleSlug}-${i}`} className="space-y-1.5 rounded-lg border border-border/60 p-4">
                <p className="font-serif text-base leading-relaxed text-foreground">
                  <MarkedText sighting={sighting} />
                </p>
                <p className="text-sm leading-relaxed text-muted-foreground">{sighting.textVi}</p>
                <Link
                  href={`/articles/${sighting.articleSlug}`}
                  className="inline-flex items-center gap-1.5 pt-1 text-xs font-medium text-primary hover:underline"
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="line-clamp-1">{sighting.articleTitle}</span>
                  <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      )}

      <p className="border-t border-border/60 pt-4 text-xs leading-relaxed text-muted-foreground">
        Nội dung mục từ do AI soạn và có thể chưa chính xác hoàn toàn. Hãy đối chiếu với từ điển khi cần dùng trong văn
        bản quan trọng.
      </p>
    </article>
  );
}
