import { z } from "zod";
import { stripTrackingParams } from "@/lib/url-utils";

export const aiArticleRequestSchema = z.object({
  sourceName: z.string().trim().min(2, "Tên nguồn tin là bắt buộc").max(100),
  sourceUrl: z.string().trim().url("URL nguồn tin không hợp lệ").max(500).transform(stripTrackingParams),
  sourceText: z
    .string()
    .trim()
    .min(300, "Bài nguồn quá ngắn (tối thiểu 300 ký tự)")
    .max(40000, "Bài nguồn quá dài (tối đa 40.000 ký tự)"),
  targetLevel: z.enum(["B1", "B2", "C1"]),
  editorNotes: z.string().trim().max(1000).optional().nullable(),
  originalPublishedAt: z.string().datetime({ offset: true }).optional().nullable(),
  thumbnailUrl: z.string().trim().url("URL ảnh không hợp lệ").max(500).optional().nullable().or(z.literal("")),
  videoUrl: z.string().trim().url("URL video không hợp lệ").max(500).optional().nullable().or(z.literal("")),
  /** Set after the admin confirms they want another article from the same source URL. */
  allowDuplicate: z.boolean().optional().default(false),
});

/** The link the admin pastes; the server downloads it (src/lib/source-article.ts). */
export const sourceLinkSchema = z
  .string({ invalid_type_error: "Link bài gốc không hợp lệ" })
  .trim()
  .url("Link bài gốc không hợp lệ")
  .max(500, "Link bài gốc quá dài")
  .refine((url) => /^https?:\/\//i.test(url), "Chỉ hỗ trợ link http:// hoặc https://")
  .transform(stripTrackingParams);

export type AiArticleRequest = z.infer<typeof aiArticleRequestSchema>;
