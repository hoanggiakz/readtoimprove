import { notFound, redirect } from "next/navigation";
import { Role } from "@prisma/client";
import { auth, SessionUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { sanitizeReturnUrl } from "@/lib/url-utils";

/**
 * Masks an IPv4 or IPv6 address to prevent storing raw PII in audit logs.
 * IPv4: replaces the last octet with 'xxx' (e.g., 192.168.1.42 -> 192.168.1.xxx).
 * IPv6: preserves the first 3 groups and masks the remainder.
 */
export function maskIpAddress(ip?: string | null): string {
  if (!ip || typeof ip !== "string") return "unknown";
  const trimmed = ip.trim();
  if (!trimmed) return "unknown";

  // Check IPv4
  if (trimmed.includes(".")) {
    const parts = trimmed.split(".");
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.xxx`;
    }
  }

  // Check IPv6
  if (trimmed.includes(":")) {
    const parts = trimmed.split(":");
    if (parts.length >= 3) {
      return `${parts[0]}:${parts[1]}:${parts[2]}:xxxx:xxxx:xxxx`;
    }
  }

  return "masked";
}

/**
 * Masks an email address to protect personal identifiable information.
 * E.g., user@example.com -> u***r@example.com
 * If user part <= 2 chars: e.g., ab@example.com -> a*@example.com
 */
export function maskEmail(email?: string | null): string {
  if (!email || typeof email !== "string" || !email.includes("@")) {
    return "masked@unknown";
  }
  const [local, domain] = email.split("@");
  if (!local || !domain) return "masked@unknown";

  if (local.length <= 1) {
    return `*@${domain}`;
  }
  if (local.length === 2) {
    return `${local[0]}*@${domain}`;
  }
  return `${local[0]}${"*".repeat(local.length - 2)}${local[local.length - 1]}@${domain}`;
}

/**
 * Enforces that the incoming request has a valid authenticated session.
 * Throws redirect to /login if unauthenticated.
 */
export async function requireAuth(returnUrl?: string): Promise<SessionUser> {
  const session = await auth();

  if (!session || !session.user) {
    const safeUrl = sanitizeReturnUrl(returnUrl, "");
    const destination = safeUrl ? `/login?returnUrl=${encodeURIComponent(safeUrl)}` : "/login";
    redirect(destination);
  }

  return session.user;
}

/**
 * Enforces strict Administrator privileges on Server Components and Server Actions.
 * 1. Verifies authenticated session.
 * 2. Real-time PostgreSQL database check verifying role === 'ADMIN' and isActive === true.
 * 3. Logs unauthorized attempts to AuditLog table with PII masking.
 * 4. Answers every failure with notFound(), so the console looks exactly like a
 *    path that does not exist: no redirect to /login and no 403 page that would
 *    confirm it is there. The proxy (src/proxy.ts) already does this first; this is
 *    the authoritative check, since it also sees demotions, deactivations and
 *    password changes that a still-valid token cannot reflect.
 */
export async function requireAdmin(returnUrl: string = "/secure-console-x7"): Promise<SessionUser> {
  const session = await auth();

  if (!session || !session.user || !session.user.id) {
    notFound();
  }

  const user = await prisma.user.findUnique({
    where: { id: session.user.id },
    select: {
      id: true,
      email: true,
      name: true,
      role: true,
      isActive: true,
    },
  });

  if (!user || !user.isActive || user.role !== Role.ADMIN) {
    // Log security violation to AuditLog table with masked email
    try {
      await prisma.auditLog.create({
        data: {
          userId: session.user.id,
          action: "UNAUTHORIZED_ADMIN_ACCESS_ATTEMPT",
          entity: "AdminConsole",
          entityId: returnUrl,
          details: JSON.stringify({
            attemptedBy: maskEmail(session.user.email),
            actualRole: user?.role || "UNKNOWN",
            isActive: user?.isActive ?? false,
          }),
        },
      });
    } catch (auditError) {
      console.error("Failed to record security audit log:", auditError);
    }

    notFound();
  }

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

/**
 * Records an authorized administrative mutation in the AuditLog with PII masking.
 */
export async function logAudit(params: {
  userId?: string;
  action: string;
  entity: string;
  entityId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
}) {
  try {
    return await prisma.auditLog.create({
      data: {
        userId: params.userId,
        action: params.action,
        entity: params.entity,
        entityId: params.entityId,
        details: params.details ? JSON.stringify(params.details) : null,
        ipAddress: params.ipAddress ? maskIpAddress(params.ipAddress) : null,
        userAgent: params.userAgent,
      },
    });
  } catch (error) {
    console.error("Error writing audit log:", error);
  }
}

// In-Memory Sliding Window Rate Limiter for Authentication Protection
interface RateLimitRecord {
  count: number;
  resetTime: number;
}

const rateLimitStore = new Map<string, RateLimitRecord>();

/**
 * Sliding window in-memory rate limiter.
 * Default: 5 attempts per 15 minutes per key.
 */
export function checkRateLimit(
  key: string,
  maxAttempts: number = 5,
  windowMs: number = 15 * 60 * 1000
): { allowed: boolean; remaining: number; resetTime: number } {
  const now = Date.now();
  const record = rateLimitStore.get(key);

  if (!record || now > record.resetTime) {
    rateLimitStore.set(key, { count: 1, resetTime: now + windowMs });
    return { allowed: true, remaining: maxAttempts - 1, resetTime: now + windowMs };
  }

  if (record.count >= maxAttempts) {
    return { allowed: false, remaining: 0, resetTime: record.resetTime };
  }

  record.count += 1;
  return { allowed: true, remaining: maxAttempts - record.count, resetTime: record.resetTime };
}

/**
 * Resets rate limit for a key upon successful authentication.
 */
export function resetRateLimit(key: string): void {
  rateLimitStore.delete(key);
}
