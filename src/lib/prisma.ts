import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";

/**
 * node-postgres 8 treats sslmode=require (and prefer, verify-ca) as
 * verify-full: it checks the server certificate. pg 9 will give them their
 * weaker libpq meaning, so spell out verify-full to keep the check. Neon's
 * connection strings use sslmode=require; a URL without sslmode (local, CI)
 * is returned unchanged.
 */
export function withVerifiedSsl(connectionString: string | undefined): string | undefined {
  if (!connectionString) return connectionString;
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    return connectionString;
  }
  const mode = url.searchParams.get("sslmode");
  if (mode === "require" || mode === "prefer" || mode === "verify-ca") {
    url.searchParams.set("sslmode", "verify-full");
    return url.toString();
  }
  return connectionString;
}

/**
 * Prisma 7 talks to PostgreSQL through the node-postgres driver. Every client
 * in the app, the seed and the scripts is made here so they share one setup.
 */
export function createPrismaClient(connectionString = process.env.DATABASE_URL): PrismaClient {
  const adapter = new PrismaPg({
    connectionString: withVerifiedSsl(connectionString),
    // node-postgres waits forever by default; Prisma 6 gave up after 5 s.
    connectionTimeoutMillis: 5_000,
  });
  return new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma = globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;

export default prisma;
