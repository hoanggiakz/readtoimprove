-- New sections for finance and lifestyle articles. Data only, no schema change.
-- A slug that already exists is left as the admin has it. Keep in step with prisma/seed.ts.
INSERT INTO "Category" ("id", "slug", "nameEn", "nameVi", "description", "orderIndex", "updatedAt")
VALUES
  (gen_random_uuid()::text, 'personal-finance', 'Personal Finance', 'Tài chính cá nhân', 'Tiết kiệm, đầu tư, chi tiêu và quản lý tiền bạc hằng ngày', 6, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'food', 'Food & Cooking', 'Ẩm thực', 'Món ăn, công thức nấu nướng, quán xá và văn hóa ẩm thực', 7, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'self-development', 'Self-Development', 'Phát triển bản thân', 'Thói quen, kỹ năng, học tập và hiệu suất làm việc', 8, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'travel', 'Travel & Oddities', 'Du lịch & Chuyện lạ', 'Điểm đến, trải nghiệm du lịch và những câu chuyện lạ khắp nơi', 9, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'entertainment-sports', 'Entertainment & Sports', 'Giải trí & Thể thao', 'Phim ảnh, âm nhạc, người nổi tiếng, thể thao và đua xe', 10, CURRENT_TIMESTAMP),
  (gen_random_uuid()::text, 'home-architecture', 'Home & Architecture', 'Nhà cửa & Kiến trúc', 'Thiết kế nhà ở, nội thất và các công trình kiến trúc', 11, CURRENT_TIMESTAMP)
ON CONFLICT ("slug") DO NOTHING;
