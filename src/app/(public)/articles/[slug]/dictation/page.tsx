import React from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronLeft } from 'lucide-react';
import { getPublicArticleBySlug } from '@/lib/articles';
import { CefrBadge } from '@/components/ui/cefr-badge';
import { DictationPractice } from '@/components/reader/dictation-practice';

interface DictationPageProps {
  params: Promise<{ slug: string }>;
}

// Same caching as the article page: progress lives in the browser.
export const revalidate = 600;

export function generateStaticParams(): Array<{ slug: string }> {
  return [];
}

export async function generateMetadata({ params }: DictationPageProps): Promise<Metadata> {
  const { slug } = await params;
  const article = await getPublicArticleBySlug(slug);
  if (!article) return { title: 'Không tìm thấy bài viết' };
  return {
    title: `Nghe chép chính tả: ${article.titleEn}`,
    description: `Luyện nghe và chép chính tả từng câu của bài “${article.titleEn}”.`,
    // The article page is the one to find in search; this is an exercise on it.
    robots: { index: false, follow: true },
    alternates: { canonical: `/articles/${article.slug}/dictation` },
  };
}

export default async function DictationPage({ params }: DictationPageProps) {
  const { slug } = await params;
  const article = await getPublicArticleBySlug(slug);
  if (!article) notFound();

  const sentences = article.sentences.map((s) => ({ id: s.id, textEn: s.textEn, textVi: s.textVi }));

  return (
    <div className="container mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6 md:py-10 lg:px-8">
      <nav aria-label="Breadcrumb" className="text-xs text-muted-foreground">
        <Link
          href={`/articles/${article.slug}`}
          className="inline-flex items-center gap-1 py-1 transition-colors hover:text-foreground"
        >
          <ChevronLeft className="h-3.5 w-3.5" />
          <span>Về bài đọc</span>
        </Link>
      </nav>

      <header className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <CefrBadge level={article.cefrLevel} showLabel={true} className="px-2.5 py-1 text-xs" />
          <span className="rounded-full bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">Nghe chép chính tả</span>
        </div>
        <h1 className="text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">{article.titleEn}</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          Nghe từng câu của bài rồi gõ lại. Máy so từng từ: <span className="text-emerald-700 dark:text-emerald-400">xanh</span> là
          đúng, <span className="text-amber-700 dark:text-amber-400">vàng</span> là sai chính tả nhẹ,{' '}
          <span className="text-red-700 dark:text-red-400">đỏ</span> là sai hoặc thiếu, chữ gạch ngang là từ thừa.
        </p>
      </header>

      <DictationPractice articleId={article.id} sentences={sentences} />
    </div>
  );
}
