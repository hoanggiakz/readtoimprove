# 📚 ReadToImprove — Đọc Báo Song Ngữ Anh–Việt

> Luyện đọc hiểu tiếng Anh trình độ B1–C2 (IELTS, TOEFL) bằng tin tức quốc tế, đọc từng đoạn tiếng Anh kèm bản dịch tiếng Việt, tra từ vựng ngay trong bài.

[![CI](https://github.com/hoanggiakz/readtoimprove/actions/workflows/webpack.yml/badge.svg?branch=master)](https://github.com/hoanggiakz/readtoimprove/actions/workflows/webpack.yml)
[![Next.js 15](https://img.shields.io/badge/Next.js-15.5-black?style=flat-square&logo=next.js)](https://nextjs.org/)
[![React 19](https://img.shields.io/badge/React-19-blue?style=flat-square&logo=react)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-3178C6?style=flat-square&logo=typescript)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-336791?style=flat-square&logo=postgresql)](https://www.postgresql.org/)
[![Prisma](https://img.shields.io/badge/Prisma-6-2D3748?style=flat-square&logo=prisma)](https://www.prisma.io/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-CSS-38B2AC?style=flat-square&logo=tailwind-css)](https://tailwindcss.com/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)

🌐 **Bản đang chạy:** [readtoimprove-6nal.vercel.app](https://readtoimprove-6nal.vercel.app)

---

## 🌟 Giới Thiệu

**ReadToImprove** là nền tảng đọc tin tức song ngữ Anh – Việt, lấy cảm hứng từ *ReadToLead*. Dự án nhắm vào một khó khăn quen thuộc của người học tiếng Anh từ trung cấp trở lên: đọc một bài báo thật thì phải liên tục chuyển tab tra từ điển, và mạch đọc bị ngắt.

Mỗi bài viết được chia thành từng đoạn. Dưới mỗi đoạn tiếng Anh là bản dịch tiếng Việt đã biên tập, mở bằng nút "Hiển thị tiếng Việt" và đối chiếu được từng câu, còn các từ vựng học thuật được đánh dấu theo khung CEFR. Người đọc bấm vào từ để xem phát âm và nghĩa, lưu từ vào sổ từ vựng kèm câu ví dụ trong bài, và theo dõi tiến độ đọc của mình. Nội dung xoay quanh các chủ đề Công nghệ, Kinh tế, Môi trường, Sức khỏe và Văn hóa – Xã hội.

---

## 🔁 Vòng Lặp Đọc (The Golden Reading Loop)

```text
┌─────────────────────────┐     ┌─────────────────────────┐     ┌─────────────────────────┐
│  1. Câu tiếng Anh gốc   │ ──> │   2. Bản dịch đối chiếu │ ──> │ 3. Highlight từ vựng    │
│    (Authentic English)  │     │   (Contextual Meaning)  │     │   (CEFR B1–C2)          │
└─────────────────────────┘     └─────────────────────────┘     └────────────┬────────────┘
                                                                             │
┌─────────────────────────┐     ┌─────────────────────────┐                  │
│ 5. Theo dõi tiến độ     │ <── │ 4. Lưu Sổ từ vựng       │ <────────────────┘
│    (Progress & Streaks) │     │    (1-Click Word Bank)  │
└─────────────────────────┘     └─────────────────────────┘
```

1. **Đọc câu tiếng Anh gốc** trong ngữ cảnh thực tế của bài báo.
2. **Đối chiếu bản dịch tiếng Việt** để kiểm tra mình hiểu đúng chưa.
3. **Bấm vào từ được highlight** để xem phiên âm IPA, từ loại, nghĩa tiếng Việt và câu ví dụ.
4. **Lưu từ vào Sổ từ vựng** bằng một cú bấm, kèm câu gốc trong bài.
5. **Theo dõi tiến độ**: phần trăm đã đọc, chuỗi ngày đọc liên tục (streak) và biểu đồ 7 ngày.

---

## 📸 Giao Diện

| Trình đọc song ngữ | Tiến độ học tập & chuỗi ngày đọc |
|:---:|:---:|
| ![Article Reader](docs/phases/phase-09/evidence/06_article_reader_progress.png) | ![Learning Progress](docs/phases/phase-09/evidence/02_progress_dashboard.png) |
| *Thanh tiến độ đọc, highlight từ vựng, nút lưu bài* | *Biểu đồ đọc 7 ngày, chuỗi ngày đọc và mục tiêu tuần* |

| Lịch sử đọc | Bài viết đã lưu |
|:---:|:---:|
| ![Reading History](docs/phases/phase-09/evidence/03_reading_history_list.png) | ![Favorites Grid](docs/phases/phase-09/evidence/04_favorites_grid.png) |
| *Lọc theo chủ đề / CEFR, hiển thị % hoàn thành* | *Lưu bài hay để đọc lại* |

---

## ⚡ Tính Năng

### 📖 Trình đọc song ngữ
- **3 chế độ hiển thị bản dịch**: từng đoạn (mặc định, bấm "Hiển thị tiếng Việt" dưới đoạn cần xem), hiện tất cả, hoặc ẩn tất cả để tự luyện đọc.
- **4 cỡ chữ** tùy chỉnh.
- **Highlight theo offset ký tự** (`sentence-slicer`): từ vựng được đánh dấu bằng vị trí `[startOffset, endOffset]` trên văn bản gốc, nên không cần chèn HTML vào nội dung và không mở ra lỗ hổng XSS.

### 📓 Sổ từ vựng (Word Bank)
- Lưu từ kèm câu ví dụ lấy từ bài báo.
- Tìm kiếm gần đúng bằng chỉ mục trigram `pg_trgm` của PostgreSQL, cho cả từ tiếng Anh lẫn nghĩa tiếng Việt.
- Lọc theo cấp độ CEFR; giao diện cập nhật ngay khi lưu / bỏ lưu (*optimistic UI*).

### 🔍 Tìm kiếm
- **Full-text search** trên cột `tsvector` có trọng số (tiêu đề > tóm tắt > nguồn) và stemming tiếng Anh.
- **Gợi ý khi gõ** từ 2 ký tự trở lên, và **Command Palette** mở bằng `Ctrl+K` / `⌘K`.
- Kết hợp bộ lọc từ khóa + chuyên mục + cấp độ CEFR + phân trang, tất cả nằm trên URL.

### 📈 Tiến độ & thói quen đọc
- Tự động lưu tiến độ (debounce 5 giây), lưu ngay khi chuyển tab hoặc rời trang.
- Phần trăm đã đọc chỉ tăng chứ không giảm; bài được đánh dấu "đã đọc xong" từ 90%.
- Banner **"Tiếp tục đọc"** đưa người đọc về vị trí đang đọc dở.
- Streak tính theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`); biểu đồ 7 ngày vẽ bằng SVG, không dùng thư viện biểu đồ.

### 👤 Tài khoản
- Đăng ký / đăng nhập với phiên JWT (`jose`, HS256) trong cookie `httpOnly`; mật khẩu băm bằng bcrypt.
- **Đổi mật khẩu** tại `/me/security`; các phiên đăng nhập cũ bị vô hiệu hóa sau khi đổi.
- **Giới hạn số lần thử** cho đăng nhập, đăng ký và đổi mật khẩu (sliding window, dùng Upstash Redis nếu có, nếu không thì dùng bộ nhớ trong). Đăng nhập có thời gian phản hồi như nhau dù email có tồn tại hay không.

### 🛡️ Trang quản trị (CMS)
- Trang quản trị nằm ở `/secure-console-x7`. Tài khoản ADMIN vào từ mục **"Trang quản trị"** trong menu tài khoản, hoặc nút **"Sửa bài này"** trên trang bài viết; hai lối vào này chỉ hiện với admin. Với mọi người khác, kể cả người dùng đã đăng nhập, đường dẫn trả về trang 404 giống hệt một trang không tồn tại. Mọi trang và thao tác quản trị vẫn kiểm tra lại quyền `ADMIN` trong database ở server.
- Vòng đời bài viết `DRAFT` → `PENDING_REVIEW` → `PUBLISHED` → `ARCHIVED`.
- **Hẹn giờ xuất bản**: một cron job trên Vercel chạy mỗi ngày (00:00 UTC, tức 7:00 sáng giờ Việt Nam) để xuất bản các bài đến hạn; admin cũng có thể bấm xuất bản ngay.
- Soạn câu song ngữ, gắn từ vựng và tự dò vị trí highlight.
- Nhật ký kiểm toán (*audit log*) cho các thao tác nhạy cảm; chặn admin tự khóa tài khoản mình hoặc hạ quyền admin cuối cùng.

### 🔎 SEO & khả năng truy cập
- Metadata động, URL canonical, Open Graph / Twitter card, ảnh OG sinh tự động tại `/api/og`.
- Dữ liệu có cấu trúc JSON-LD (`WebSite`, `NewsArticle`, `BreadcrumbList`), `sitemap.xml` và `robots.txt` động.
- Hướng tới WCAG 2.1 AA: focus ring rõ, link "bỏ qua tới nội dung", giữ focus trong hộp thoại, tôn trọng `prefers-reduced-motion`.

---

## 🛠️ Công Nghệ

| Thành phần | Công nghệ |
|:---|:---|
| Framework | Next.js 15 (App Router, Server Components, Server Actions) |
| Giao diện | React 19, Tailwind CSS |
| Ngôn ngữ | TypeScript (strict) |
| Cơ sở dữ liệu | PostgreSQL 16 — Docker khi phát triển, [Neon](https://neon.com) khi chạy production |
| ORM | Prisma 6 |
| Xác thực | `jose` (JWT) + `bcryptjs` |
| Giới hạn tần suất | Upstash Redis (tùy chọn), dự phòng bằng bộ nhớ trong |
| Kiểm thử | Vitest + React Testing Library |
| Triển khai | Vercel (Node.js 22), GitHub Actions CI |
| Đặc tả API | OpenAPI 3.1 — [`docs/api/openapi.yaml`](docs/api/openapi.yaml) |

---

## 🚀 Chạy Trên Máy

### 1. Yêu cầu
- [Node.js](https://nodejs.org/) 22.x (có sẵn `.nvmrc`; dùng `nvm use` hoặc `fnm use`)
- [Docker](https://www.docker.com/) để chạy PostgreSQL 16
- Git

### 2. Tải mã nguồn và cài đặt
```bash
git clone https://github.com/hoanggiakz/readtoimprove.git
cd readtoimprove
npm install
```

### 3. Tạo file biến môi trường
```bash
cp .env.example .env
```
Dùng `.env` (không phải `.env.local`) vì Prisma CLI chỉ đọc `.env`; Next.js đọc cả hai. Các giá trị mẫu trong `.env.example` đã trỏ tới PostgreSQL trong Docker ở cổng `5433`. Khi phát triển có thể giữ nguyên `AUTH_SECRET` mẫu: ứng dụng sẽ dùng một khóa chỉ dành cho môi trường dev và in cảnh báo. Ở production, khóa mẫu bị từ chối (xem [quản lý secret](docs/security/secrets-management.md)).

### 4. Khởi động PostgreSQL
```bash
docker compose up -d
```
Cổng `5433` trên máy được dùng để tránh xung đột với PostgreSQL cài sẵn ở cổng 5432.

### 5. Tạo bảng và dữ liệu mẫu
```bash
npx prisma migrate deploy
npx prisma db seed
```
Dữ liệu mẫu gồm 11 chuyên mục, 3 bài báo song ngữ và 18 từ vựng, cùng hai tài khoản. Mã nguồn không chứa mật khẩu nào, bạn tự đặt trong `.env.local` (mỗi mật khẩu ít nhất 16 ký tự):
- 🛡️ **Admin**: `ADMIN_EMAIL` và `ADMIN_INITIAL_PASSWORD`. Seed dừng lại nếu chưa có tài khoản admin mà thiếu `ADMIN_INITIAL_PASSWORD`.
- 🧑‍🎓 **Học viên** `learner@example.com`: đặt `SEED_LEARNER_PASSWORD` nếu muốn đăng nhập thử. Nếu không đặt, tài khoản này không có mật khẩu và bị vô hiệu hóa.

Seed từ chối mật khẩu ngắn hơn 16 ký tự và các mật khẩu từng xuất hiện trong repo này.

### 6. Chạy ứng dụng
```bash
npm run dev
```
Mở **[http://localhost:3000](http://localhost:3000)**.

---

## 🧪 Kiểm Thử

```bash
npm test            # Unit test với Vitest (286 test)
npm run typecheck   # Kiểm tra kiểu TypeScript
npm run lint        # ESLint
npm run build       # Build production (cần database vì một số trang được render sẵn)
```

Thư mục [`scripts/`](scripts/) có thêm các bộ kiểm thử tích hợp theo từng giai đoạn (`verify-db.ts`, `verify-auth.ts`, `verify-search.ts`, …). Chúng chạy trên database thật, bằng lệnh `npx tsx scripts/<tên-file>.ts`.

Mỗi pull request và mỗi lần push lên `master` đều chạy CI trên GitHub Actions với Node 20 và 22: typecheck, unit test, migrate và seed một PostgreSQL tạm, rồi build.

---

## ☁️ Triển Khai

Bản production chạy trên **Vercel** với database **Neon**. Các biến môi trường cần đặt, cách chạy migration, seed và cron được mô tả trong [`docs/deployment/vercel-setup.md`](docs/deployment/vercel-setup.md).

---

## 🗺️ Lộ Trình

- [x] **Phase 00** — Khám phá & đặc tả yêu cầu (BRD/FSD)
- [x] **Phase 01** — Nền tảng dự án & thiết kế hệ thống
- [x] **Phase 02** — Cơ sở dữ liệu PostgreSQL & dữ liệu mẫu
- [x] **Phase 03** — Xác thực người dùng & trang quản trị
- [x] **Phase 04** — CMS & quản lý câu song ngữ
- [x] **Phase 05** — Trang chủ & luồng bài báo công khai
- [x] **Phase 06** — Trình đọc song ngữ
- [x] **Phase 07** — Từ vựng & Sổ từ vựng cá nhân
- [x] **Phase 08** — Tìm kiếm toàn văn & bộ lọc
- [x] **Phase 09** — Lịch sử đọc, tiến độ & thói quen học tập
- [x] **Phase 10** — SEO, khả năng truy cập & hiệu năng
- [x] **Phase 10.5** — Khung unit test (Vitest + RTL + coverage)
- [x] **Phase 11A** — Bổ sung unit test & độ phủ
- [x] **Phase 11B** — Rà soát bảo mật & kiểm thử xâm nhập
- [x] **Phase 12** — Triển khai production lên Vercel & Neon
- [ ] Thẻ ghi nhớ (flashcards) với thuật toán lặp lại ngắt quãng (SM-2)
- [ ] Xác thực hai lớp (TOTP) cho admin
- [ ] Kiểm thử tải với k6 (script có sẵn tại `scripts/load-test.js`) & giám sát vận hành

---

## 📂 Tài Liệu

Tài liệu kiến trúc và báo cáo từng giai đoạn nằm trong thư mục [`docs/`](docs/):
- [00. Khám phá & đặc tả yêu cầu BRD/FSD](docs/00_DISCOVERY_AND_REQUIREMENTS.md)
- [01. Đặc tả kiến trúc hệ thống](docs/01_ARCHITECTURE_SPECIFICATION.md)
- [02. Thiết kế lược đồ cơ sở dữ liệu](docs/02_DATABASE_SCHEMA_DESIGN.md)
- [03. Đặc tả bảo mật & quản trị](docs/03_ADMIN_SECURITY_SPECIFICATION.md)
- [04. Mô hình nội dung & trải nghiệm đọc](docs/04_CONTENT_MODEL_AND_READING_EXPERIENCE.md)
- [05. Rủi ro, điểm chưa rõ & quyết định kỹ thuật](docs/05_RISKS_AMBIGUITIES_AND_DECISIONS.md)
- [Trạng thái dự án & bản ghi kiến trúc (ADR)](docs/PROJECT_STATE.md)
- [Triển khai lên Vercel](docs/deployment/vercel-setup.md) · [Quản lý secret](docs/security/secrets-management.md)
- [Đặc tả API OpenAPI 3.1](docs/api/openapi.yaml)

---

## 👤 Tác Giả

- **Tác giả**: Hoàng Gia ([@hoanggiakz](https://github.com/hoanggiakz))
- **Mã nguồn**: [github.com/hoanggiakz/readtoimprove](https://github.com/hoanggiakz/readtoimprove)
- **Giấy phép**: [MIT](LICENSE)
