# Secrets Management & Key Rotation Runbook: ReadToImprove

**Date:** 2026-09-27  
**Scope:** Application Secrets, Session Keys, Database Credentials, and Administrator Passwords  
**Standard:** NIST SP 800-57 (Recommendation for Key Management)  

---

## 1. Inventory of Critical Secrets

| Secret Identifier | Environment Variable | Usage Scope | Key Strength / Format | Current Location | Rotation Cycle |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Session JWT Secret** | `AUTH_SECRET` | Signing and verifying user session JWT tokens (`jose`) | 256-bit+ cryptographic random string (min 32 chars) | Environment variable (`.env`, Vercel Secrets) | 90 days / on compromise |
| **PostgreSQL Connection** | `DATABASE_URL` | Prisma ORM database connection string | `postgresql://user:pass@host:port/db?schema=public` | Environment variable (GitHub Secrets, Vercel Secrets) | 180 days / on DB maintenance |
| **Admin Initial Password** | `ADMIN_INITIAL_PASSWORD` | Seeds initial administrator account on database init | $\ge 16$ characters with uppercase, lowercase, numbers, symbols | Environment variable (`.env`) | Rotated immediately on first login |
| **Upstash Redis Token** | `UPSTASH_REDIS_REST_TOKEN` | Authenticates distributed rate limiter API requests | Base64 token | Environment variable | 180 days |
| **Cron Bearer Token** | `CRON_SECRET` | Authenticates Vercel Cron calls to `/api/cron/publish-scheduled` | Random hex string | Environment variable (Vercel Secrets) | 180 days / on compromise |

**`AUTH_SECRET` enforcement (`src/lib/auth-secret.ts`):** when `NODE_ENV=production` (this includes Vercel Preview), signing or verifying a session throws `AuthSecretError` if `AUTH_SECRET` is missing, shorter than 32 characters, or a known public value (documented examples, the former hard-coded default, the former CI fallback, still public in git history). There is no production fallback. Never copy the local `.env` value to Vercel; generate a fresh secret per environment. The same placeholder and 32-character rules apply to `CRON_SECRET`. Outside production an unset `AUTH_SECRET` falls back to a dev-only value with a console warning.

---

## 2. Standard Secret Rotation Procedures

### 2.1 Rotating `AUTH_SECRET` (Logs Out All Users)

The application signs and verifies session JWTs with a **single** key, `AUTH_SECRET` (`src/lib/auth.ts`). There is no dual-key or previous-key support: a token signed with the old secret fails verification as soon as the new secret is live. Rotating `AUTH_SECRET` therefore ends every active session, and every user (admins included) must log in again. No data is lost.

1. **Schedule the Rotation:**
   - Pick a low-traffic window and, if needed, tell users they will be asked to log in again.
2. **Generate New Cryptographic Key:**
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
   - Must be at least 32 characters and not a documented placeholder, or production will refuse it (see the enforcement note in section 1).
3. **Update the Environment Variable:**
   - Vercel Dashboard → Project → Settings → Environment Variables → edit `AUTH_SECRET` for **Production**. Rotate the **Preview** value separately; it should never equal the production secret.
4. **Redeploy:**
   - Environment variable changes apply only to new deployments. Redeploy the current production deployment; the new secret takes effect when it goes live.
5. **Verify:**
   - Log in with an admin account and confirm `/secure-console-x7` loads. Requests carrying old cookies are treated as logged out.

> Zero-downtime rotation (keeping the old key valid for a grace period, e.g. via an `AUTH_SECRET_PREVIOUS` variable) is **not implemented**. Supporting it requires a code change in `verifySessionToken()` to try the previous key when verification with the current key fails.

---

### 2.2 Rotating `DATABASE_URL`

1. **Provision New Database Credentials:**
   - In PostgreSQL / cloud provider (Neon / Supabase / RDS), create a secondary user with identical table permissions:
     ```sql
     CREATE USER app_user_v2 WITH PASSWORD 'NewSecurePass2026!';
     GRANT ALL PRIVILEGES ON DATABASE readtoimprove TO app_user_v2;
     GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO app_user_v2;
     ```
2. **Update Hosting Environment Configuration:**
   - Update `DATABASE_URL` in Vercel / GitHub Actions Secrets to point to `app_user_v2`.
3. **Trigger Zero-Downtime Deployment:**
   - Trigger deployment. Next.js serverless instances drain active connections to the old user and establish connections using `app_user_v2`.
4. **Revoke Old Database Credentials:**
   - After confirming successful health checks on the new deployment:
     ```sql
     REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM app_user_v1;
     DROP USER app_user_v1;
     ```

---

### 2.3 Rotating Administrator Password

#### Routine change (admin knows the current password)

Any signed-in user, admins included, changes their own password at **`/me/security`** (`changePasswordAction` in `src/lib/actions/auth.ts`):

- Requires the current password; the new one must have at least 8 characters with a letter and a digit, at most 72 bytes (bcrypt limit), and differ from the current one. Admins should still use 16+ characters (policy in section 1).
- Rate limited to 5 attempts per minute per user. Writes `PASSWORD_CHANGED` to `AuditLog`, or `PASSWORD_CHANGE_FAILED` for a wrong current password.
- Stores the new bcrypt hash (cost 12) and sets `User.passwordChangedAt`. `auth()` rejects every session whose JWT `iat` is earlier, so **all other devices are logged out**; the browser that made the change receives a fresh session cookie and stays signed in.
- `iat` has one-second resolution: a token issued in the same second as the change, just before it, is not rejected. Other users are not affected and `AUTH_SECRET` does not need to change.

#### Reset (current password forgotten or account compromised)

There is no "forgot password" flow and the Admin Console cannot set passwords. Re-running `prisma db seed` with a new `ADMIN_INITIAL_PASSWORD` does **not** work either: the seed upserts the admin by email and only updates `role`/`isActive` for an existing account, never `passwordHash`. Reset the password directly in the database:

1. **Generate the bcrypt hash locally** (cost 12, same as the application). Reading the password with `read -s` keeps it out of shell history:
   ```bash
   read -rsp "New admin password: " NEW_ADMIN_PASSWORD && echo && export NEW_ADMIN_PASSWORD
   node -e "require('bcryptjs').hash(process.env.NEW_ADMIN_PASSWORD, 12).then(console.log)"
   unset NEW_ADMIN_PASSWORD
   ```
2. **Update the row** in the Neon SQL Editor (or `psql "$DATABASE_URL_UNPOOLED"`). Setting `passwordChangedAt` logs out every existing session of this account; `updatedAt` is maintained by Prisma, not by the database, so set it explicitly:
   ```sql
   UPDATE "User"
   SET "passwordHash" = '<bcrypt-hash-from-step-1>',
       "passwordChangedAt" = NOW(),
       "updatedAt" = NOW()
   WHERE "email" = '<admin-email>' AND "role" = 'ADMIN';
   -- Expect: UPDATE 1
   ```
3. **Verify:** log in at `/login` with the new password and confirm `/secure-console-x7` loads; the old password must be rejected, and a browser that was signed in before must be sent back to `/login`.
4. **Record the change:** this update bypasses the application, so no `AuditLog` entry is written. Note who changed it and when in the incident or change log.

**Other ways to end sessions.** `logoutAction` only clears the cookie in the browser that calls it. Deactivating an account blocks its sessions only while it stays deactivated: the same tokens work again after reactivation. To end one account's sessions, change or reset its password as above; rotating `AUTH_SECRET` (section 2.1) ends every user's sessions.

---

## 3. Emergency Secret Revocation (Compromise Response)

In the event of an uncommitted secret leak, unauthorized repository commit, or server intrusion:

1. **Immediate Revocation (< 15 Minutes):**
   - **Step 1:** Generate new `AUTH_SECRET`:
     ```bash
     openssl rand -base64 64
     ```
   - **Step 2:** Immediately replace `AUTH_SECRET` in production environment settings and redeploy instantly. This terminates all active sessions globally, neutralizing any stolen cookies.
   - **Step 3:** Rotate PostgreSQL database password immediately in cloud provider console and redeploy with new `DATABASE_URL`.
2. **Audit Log Inspection (< 1 Hour):**
   - Query `AuditLog` table for all operations during the potential compromise window:
     ```sql
     SELECT * FROM "AuditLog" 
     WHERE "createdAt" >= NOW() - INTERVAL '24 HOURS' 
     ORDER BY "createdAt" DESC;
     ```
   - Inspect all `UNAUTHORIZED_ADMIN_ACCESS_ATTEMPT` and administrative mutations (`ARTICLE_PUBLISH`, `USER_ROLE_CHANGE`).
3. **Post-Incident Review:**
   - Check Git history to ensure no plaintext keys were committed. If committed, use `git filter-repo` or BFG Repo-Cleaner and force-push sanitized branches.
