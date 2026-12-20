// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { SignJWT } from "jose";
import { isAdminSessionToken } from "@/lib/admin-gate";

const SECRET = "7d1e3a5c9b2f4d6e8a0c1b3d5f7e9a2c4b6d8f0e1a3c5e7b9d2f4a6c8e0b1d3f";
const OTHER_SECRET = "0a2c4e6b8d1f3a5c7e9b2d4f6a8c1e3b5d7f9a0c2e4b6d8f1a3c5e7b9d0f2a4c";
const prod = { NODE_ENV: "production", AUTH_SECRET: SECRET };

async function token(
  claims: Record<string, unknown>,
  { secret = SECRET, expiresIn = "7d", sub = "admin-1" }: { secret?: string; expiresIn?: string; sub?: string } = {}
) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(sub)
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(new TextEncoder().encode(secret));
}

describe("isAdminSessionToken", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("accepts a valid ADMIN token", async () => {
    expect(await isAdminSessionToken(await token({ role: "ADMIN" }), prod)).toBe(true);
  });

  it("rejects a missing token", async () => {
    expect(await isAdminSessionToken(undefined, prod)).toBe(false);
    expect(await isAdminSessionToken("", prod)).toBe(false);
  });

  it("rejects a valid token of a regular user", async () => {
    expect(await isAdminSessionToken(await token({ role: "USER" }), prod)).toBe(false);
  });

  it("rejects a token without a role claim", async () => {
    expect(await isAdminSessionToken(await token({}), prod)).toBe(false);
  });

  it("rejects an ADMIN token signed with another secret", async () => {
    expect(await isAdminSessionToken(await token({ role: "ADMIN" }, { secret: OTHER_SECRET }), prod)).toBe(false);
  });

  it("rejects an expired ADMIN token", async () => {
    const expired = await token({ role: "ADMIN" }, { expiresIn: "-1s" });
    expect(await isAdminSessionToken(expired, prod)).toBe(false);
  });

  it("rejects an ADMIN token without a subject", async () => {
    expect(await isAdminSessionToken(await token({ role: "ADMIN" }, { sub: "" }), prod)).toBe(false);
  });

  it("rejects a token whose payload was edited to claim ADMIN", async () => {
    const [header, , signature] = (await token({ role: "USER" })).split(".");
    const forgedPayload = Buffer.from(JSON.stringify({ sub: "u1", role: "ADMIN" })).toString("base64url");
    expect(await isAdminSessionToken(`${header}.${forgedPayload}.${signature}`, prod)).toBe(false);
  });

  it("rejects an unsigned (alg: none) token", async () => {
    const header = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({ sub: "u1", role: "ADMIN" })).toString("base64url");
    expect(await isAdminSessionToken(`${header}.${payload}.`, prod)).toBe(false);
  });

  it("fails closed when AUTH_SECRET is missing in production", async () => {
    const adminToken = await token({ role: "ADMIN" });
    expect(await isAdminSessionToken(adminToken, { NODE_ENV: "production" })).toBe(false);
  });
});
