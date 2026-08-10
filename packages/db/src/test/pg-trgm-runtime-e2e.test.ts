import { describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import type { Database } from "../client";
import { getInstitutions, upsertInstitutions } from "../queries/institutions";
import { withReplicas } from "../replicas";
import * as schema from "../schema";

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://postgres:postgres@localhost:5433/midday_test";
const SKIP = !process.env.TEST_DATABASE_URL;
const FIXTURE_ID = "pg-trgm-runtime-smoke";

describe.skipIf(SKIP)("pg_trgm runtime schema", () => {
  test("works from a new direct session without extensions in search_path", async () => {
    const pool = new Pool({
      connectionString: TEST_DATABASE_URL,
      max: 1,
      options: "-c search_path=public,pg_catalog",
    });
    const primaryDb = drizzle(pool, { schema, casing: "snake_case" });
    const db = withReplicas(
      primaryDb,
      [primaryDb],
      (replicas) => replicas[0]!,
    ) as Database;

    try {
      const searchPath = await pool.query<{ search_path: string }>(
        "SHOW search_path",
      );
      expect(
        searchPath.rows[0]?.search_path
          .split(",")
          .map((schemaName) => schemaName.trim()),
      ).toEqual(["public", "pg_catalog"]);

      await upsertInstitutions(db, [
        {
          id: FIXTURE_ID,
          name: "Runtime Trigram Bank",
          logo: null,
          provider: "gocardless",
          countries: ["US"],
          availableHistory: null,
          maximumConsentValidity: null,
          popularity: 0,
          type: null,
        },
      ]);

      const results = await getInstitutions(db, {
        countryCode: "US",
        q: "Trigrm",
        limit: 10,
      });

      expect(results.some((institution) => institution.id === FIXTURE_ID)).toBe(
        true,
      );

      const operatorResult = await pool.query<{ matches: boolean }>(
        "SELECT 'Runtime Trigram Bank' OPERATOR(extensions.%>) 'Runtime Trigram Bank' AS matches",
      );
      expect(operatorResult.rows[0]?.matches).toBe(true);
    } finally {
      await pool.query("DELETE FROM public.institutions WHERE id = $1", [
        FIXTURE_ID,
      ]);
      await pool.end();
    }
  });
});
