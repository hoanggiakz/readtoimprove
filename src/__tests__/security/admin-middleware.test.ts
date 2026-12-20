// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { SignJWT } from "jose";
import { middleware, config } from "@/middleware";
import { SESSION_COOKIE_NAME } from "@/lib/session-cookie";
import { ADMIN_BASE_PATH } from "@/lib/admin-route";

const SECRET = "4b6d8f0a2c4e6b8d1f3a5c7e9b2d4f6a8c1e3b5d7f9a0c2e4b6d8f1a3c5e7b9d";

async function sessionToken(role: string) {
  return new SignJWT({ role })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject("user-1")
    .setIssuedAt()
    .setExpirationTime("7d")
    .sign(new TextEncoder().encode(SECRET));
}

function request(path: string, token?: string) {
  const headers = new Headers();
  if (token) headers.set("cookie", `${SESSION_COOKIE_NAME}=${token}`);
  return new NextRequest(new URL(path, "https://example.test"), { headers });
}

function expectHidden(response: Response) {
  expect(response.status).toBe(404);
  expect(response.headers.get("x-middleware-rewrite")).toBe("https://example.test/not-found");
  expect(response.headers.get("location")).toBeNull();
}

describe("admin console middleware", () => {
  beforeEach(() => {
    vi.stubEnv("AUTH_SECRET", SECRET);
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("matches the admin base path and everything below it", () => {
    expect(config.matcher).toEqual([ADMIN_BASE_PATH, `${ADMIN_BASE_PATH}/:path*`]);
  });

  it("answers an anonymous visitor with the 404 page instead of a login redirect", async () => {
    expectHidden(await middleware(request(`${ADMIN_BASE_PATH}/users`)));
  });

  it("answers a regular user with the 404 page", async () => {
    expectHidden(await middleware(request(ADMIN_BASE_PATH, await sessionToken("USER"))));
  });

  it("answers a forged or garbage session cookie with the 404 page", async () => {
    expectHidden(await middleware(request(ADMIN_BASE_PATH, "abc.def.ghi")));
  });

  it("lets an ADMIN session through to the page", async () => {
    const response = await middleware(request(`${ADMIN_BASE_PATH}/articles`, await sessionToken("ADMIN")));
    expect(response.headers.get("x-middleware-next")).toBe("1");
    expect(response.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("marks admin responses noindex and uncacheable", async () => {
    const response = await middleware(request(ADMIN_BASE_PATH, await sessionToken("ADMIN")));
    expect(response.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  it("adds nothing to the hidden 404 that a real 404 would not have", async () => {
    const response = await middleware(request(ADMIN_BASE_PATH));
    expect(response.headers.get("x-robots-tag")).toBeNull();
    expect(response.headers.get("cache-control")).toBeNull();
  });
});
