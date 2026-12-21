/**
 * Passwords for the accounts `prisma/seed.ts` creates. The repository is
 * public, so the seed never falls back to a password written in the code: it
 * reads one from the environment or, for the sample learner, creates the
 * account without a password.
 */

/** Shortest password the seed accepts for a new account. */
export const MIN_SEED_PASSWORD_LENGTH = 16;

/**
 * Passwords that have appeared in this repository (old seed defaults, example
 * env files, docs). Anyone can read them, so the seed refuses them.
 */
const PUBLISHED_PASSWORDS = new Set(
  [
    "AdminDevSecret2026!ChangeMe",
    "Learner2026!Password",
    "ChangeThisPasswordImmediatelyInProduction2026!",
    "REPLACE_WITH_STRONG_PRODUCTION_PASSWORD_2026!",
    "GenerateStrongInitialPassword2026!",
    "ChangeMeInProduction2026!",
  ].map((p) => p.toLowerCase()),
);

/**
 * Reads a seed password from `env[name]`. Returns `null` when it is unset or
 * blank. Throws when it is set but too short or one of the published values,
 * naming the variable but never echoing the value.
 */
export function readSeedPassword(
  name: string,
  env: Record<string, string | undefined> = process.env,
): string | null {
  const value = env[name];
  if (value === undefined || value.trim() === "") return null;

  if (value.length < MIN_SEED_PASSWORD_LENGTH) {
    throw new Error(`${name} must be at least ${MIN_SEED_PASSWORD_LENGTH} characters long.`);
  }
  if (PUBLISHED_PASSWORDS.has(value.toLowerCase())) {
    throw new Error(
      `${name} is a password published in the ReadToImprove repository. Choose a new one.`,
    );
  }
  return value;
}
