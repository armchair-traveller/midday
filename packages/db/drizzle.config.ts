import type { Config } from "drizzle-kit";

const databaseUrl =
  process.env.DATABASE_SESSION_POOLER ||
  process.env.DATABASE_URL ||
  process.env.DATABASE_PRIMARY_URL;

export default {
  schema: "./src/schema-push.ts",
  out: "./migrations",
  dialect: "postgresql",
  casing: "snake_case",
  dbCredentials: {
    url: databaseUrl!,
  },
} satisfies Config;
