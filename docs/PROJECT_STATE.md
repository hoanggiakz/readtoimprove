# PROJECT STATE

## Current Status
- PHASE: 12 — Vercel Deployment & Production Verification
- STATUS: IN_PROGRESS (Milestone 12A — Infrastructure Setup)
- RESULT: PASS
- LAST_UPDATED: 2026-09-27T14:20:00Z
- BRANCH: feat/phase-12

## Completed Phases
- [x] Phase 0 — Project Discovery (artifact: `/docs/00_DISCOVERY_AND_REQUIREMENTS.md` to `/docs/05_RISKS_AMBIGUITIES_AND_DECISIONS.md`)
- [x] Phase 1 — Project Foundation (artifact: `/docs/phases/PHASE_01_REPORT.md`, commit: `5b0f0be`)
- [x] Phase 2 — Database Persistence (artifact: `/docs/phases/PHASE_02_REPORT.md`, commit: `efd58b3`)
- [x] Phase 3 — Authentication & Stealth Admin (artifact: `/docs/phases/PHASE_03_REPORT.md`, commit: `7f0559b`)
- [x] Phase 4 — Private Admin CMS (artifact: `/docs/phases/PHASE_04_REPORT.md`, commit: `9fc0c92`)
- [x] Phase 5 — Public Discovery & Content Browsing (artifact: `/docs/phases/PHASE_05_REPORT.md`, commit: `fbaa6e7`)
- [x] Phase 6 — Article Reading Experience (artifact: `/docs/phases/PHASE_06_REPORT.md`, commit: `b73de4d`)
- [x] Phase 7 — Vocabulary & Personal Word Bank (artifact: `/docs/phases/PHASE_07_REPORT.md`, commit: `3520b86`)
- [x] Phase 8 — Search & Filter (artifact: `/docs/phases/PHASE_08_REPORT.md`, commit: `bfb406a`)
- [x] Phase 9 — User Reading History & Progress Tracking (artifact: `/docs/phases/PHASE_09_REPORT.md`, commit: `2516c94`)
- [x] Phase 10 — SEO / Accessibility / Performance (artifact: `/docs/phases/PHASE_10_REPORT.md`)
- [x] Phase 10.5 — Unit Test Framework Setup (artifact: `/docs/phases/PHASE_10_5_WALKTHROUGH.md`)
- [x] Phase 11A — Unit Test Backfill & Coverage (artifact: `/docs/phases/PHASE_11A_WALKTHROUGH.md`)
- [x] Phase 11B — Security Audit & Penetration Testing (artifact: `/docs/phases/PHASE_11B_WALKTHROUGH.md`, commit: `752b2d3`)

## Architecture Decisions (ADR)
- **ADR-001**: Signed cryptographic JWT sessions via `jose` + bcrypt password hashing + PostgreSQL session verification (`auth()`, `requireAuth()`, `requireAdmin()`).
- **ADR-002**: Stealth Admin base path configured at `/secure-console-x7` with `noindex, nofollow`, `robots.txt` exclusion, and zero public navigation exposure.
- **ADR-003**: PostgreSQL 16 containerized on Docker host port `5433` (container port `5432`) with Prisma ORM singleton client.
- **ADR-004**: Global `Vocabulary` entity preservation on Article cascade deletion; vocabulary remains a shared content asset reusable across articles and user word banks.
- **ADR-005**: Pure algorithmic sentence slicing engine (`src/lib/sentence-slicer.ts`) enforcing `startOffset ASC, endOffset ASC` with overlap skipping to guarantee 100% character fidelity without HTML injection.
- **ADR-006**: Authoritative public article visibility rule (`status === PUBLISHED && publishedAt !== null && publishedAt <= now`), throwing Next.js `notFound()` (404) on unpublished, draft, or future content.
- **ADR-007**: SSR-safe reader hydration defaults (`translationMode = ALL`, `fontSize = MEDIUM`) to ensure full search crawler indexing and eliminate hydration mismatches, with client synchronization via `localStorage` post-mount.
- **ADR-008**: UserSavedVocabulary model reused; addition of PostgreSQL `pg_trgm` extension and GIN indexes on `Vocabulary(word)` and `Vocabulary(meaningVi)` for sub-100ms ILIKE search performance.
- **ADR-009**: Explicit intent architecture for vocabulary save/unsave (`saveVocabularyAction` + `unsaveVocabularyAction`) eliminating check-then-act race conditions; tag-based revalidation via `revalidateTag`.
- **ADR-010**: Constant 3-query architecture for personal Word Bank page eliminating N+1 queries; batch-lookup of saved IDs on reader load.
- **ADR-011**: Incremental OpenAPI 3.1 adoption (`docs/api/openapi.yaml`) initiated with Phase 8 discovery endpoints (`/api/search`, `/api/search/suggestions`), with backfill schedule for previous phases documented in `docs/api/README.md`.
- **ADR-012**: Phase 0 documentation naming deviation: standardized on root `docs/00_DISCOVERY_AND_REQUIREMENTS.md` through `docs/05_RISKS_AMBIGUITIES_AND_DECISIONS.md` as primary BRD/FSD source of truth in place of `docs/phase-00/`.
- **ADR-013**: Reading Progress Debounce (5,000ms) & Monotonic Server Persistence (`Math.max(existing, new)`) with automatic completion threshold at $\ge 90\%$; client-side flush on `visibilitychange` and `pagehide`; guest reading fallback in `localStorage` merged atomically on authentication.
- **ADR-014**: Timezone-Aware Streak Calculation (`Asia/Ho_Chi_Minh`) & Pure SVG Learning Analytics without external chart libraries (eliminates React 19 dependency conflicts and 150KB+ bundle bloat; computed on-the-fly in < 5ms).
- **ADR-015**: Strict Open Redirect Neutralization via `sanitizeReturnUrl` (`src/lib/url-utils.ts`) rejecting protocol-relative URLs (`//`), Windows backslashes (`\`), control characters, and external schemes; enforcing safe internal relative navigation post-auth.
- **ADR-016**: Edge-Rendered Dynamic OpenGraph Image Generation via Next.js native `ImageResponse` (`@vercel/og` engine) with 1200x630 dark editorial styling, CEFR level badge, reading time, and 7-day CDN edge cache headers (`Cache-Control: public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400`).
- **ADR-017**: Server-Rendered Schema.org Structured Data with Unicode Escaping (`\u003c`) to neutralize raw script injection vectors, providing `WebSite` with `SearchAction`, `NewsArticle`, and `BreadcrumbList`.
- **ADR-018**: Deterministic Modal Focus Trapping, Escape Dismissal, and Trigger Focus Restoration on Dialog Elements (`SearchCommandDialog`, `ClearHistoryDialog`) complying with WCAG 2.1 AA dialog patterns.
- **ADR-019**: Zero Client Bundle Growth Architecture for Metadata, Sitemaps, and Robots (100% Server Execution; First Load JS locked at 103 kB).
- **ADR-020**: Vitest & React Testing Library (RTL) Unit Test Infrastructure Adoption with native V8 engine code coverage (@vitest/coverage-v8), scoped threshold enforcement (lines $\ge 80\%$, branches $\ge 70\%$), path alias resolution via `vite-tsconfig-paths`, and zero production bundle impact (First Load JS maintained at 103 kB).
- **ADR-021**: Scoped Coverage Strategy for Legacy Modules:
  - Context: Phase 11A backfills unit tests but legacy modules (from Phase 2–10) chưa có test.
  - Decision: Áp dụng coverage thresholds theo glob scope, không global.
    - `src/lib/validations/`: ≥ 95% lines.
    - `src/lib/`: ≥ 90% lines.
    - `src/components/`: ≥ 80% lines.
    - `src/lib/actions/`: ≥ 70% lines (async).
  - Consequence: Không fail CI khi thêm module mới chưa có test. Threshold sẽ tăng dần ở các phase sau.
- **ADR-022**: Global HTTP Security Headers, PII Masking, and Security Hardening Posture:
  - Context: Production readiness requires robust defense-in-depth against XSS, clickjacking, MIME sniffing, data leakage, and unauthorized cross-origin resource embedding.
  - Decision:
    1. Global HTTP Security Headers configured in `next.config.ts` via `headers()`:
       - Content-Security-Policy (CSP): `default-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https:; frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'`
       - Strict-Transport-Security (HSTS): `max-age=63072000; includeSubDomains; preload`
       - X-Frame-Options: `DENY`
       - X-Content-Type-Options: `nosniff`
       - Referrer-Policy: `strict-origin-when-cross-origin`
       - Permissions-Policy: `camera=(), microphone=(), geolocation=(), browsing-topics=()`
       - Server fingerprinting suppressed via `poweredByHeader: false`.
    2. PII Masking: Redact IP addresses (IPv4 to `/24` e.g., `192.168.1.xxx`, IPv6 to `/48`) and emails (redacted local-part) in all admin security audit alerts and logging.
    3. Dependency posture: Transitive dev/build dependencies (PostCSS in Next 15, deepmerge-ts in Prisma) evaluated as non-exploitable; breaking major updates (`--force`) strictly avoided.
    4. Standalone load testing script with k6 created (`scripts/load-test.js`), execution deferred to Phase 12 staging.
  - Consequence: Strict adherence to OWASP Top 10 guidelines; zero bundle impact; First Load JS remains locked at 103 kB.
- **ADR-023**: Production Vercel & Neon Serverless Dual-URL Deployment Architecture:
  - Context: Production serverless deployment requires resilient connection pooling to handle high-concurrency request spikes without exhausting database connections, while maintaining direct unpooled access for executing schema migrations.
  - Decision:
    1. Hosting on Vercel Serverless Functions in Sydney (`syd1`), set in `vercel.json` (was Singapore `sin1` until 2026-12-22).
    2. Neon Serverless PostgreSQL with dual-connection URLs: `DATABASE_URL` (pooled via PgBouncer for Next.js runtime queries) and `DATABASE_URL_UNPOOLED` (unpooled direct connection for `prisma migrate deploy`; named `DIRECT_URL` until 2026-12-19, renamed to match `neon env pull` and the Neon Vercel integration).
    3. Production Node engine requirement locked to `>=20.0.0` in `package.json`.
    4. Functions and database in the same region: the Neon project lives in `aws-ap-southeast-2` (Sydney), so functions run in `syd1`. Running them in `sin1` added a Singapore–Sydney round trip (about 90 ms) to every query. Moving both to Singapore later means a new Neon project in `aws-ap-southeast-1` and setting `vercel.json` back to `sin1`.
    5. Instant rollback readiness via `vercel rollback` (< 30s) and Neon copy-on-write database branch snapshots.
  - Consequence: High serverless concurrency scaling, zero connection starvation, instant rollback capability, and zero production bundle growth.
- **ADR-024**: Word study (tap-to-translate, word pages, read-aloud), added 2026-12-22:
  - Decision:
    1. Every word of an article gets an in-context Vietnamese meaning from Gemini, stored per article in `ArticleGlossary` (JSON keyed by lower-case word) and never in `Article`, so article queries stay small. The reader loads it after the page is idle from `GET /api/articles/[id]/glossary?v=<updatedAt>`; a matching `v` is cached as immutable.
    2. `ArticleLemma` lists, per article, the lemmas with a word page and their written forms; `Lexeme` holds one dictionary entry per lemma (synonyms, antonyms, word family, collocations, examples), shared by all articles.
    3. Public requests never call Gemini. Glossaries and dictionary entries are made without anyone pressing a button (`src/lib/glossary/auto.ts`):
       - When an article is published (created as published, edited while published, or switched to PUBLISHED), the admin action queues the job with `after()`, so the glossary is ready a minute or two later. The admin pages that publish have `maxDuration = 300` for this.
       - Every hour, `.github/workflows/study-data.yml` calls `GET /api/cron/study-data` with `Authorization: Bearer <CRON_SECRET>` (the GitHub secret `CRON_SECRET` must equal the Vercel one). Each call works for up to 270 s: first glossaries that are missing, unfinished or made from text that has since changed, newest article first, then dictionary entries 36 at a time. The workflow calls again while the run stopped only for time.
       - A used-up Gemini quota or a wrong key stops the run at once; an overloaded model skips to the next article. The next hourly run carries on. A glossary that still misses words is saved with a `partial:` prefix on `sourceHash`, so it is picked up again.
       - The "Dữ liệu học từ" panel on the edit and sentence pages still lets an admin do it at once. `/words/[lemma]` is a 404 for a word without data.
    4. Rebuilding a glossary keeps earlier meanings and pays only for new words; a sentence hash marks a glossary whose article text changed.
    5. Read-aloud uses the browser's own English voices (`speechSynthesis`), sentence by sentence; nothing is sent to a server.
    6. Who writes the study data (`src/lib/glossary/generate.ts`): Meta's Muse models (`src/lib/ai/meta.ts`, plain `fetch` to `https://api.meta.ai/v1/chat/completions` with strict JSON Schema output) when `MODEL_API_KEY` is set, otherwise Gemini. `STUDY_DATA_AI=meta|gemini` forces one; `META_STUDY_MODEL` picks the Muse model (default `muse-ember-1.1`, not yet compared with `muse-spark-1.3`). When Meta is overloaded, rate limited, slow or answers badly, Gemini gets the rest of that request's time. A wrong key, used-up credit or unverified billing (401/402/403/404) is a `config` stop and is not hidden behind Gemini. AI article generation stays on Gemini.
  - Consequence: Gemini quota is spent once per article and once per new lemma. On the free tier the fast model is often overloaded and the quota runs out after about ten requests, so old articles are filled in over several hourly runs. GitHub turns scheduled workflows off after 60 days without commits; re-enable it in the Actions tab if that happens.

## Database Schema Version
- Last migration: `20261223000000_add_word_study` (applied to production on 2026-12-22, before the code that reads `ArticleGlossary` was merged)
- Seed version: v1 (Original educational content seeder in `prisma/seed.ts`)

## API Contract Version
- Contract specification: OpenAPI 3.1 (`docs/api/openapi.yaml`), Server Actions (`src/lib/actions/`), Route Handlers (`src/app/api/`)
- Last breaking change: none

## Known Issues / Tech Debt
- Upstash Redis rate limiter operates with in-memory sliding window fallback in local dev without Redis credentials.
- External search engine (Meilisearch/Elasticsearch) migration deferred until catalog exceeds 10,000 articles and p95 search latency exceeds 200ms for 7 consecutive days.
- PostCSS transitive prototype pollution advisory (CVE-2023-44270) in `next@15.2.0` and `deepmerge-ts` in `prisma@6.4.1` acknowledged as low risk / non-exploitable dev/build dependencies; breaking major updates avoided.
- k6 load test execution deferred to Phase 12 staging environment (script ready at `scripts/load-test.js`).
- Admin MFA (TOTP) architectural evaluation completed; RFC 6238 TOTP roadmap scheduled for Phase 12+ enterprise tier.
- All 9 regression verification suites (`verify-db.ts`, `verify-auth.ts`, `verify-admin.ts`, `verify-public.ts`, `verify-reader.ts`, `verify-word-bank.ts`, `verify-search.ts`, `verify-history-progress.ts`, `verify-seo-a11y-perf.ts` — 226 tests total), Vitest unit & security test suite (204 tests), `typecheck`, `lint`, and Next.js production `build` pass with 100% success (430 total tests passing).

## Next Phases
- PHASE 12 — Staging & Production Deployment
- Status: Awaiting user approval (`APPROVE PHASE 11B`)



