// @vitest-environment node
import { describe, it, expect } from "vitest";
import * as bcrypt from "bcryptjs";
import { BCRYPT_COST, DUMMY_PASSWORD_HASH } from "@/lib/password";

describe("DUMMY_PASSWORD_HASH", () => {
  it("is a well-formed bcrypt hash", () => {
    expect(DUMMY_PASSWORD_HASH).toMatch(/^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/);
  });

  it("uses the same cost as real password hashes, so comparing takes as long", () => {
    expect(bcrypt.getRounds(DUMMY_PASSWORD_HASH)).toBe(BCRYPT_COST);
  });

  it("matches none of the passwords an attacker is likely to try", async () => {
    for (const guess of ["", "password", "Password123", "Learner2026!Password"]) {
      expect(await bcrypt.compare(guess, DUMMY_PASSWORD_HASH)).toBe(false);
    }
  });
});
