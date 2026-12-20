import { requireAdmin } from "@/lib/security";
import { isAiConfigured } from "@/lib/ai/generate-article";
import { AiArticleGenerator } from "@/components/admin/ai-article-generator";

// The server action posts to this route, and a generation can take a few
// minutes, so allow the function to run longer than the default. Must stay
// above TOTAL_TIMEOUT_MS in lib/ai/generate-article.ts.
export const maxDuration = 300;

export default async function GenerateArticlePage() {
  await requireAdmin();

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-bold text-slate-100">Tạo Bài Viết Song Ngữ Bằng AI</h1>
        <p className="text-xs text-slate-400">
          Dán một bài báo nguồn, chọn trình độ B1–C1. AI viết lại bằng tiếng Anh theo trình độ, dịch từng câu sang tiếng
          Việt và soạn Word Bank (IPA, nghĩa, CEFR), sau đó lưu thành bản nháp.
        </p>
      </div>

      <AiArticleGenerator aiConfigured={isAiConfigured()} />
    </div>
  );
}
