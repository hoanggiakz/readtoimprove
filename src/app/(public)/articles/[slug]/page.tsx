import React from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArticleThumbnail } from '@/components/public/article-thumbnail';
import { ArticleVideo } from '@/components/public/article-video';
import { VideoBadge } from '@/components/public/video-badge';
import { parseYouTubeUrl } from '@/lib/youtube';
import { notFound } from 'next/navigation';
import { getPublicArticleBySlug } from '@/lib/articles';
import { CefrBadge } from '@/components/ui/cefr-badge';
import {
  ArticleEditButton,
  ArticleFavoriteButton,
  ArticlePersonalProvider,
  ArticleProgressBar,
  ArticleResumeBanner,
  ArticleSentenceList,
} from '@/components/reader/article-personal';
import { SentenceDTO } from '@/components/reader/bilingual-paragraph';
import {
  Clock,
  Calendar,
  ExternalLink,
  ChevronLeft,
  ShieldCheck,
  ArrowLeft,
  BookOpen,
  Mic,
  PenLine,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { JsonLd } from '@/components/seo/json-ld';
import { ArticleViewTracker } from '@/components/reader/article-view-tracker';
import { ReadingTimer } from '@/components/activity/reading-timer';
import { GlossaryProvider } from '@/components/reader/glossary-context';
import { GrammarPoints } from '@/components/reader/grammar-points';
import { readGrammarPoints } from '@/lib/lesson/plan';
import { ComprehensionQuiz } from '@/components/reader/comprehension-quiz';
import { readQuizQuestions } from '@/lib/quiz/plan';

interface ArticleDetailPageProps {
  params: Promise<{
    slug: string;
  }>;
}

// The page is the same for every visitor and cached; the reader's own state
// (saved words, progress, favorite) loads in the browser. Admin edits and
// scheduled publishing refresh it at once (src/lib/public-cache.ts).
export const revalidate = 600; // see src/lib/public-cache.ts

// No article is rendered at build time; each one is rendered on its first
// visit and then served from the cache (ISR). Without this, Next.js renders
// the page on every request.
export function generateStaticParams(): Array<{ slug: string }> {
  return [];
}

export async function generateMetadata({
  params,
}: ArticleDetailPageProps): Promise<Metadata> {
  const { slug } = await params;
  const article = await getPublicArticleBySlug(slug);

  if (!article) {
    return {
      title: 'Không tìm thấy bài viết',
    };
  }

  // metaTitle is a complete SEO title set by an editor, so it bypasses the root
  // layout's "%s | ReadToImprove" template. Open Graph titles never get that
  // template, so they always carry the brand themselves.
  const fallbackTitle = `${article.titleEn} | Đọc Báo Song Ngữ`;
  const pageTitle: Metadata['title'] = article.metaTitle
    ? { absolute: article.metaTitle }
    : fallbackTitle;
  const title = article.metaTitle || `${fallbackTitle} | ReadToImprove`;
  const description =
    article.metaDescription ||
    article.excerptEn ||
    article.excerptVi ||
    'Đọc báo song ngữ Anh–Việt câu đối câu chuẩn CEFR tại ReadToImprove.';

  const categoryName = article.categories?.[0]?.category?.nameVi || 'Tin tức';
  const readTime = article.readingTimeMinutes || 5;
  const ogImageUrl =
    article.thumbnailUrl ||
    `/api/og?title=${encodeURIComponent(article.titleEn)}&level=${article.cefrLevel}&category=${encodeURIComponent(categoryName)}&readingTime=${readTime}%20min`;


  return {
    title: pageTitle,
    description,
    alternates: {
      canonical: article.canonicalUrl || `/articles/${article.slug}`,
    },
    openGraph: {
      title,
      description,
      url: `/articles/${article.slug}`,
      type: 'article',
      publishedTime: article.publishedAt ? new Date(article.publishedAt).toISOString() : undefined,
      modifiedTime: article.updatedAt ? new Date(article.updatedAt).toISOString() : undefined,
      images: [
        {
          url: ogImageUrl,
          width: 1200,
          height: 630,
          alt: article.titleEn,
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: [ogImageUrl],
    },
  };
}

export default async function ArticleDetailPage({ params }: ArticleDetailPageProps) {
  const { slug } = await params;
  const article = await getPublicArticleBySlug(slug);

  if (!article) {
    notFound();
  }

  const formattedDate = article.publishedAt
    ? new Intl.DateTimeFormat('vi-VN', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      }).format(new Date(article.publishedAt))
    : '';

  // Transform Prisma models into clean serializable reader DTOs
  const sentencesDTO: SentenceDTO[] = article.sentences.map((s) => ({
    id: s.id,
    orderIndex: s.orderIndex,
    startsParagraph: s.startsParagraph,
    textEn: s.textEn,
    textVi: s.textVi,
    vocabularies: s.vocabularies.map((sv) => ({
      id: sv.id,
      startOffset: sv.startOffset,
      endOffset: sv.endOffset,
      highlightedText: sv.highlightedText,
      vocabulary: sv.vocabulary
        ? {
            id: sv.vocabulary.id,
            word: sv.vocabulary.word,
            kind: sv.vocabulary.kind,
            normalizedLemma: sv.vocabulary.normalizedLemma,
            ipa: sv.vocabulary.ipa,
            pos: sv.vocabulary.pos,
            meaningVi: sv.vocabulary.meaningVi,
            exampleEn: sv.vocabulary.exampleEn,
            exampleVi: sv.vocabulary.exampleVi,
            cefrLevel: sv.vocabulary.cefrLevel,
            audioUrl: sv.vocabulary.audioUrl,
          }
        : null,
    })),
  }));

  // Structured Data (JSON-LD)
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000').replace(/\/$/, '');
  const primaryCategory = article.categories?.[0]?.category;
  const readTime = article.readingTimeMinutes || 5;
  const currentOgImage =
    article.thumbnailUrl ||
    `${baseUrl}/api/og?title=${encodeURIComponent(article.titleEn)}&level=${article.cefrLevel}&category=${encodeURIComponent(primaryCategory?.nameVi || 'Tin tức')}&readingTime=${readTime}%20min`;


  const breadcrumbSchema = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      {
        '@type': 'ListItem',
        position: 1,
        name: 'Trang chủ',
        item: baseUrl,
      },
      {
        '@type': 'ListItem',
        position: 2,
        name: 'Kho bài báo',
        item: `${baseUrl}/articles`,
      },
      ...(primaryCategory
        ? [
            {
              '@type': 'ListItem',
              position: 3,
              name: primaryCategory.nameVi,
              item: `${baseUrl}/categories/${primaryCategory.slug}`,
            },
            {
              '@type': 'ListItem',
              position: 4,
              name: article.titleEn,
              item: `${baseUrl}/articles/${article.slug}`,
            },
          ]
        : [
            {
              '@type': 'ListItem',
              position: 3,
              name: article.titleEn,
              item: `${baseUrl}/articles/${article.slug}`,
            },
          ]),
    ],
  };

  const articleSchema = {
    '@context': 'https://schema.org',
    '@type': 'NewsArticle',
    headline: article.titleEn,
    alternativeHeadline: article.titleVi,
    description: article.metaDescription || article.excerptVi || article.excerptEn || article.titleVi,
    datePublished: article.publishedAt ? new Date(article.publishedAt).toISOString() : undefined,
    dateModified: article.updatedAt ? new Date(article.updatedAt).toISOString() : undefined,
    image: [currentOgImage],
    author: [
      {
        '@type': 'Organization',
        name: article.sourceName || 'ReadToImprove Editorial Team',
        url: article.sourceUrl || baseUrl,
      },
    ],
    publisher: {
      '@type': 'Organization',
      name: 'ReadToImprove',
      url: baseUrl,
    },
    mainEntityOfPage: {
      '@type': 'WebPage',
      '@id': `${baseUrl}/articles/${article.slug}`,
    },
  };

  return (
    <ArticlePersonalProvider articleId={article.id}>
      {/* Scroll Reading Progress Bar with Debounced Persistence */}
      <ArticleProgressBar
        articleId={article.id}
        slug={article.slug}
        titleEn={article.titleEn}
        titleVi={article.titleVi}
      />

      {/* JSON-LD Schemas */}
      <JsonLd data={articleSchema} />
      <JsonLd data={breadcrumbSchema} />

      <article className="container mx-auto max-w-4xl px-4 sm:px-6 lg:px-8 py-6 md:py-10 space-y-8">
        {/* Resume Reading Banner */}
        <ArticleResumeBanner />

        {/* 1. TOP BREADCRUMB & BACK LINK */}
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <Link
            href="/articles"
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap py-1 hover:text-foreground transition-colors"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Thư viện bài viết</span>
          </Link>
          <span aria-hidden="true">/</span>
          {/* The category crumb is dropped on phones, where it used to wrap onto three lines. */}
          {article.categories?.[0] && (
            <>
              <Link
                href={`/articles?category=${article.categories[0].category.slug}`}
                className="hidden shrink-0 whitespace-nowrap py-1 hover:text-foreground transition-colors sm:inline"
              >
                {article.categories[0].category.nameVi}
              </Link>
              <span aria-hidden="true" className="hidden sm:inline">/</span>
            </>
          )}
          <span className="min-w-0 truncate sm:max-w-[200px] text-foreground/70 font-medium">
            {article.titleEn}
          </span>
        </nav>

        {/* 2. ARTICLE HEADER */}
        <header className="space-y-4">
          {/* Badges */}
          <div className="flex flex-wrap items-center gap-2">
            <CefrBadge level={article.cefrLevel} showLabel={true} className="text-xs px-2.5 py-1" />
            <VideoBadge videoUrl={article.videoUrl} className="px-2.5 py-1 text-xs" />
            {article.categories.map(({ category }) => (
              <Link
                key={category.id}
                href={`/articles?category=${category.slug}`}
                className="text-xs font-medium px-2.5 py-1 rounded-full bg-muted text-muted-foreground hover:bg-muted/80 transition-colors"
              >
                {category.nameVi}
              </Link>
            ))}
          </div>

          {/* English Title */}
          <h1 className="text-2xl sm:text-3xl md:text-4xl font-extrabold tracking-tight text-foreground leading-[1.2]">
            {article.titleEn}
          </h1>

          {/* Vietnamese Title */}
          <p className="text-base sm:text-lg text-muted-foreground font-serif italic leading-relaxed">
            {article.titleVi}
          </p>

          {/* Meta details bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 pt-3 border-t border-b border-border/60 py-3 text-xs sm:text-sm text-muted-foreground">
            <div className="flex items-center gap-4">
              <span className="flex items-center gap-1.5 font-medium text-foreground">
                <Clock className="w-4 h-4 text-primary" />
                <span>{article.readingTimeMinutes} phút đọc</span>
              </span>
              {formattedDate && (
                <span className="flex items-center gap-1.5">
                  <Calendar className="w-4 h-4" />
                  <span>{formattedDate}</span>
                </span>
              )}
              <span className="hidden sm:inline">
                {sentencesDTO.length} câu đối chiếu song ngữ
              </span>
            </div>

            {/* External Source Attribution & Favorite Action */}
            <div className="flex items-center gap-3">
              {article.sourceName && (
                <div className="flex items-center gap-1.5 text-xs">
                  <span>Nguồn:</span>
                  <a
                    href={article.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-primary hover:underline inline-flex items-center gap-1 py-1"
                  >
                    <span>{article.sourceName}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}

              <ArticleFavoriteButton articleId={article.id} />
              {/* The edit link comes from /api/me/article-state for ADMIN
                  sessions only, so the admin path never reaches other readers. */}
              <ArticleEditButton />
            </div>
          </div>
        </header>

        <ArticleViewTracker articleId={article.id} />
        <ReadingTimer articleId={article.id} />

        {/* 3. VIDEO PLAYER, OR HERO THUMBNAIL WHEN THERE IS NO PLAYER */}
        <ArticleVideo videoUrl={article.videoUrl} title={article.titleEn} />
        {article.thumbnailUrl && !parseYouTubeUrl(article.videoUrl) && (
          <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-border/80 shadow-md">
            <ArticleThumbnail
              src={article.thumbnailUrl}
              alt={article.titleEn}
              fill
              sizes="(max-width: 896px) 100vw, 896px"
              priority={true}
              className="object-cover"
              fallback={
                <div className="absolute inset-0 bg-gradient-to-br from-primary/10 via-muted to-secondary/10 flex items-center justify-center">
                  <BookOpen className="w-12 h-12 text-muted-foreground/40" />
                </div>
              }
            />
          </div>
        )}

        {/* 4. EXCERPT */}
        {(article.excerptEn || article.excerptVi) && (
          <div className="p-5 sm:p-6 rounded-2xl bg-primary/5 border border-primary/15 space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-primary">Tóm tắt bài báo</h2>
            {article.excerptEn && (
              <p className="text-sm sm:text-base font-medium text-foreground leading-relaxed">
                {article.excerptEn}
              </p>
            )}
            {article.excerptVi && (
              <p className="text-xs sm:text-sm text-muted-foreground italic leading-relaxed border-t border-primary/10 pt-2">
                {article.excerptVi}
              </p>
            )}
          </div>
        )}

        {/* 5. INTERACTIVE BILINGUAL READING EXPERIENCE */}
        <section id="article-reader-content" className="space-y-6 pt-2">
          <GlossaryProvider
            articleId={article.id}
            version={article.glossary ? String(article.glossary.updatedAt.getTime()) : null}
          >
            <ArticleSentenceList sentences={sentencesDTO} />
          </GlossaryProvider>
        </section>

        {/* 5b. GRAMMAR POINTS OF THE ARTICLE */}
        <GrammarPoints points={readGrammarPoints(article.lesson?.grammar)} sentences={article.sentences} />

        {/* 5c. READING COMPREHENSION QUESTIONS */}
        <ComprehensionQuiz questions={readQuizQuestions(article.quiz?.questions)} sentences={article.sentences} />

        {/* 5d. LISTENING AND SPEAKING PRACTICE */}
        <div className="grid gap-3 sm:grid-cols-2">
          <Link
            href={`/articles/${article.slug}/dictation`}
            className="group flex items-center gap-4 rounded-2xl border border-primary/20 bg-primary/5 p-4 transition-colors hover:bg-primary/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:p-5"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
              <PenLine className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-foreground">Luyện nghe chép chính tả</span>
              <span className="block text-xs text-muted-foreground sm:text-sm">
                Nghe từng câu của bài này rồi gõ lại, máy chỉ ra từng chỗ sai.
              </span>
            </span>
            <ChevronLeft className="h-5 w-5 shrink-0 rotate-180 text-primary transition-transform group-hover:translate-x-0.5" />
          </Link>
          <Link
            href={`/articles/${article.slug}/shadowing`}
            className="group flex items-center gap-4 rounded-2xl border border-primary/20 bg-primary/5 p-4 transition-colors hover:bg-primary/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary sm:p-5"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
              <Mic className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold text-foreground">Luyện nói nhại giọng</span>
              <span className="block text-xs text-muted-foreground sm:text-sm">
                Nghe câu, ghi âm giọng mình, nghe lại để so và nhờ AI chấm phát âm.
              </span>
            </span>
            <ChevronLeft className="h-5 w-5 shrink-0 rotate-180 text-primary transition-transform group-hover:translate-x-0.5" />
          </Link>
        </div>

        {/* 6. EDUCATIONAL FAIR USE NOTICE & FOOTER ATTRIBUTION */}
        <footer className="pt-8 border-t border-border/60 space-y-4">
          <div className="p-4 rounded-xl border border-border/60 bg-muted/30 flex items-start gap-3 text-xs text-muted-foreground leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-primary shrink-0 mt-0.5" />
            <p>
              Bản tin này được biên soạn và phân tích phục vụ mục đích học thuật theo nguyên tắc giáo dục hợp lý (Educational Fair Use). Bản quyền nội dung gốc thuộc về {article.sourceName || 'tác giả nguyên bản'}.
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <Button asChild variant="outline" size="sm" className="gap-1.5">
              <Link href="/articles">
                <ArrowLeft className="w-4 h-4" />
                <span>Quay lại danh sách bài viết</span>
              </Link>
            </Button>

            {article.sourceUrl && (
              <a
                href={article.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs text-primary hover:underline inline-flex items-center gap-1 py-1"
              >
                <span>Đọc bài gốc tại {article.sourceName}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </footer>
      </article>
    </ArticlePersonalProvider>
  );
}
