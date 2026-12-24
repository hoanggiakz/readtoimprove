import { requireAdmin } from "@/lib/security";
import { isAiConfigured } from "@/lib/ai/generate-article";
import { AiArticleGenerator } from "@/components/admin/ai-article-generator";
import { isArticleQueueEnabled } from "@/lib/ai-jobs/auth";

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
          Dán link một bài báo và chọn trình độ B1–C1. Máy chủ tự đọc bài và lấy ảnh; AI viết lại bằng tiếng Anh theo
          trình độ, dịch từng đoạn sang tiếng Việt, soạn Word Bank và chọn chuyên mục. Bạn xem bản nháp rồi quyết định
          xuất bản.
        </p>
      </div>

      <AiArticleGenerator aiConfigured={isAiConfigured()} queueEnabled={isArticleQueueEnabled()} />
    </div>
  );
}
