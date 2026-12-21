import { config } from "dotenv";
import { defineConfig } from "prisma/config";

// Prisma 7 no longer reads .env by itself. Like Prisma 6, the CLI reads only
// .env (not .env.local), and variables already set in the shell win.
config({ quiet: true });

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  datasource: {
    // Migrate needs a direct connection: on Neon the pooled DATABASE_URL goes
    // through PgBouncer. Locally and in CI both variables name the same database.
    url: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || "",
  },
});
