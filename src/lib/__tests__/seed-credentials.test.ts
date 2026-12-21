import { describe, expect, it } from "vitest";
import { MIN_SEED_PASSWORD_LENGTH, readSeedPassword } from "../seed-credentials";

describe("readSeedPassword", () => {
  it("returns null when the variable is unset or blank", () => {
    expect(readSeedPassword("ADMIN_INITIAL_PASSWORD", {})).toBeNull();
    expect(readSeedPassword("ADMIN_INITIAL_PASSWORD", { ADMIN_INITIAL_PASSWORD: "" })).toBeNull();
    expect(readSeedPassword("ADMIN_INITIAL_PASSWORD", { ADMIN_INITIAL_PASSWORD: "   " })).toBeNull();
  });

  it("returns a long, unpublished password unchanged", () => {
    const password = "a-Fresh-Password-9174";
    expect(readSeedPassword("ADMIN_INITIAL_PASSWORD", { ADMIN_INITIAL_PASSWORD: password })).toBe(
      password,
    );
  });

  it("rejects passwords shorter than the minimum", () => {
    const short = "x".repeat(MIN_SEED_PASSWORD_LENGTH - 1);
    expect(() =>
      readSeedPassword("SEED_LEARNER_PASSWORD", { SEED_LEARNER_PASSWORD: short }),
    ).toThrow(/SEED_LEARNER_PASSWORD must be at least 16 characters/);
  });

  it.each([
    "AdminDevSecret2026!ChangeMe",
    "Learner2026!Password",
    "ChangeThisPasswordImmediatelyInProduction2026!",
    "REPLACE_WITH_STRONG_PRODUCTION_PASSWORD_2026!",
    "admindevsecret2026!changeme",
  ])("rejects the published password %s", (published) => {
    expect(() =>
      readSeedPassword("ADMIN_INITIAL_PASSWORD", { ADMIN_INITIAL_PASSWORD: published }),
    ).toThrow(/published in the ReadToImprove repository/);
  });

  it("never puts the value in the error message", () => {
    const published = "AdminDevSecret2026!ChangeMe";
    try {
      readSeedPassword("ADMIN_INITIAL_PASSWORD", { ADMIN_INITIAL_PASSWORD: published });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).not.toContain(published);
    }
  });
});
