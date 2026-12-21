# Vercel & Production Infrastructure Setup Runbook

**Project:** ReadToImprove  
**Phase:** 12 — Deployment & Production Verification  
**Target Environment:** Production (Vercel + Neon + Upstash)  

---

## 1. Neon Serverless PostgreSQL Provisioning

1. Log in to [Neon Console](https://console.neon.tech/).
2. Create a new project:
   - **Project Name:** `readtoimprove`
   - **Database Name:** `neondb`
   - **Region:** `Asia Pacific (Singapore) - ap-southeast-1`
   - **Postgres Version:** 16
3. Navigate to **Connection Details**:
   - Select **Pooled connection**: Copy the connection string. This is your `DATABASE_URL`.
     - Ensure `?sslmode=require&pgbouncer=true` is appended.
   - Select **Direct connection**: Copy the connection string. This is your `DATABASE_URL_UNPOOLED` (the name `neon env pull` and the Neon Vercel integration use).
     - Ensure `?sslmode=require` is appended.
4. Save both strings securely in your password manager.

---

## 2. Upstash Redis Production Provisioning

1. Log in to [Upstash Console](https://console.upstash.com/).
2. Create a new Redis database:
   - **Name:** `readtoimprove-redis`
   - **Region:** `AP-SOUTHEAST-1 (Singapore)`
   - **Type:** Serverless / Regional
   - **Eviction:** Enabled (volatile-lru or allkeys-lru)
3. Navigate to the **REST API** section of your database page:
   - Copy `UPSTASH_REDIS_REST_URL`.
   - Copy `UPSTASH_REDIS_REST_TOKEN`.

---

## 3. Cryptographic Secrets Generation

Run the following commands locally to generate high-entropy production secrets:

```bash
# Generate 256-bit AUTH_SECRET:
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# Generate CRON_SECRET:
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
```

---

## 4. Vercel Project Linking & Environment Variables

### Option A: Using Vercel Dashboard (Recommended)

1. Open [Vercel Dashboard](https://vercel.com/dashboard) and click **Add New... -> Project**.
2. Select your `readtoimprove` GitHub repository.
3. Configure Project Settings:
   - **Framework Preset:** Next.js
   - **Root Directory:** `./`
   - **Build Command:** `npm run build` (default; runs `prisma generate && next build`, so a cached `node_modules` never ships a stale Prisma Client)
   - **Output Directory:** `.next` (default)
   - **Install Command:** `npm ci`
   - **Node.js Version:** 22.x. `package.json` pins `"engines": { "node": "22.x" }`, which overrides this setting; the open-ended `>=20.0.0` used before made Vercel pick the newest major (Node 26), which CI does not test.
4. Expand **Environment Variables** and add the following keys for **Production** and **Preview**:

| Variable Name | Environment | Value Description |
|---|:---:|---|
| `DATABASE_URL` | Production, Preview | Neon pooled connection string |
| `DATABASE_URL_UNPOOLED` | Production, Preview | Neon direct connection string (`datasource.url` in `prisma.config.ts`, used by migrations) |
| `AUTH_SECRET` | Production, Preview | 256-bit random hex string |
| `AUTH_URL` | Production | Canonical production URL (e.g. `https://readtoimprove.com`) |
| `NEXT_PUBLIC_APP_URL` | Production | Canonical production URL |
| `ADMIN_EMAIL` | Production | Production administrator email |
| `ADMIN_INITIAL_PASSWORD` | Production | Strong password ($\ge 16$ characters) |
| `UPSTASH_REDIS_REST_URL` | Production, Preview | Upstash REST URL |
| `UPSTASH_REDIS_REST_TOKEN`| Production, Preview | Upstash REST Token |
| `CRON_SECRET` | Production | Vercel Cron bearer token |

5. Click **Deploy**.

### Scheduled Publishing Cron

`vercel.json` registers `GET /api/cron/publish-scheduled` to run once a day (`0 0 * * *`, 00:00 UTC = 07:00 in Vietnam; on Hobby Vercel may invoke it anywhere up to 59 minutes later). The route publishes every `DRAFT` / `PENDING_REVIEW` article whose `scheduledAt` has passed (same logic as the admin "process scheduled" button) and writes a `SCHEDULED_ARTICLES_PROCESSED` audit entry with `trigger: "CRON"`.

- Vercel sends `Authorization: Bearer <CRON_SECRET>` automatically once `CRON_SECRET` is set. If it is missing, shorter than 32 characters, or a placeholder such as the value in `.env.production.example`, the route returns `503` and does nothing (fail closed); a wrong token returns `401`.
- **Why daily:** the Hobby plan only allows cron jobs that run once per day; a more frequent expression such as `0 * * * *` fails the deployment. As a result a scheduled article goes live at the first daily run after its `scheduledAt` (up to about a day late), with `publishedAt` set to the scheduled time. Admins can publish due articles immediately with **"Xử lý xuất bản ngay"** on the admin dashboard. On Pro, switching back to hourly (`0 * * * *`) is safe.
- Manual check after deploy:

```bash
curl -i -H "Authorization: Bearer $CRON_SECRET" https://<your-domain>/api/cron/publish-scheduled
# Expect: HTTP 200 {"success":true,"data":{"publishedCount":N,"articleIds":[...]}}
```

---

## 5. Applying Database Migrations to Neon

Prisma Migrate connects through `DATABASE_URL_UNPOOLED` (falling back to `DATABASE_URL`, see `prisma.config.ts`), and `prisma.config.ts` also loads the local `.env`; variables set in the shell take precedence. Set **both** variables in the shell so neither falls back to a local database, and check the host before migrating. PowerShell, from the project root (`Read-Host` keeps the password out of shell history):

```powershell
$env:DATABASE_URL_UNPOOLED = Read-Host "Neon direct (unpooled) connection string"
$env:DATABASE_URL = $env:DATABASE_URL_UNPOOLED
npx prisma migrate status   # must show the Neon host, not localhost
npx prisma migrate deploy
```

Verify that all migrations in `prisma/migrations/` succeed (5 as of 2026-12-19, the latest being `20261217000000_add_user_password_changed_at`).

---

## 6. (Optional) Seeding Initial Educational Content

The seed is the only way to create the first ADMIN account (registration creates USER accounts). It also adds 3 bilingual articles, 5 categories and 18 vocabulary words, and a sample learner `learner@example.com` that is created inactive and without a password unless `SEED_LEARNER_PASSWORD` is set (do not set it for production). In the same shell as section 5:

```powershell
$env:ADMIN_EMAIL = Read-Host "Admin email"
$env:ADMIN_INITIAL_PASSWORD = Read-Host "Admin password (16+ characters)"
npx prisma db seed
Remove-Item Env:DATABASE_URL, Env:DATABASE_URL_UNPOOLED, Env:ADMIN_EMAIL, Env:ADMIN_INITIAL_PASSWORD
```

If the admin account does not exist yet, the seed stops unless `ADMIN_INITIAL_PASSWORD` is set. It refuses passwords shorter than 16 characters and any password that has appeared in this repository. An existing admin keeps its password: the seed never changes it.
