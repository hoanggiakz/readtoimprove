# ReadToImprove: Admin & System Security Specification

## 1. Threat Model & Philosophy
In ReadToImprove, the administrative interface controls published content, user accounts, and system operations. Security must be uncompromising:
1. **Zero Public Footprint**: The administrative console URL is completely hidden from public discoverability.
2. **Defense in Depth**: A hidden URL is merely a layer of obscurity, not security. Real security is strictly enforced through server-side authentication, role authorization, and audit logging.
3. **Fail Closed**: Any unauthenticated request to an administrative endpoint immediately fails with `401 Unauthorized`. Any authenticated non-admin user request immediately fails with `403 Forbidden` and logs a security event.

---

## 2. Stealth Route Architecture

### 2.1 Route Obscuration
- **Path**: the console lives at `/secure-console-x7`, the folder name of `src/app/secure-console-x7`, exported as `ADMIN_BASE_PATH` from `src/lib/admin-route.ts`. It is not configurable at runtime. The repository is public, so the path is not a secret; obscuring it only keeps it out of casual view. Access control is the server-side check in section 2.2.
- **Hidden from non-admins** (`src/proxy.ts`, the Next.js 16 name for middleware): every request under the path without a valid, unexpired session token whose `role` claim is `ADMIN` is rewritten to an unknown path and gets the site's ordinary 404 page, with the same headers as a URL that does not exist. There is no redirect to `/login` that would confirm the console exists. Server Action POSTs under the path are filtered the same way. A misconfigured `AUTH_SECRET` also yields 404 (fail closed).
- **Authoritative check**: the middleware cannot read the database, so `requireAdmin()` in the admin layout and in every admin Server Action re-checks role, `isActive` and the password-change time. It answers every failure with `notFound()` and records `UNAUTHORIZED_ADMIN_ACCESS_ATTEMPT` in the audit log when a signed-in non-admin reaches it.
- **Search engines**: `robots.txt` does not list the console, because robots.txt is public. Admin pages send `noindex, nofollow` both as `<meta name="robots">` and as an `X-Robots-Tag` header, with `Cache-Control: private, no-store`.
- **Entry points for administrators**: the account menu shows "Trang quản trị" and article pages show "Sửa bài này" only for ADMIN sessions. Both are rendered on the server, so the path is not part of the JavaScript or HTML other visitors receive.

### 2.2 Server-Side Authorization Pipeline

```mermaid
sequenceDiagram
    autonumber
    actor Admin as Admin Browser
    participant Server as Next.js Server (RSC / Server Action)
    participant Auth as Session & Token Verifier
    participant DB as PostgreSQL (Prisma)
    participant Audit as Audit Logger

    Admin->>Server: Request /secure-console-x7 or execute AdminAction()
    Server->>Auth: Extract HTTP-Only Cookie Session
    alt No valid session
        Auth-->>Server: null
        Server-->>Admin: HTTP 401 / Redirect to /login
    else Valid session present
        Auth->>DB: Query User by Session ID (Check isActive & role)
        alt User not active OR role != ADMIN
            DB-->>Server: Role = USER
            Server->>Audit: Log unauthorized attempt (IP, User ID, Route)
            Server-->>Admin: HTTP 403 Forbidden
        else User active AND role == ADMIN
            DB-->>Server: Role = ADMIN
            Server->>Server: Execute mutation / Render Admin RSC
            Server->>Audit: Record Admin Action in AuditLog
            Server-->>Admin: 200 OK / Mutation Result
        end
    end
```

---

## 3. The `requireAdmin()` Server Guard

All Admin Server Components, Server Actions, and Route Handlers must invoke the centralized authorization guard:

```typescript
// src/lib/security.ts
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { redirect } from 'next/navigation';

export async function requireAdmin() {
  const session = await auth();

  if (!session || !session.user || !session.user.id) {
    redirect('/login?returnUrl=/secure-console-x7');
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: { id: true, email: true, role: true, isActive: true },
  });

  if (!user || !user.isActive || user.role !== 'ADMIN') {
    // Log security warning
    console.warn(`[SECURITY ALERT] Unauthorized admin access attempt by: ${session.user.id}`);
    throw new Error('403 Forbidden: Administrator privileges required.');
  }

  return user;
}
```

---

## 4. Admin Account Bootstrapping & Credential Lifecycle

### 4.1 Initial Admin Provisioning
The initial administrator account is generated deterministically during database seeding (`prisma/seed.ts`) using protected environment variables:
```env
ADMIN_EMAIL="admin@readtoimprove.com"
ADMIN_INITIAL_PASSWORD="GenerateStrongInitialPassword2026!"
```
- **Hashing**: Initial password is salt-hashed using `bcrypt` (12 rounds).
- **Security Check**: The seed script checks if an `ADMIN` user already exists. If present, it skips recreation to prevent overwriting modified passwords.
- **Git Hygiene**: Neither `.env` nor `.env.local` are ever committed. Only `.env.example` with dummy values is kept in version control.

### 4.2 Password Rotation & Updates
The admin console includes an Account Security panel allowing the administrator to update their email and change their password (verifying current password before hashing the replacement).

---

## 5. Defense Against Common Vulnerabilities

| Threat | Mitigation Mechanism |
| :--- | :--- |
| **Brute Force / Credential Stuffing** | In-memory or Redis-backed sliding window rate limiter on `/api/auth/*` (max 5 failed attempts per 15 minutes per IP). |
| **SQL Injection** | Exclusively use Prisma ORM parameterized queries; raw SQL is prohibited unless using `$queryRaw` with tagged template literals. |
| **Cross-Site Scripting (XSS)** | React automatic JSX encoding, strict Content Security Policy (CSP) headers, and DOMPurify for any HTML snippet rendering. |
| **Cross-Site Request Forgery (CSRF)** | Next.js Server Actions enforce built-in origin and host header validation; cookies use `SameSite=Lax` or `Strict` with `Secure` flag. |
| **Session Hijacking** | Sessions stored in `HttpOnly`, `Secure`, `SameSite=Lax` cookies; invalidation on password change. |
| **Malicious File Uploads** | Strict MIME-type checking (JPEG, PNG, WebP only), magic number byte verification, maximum size limit (5MB), and stored in isolated object storage with sanitized UUID filenames. |
