import { describe, expect, test } from "bun:test";
import { join } from "node:path";

const CANONICAL_MARKER = "-- CANONICAL CONTENT BEGINS\n\n";
const ROOT_BASELINE_PATH = join(
  __dirname,
  "../../../../supabase/migrations/20260810000000_application_schema.sql",
);

const RUNTIME_QUERY_FUNCTIONS = [
  "get_assigned_users_for_project",
  "get_bank_account_currencies",
  "get_project_total_amount",
  "get_team_bank_accounts_balances",
  "global_search",
  "global_semantic_search",
  "match_similar_documents_by_title",
  "total_duration",
] as const;

async function readRootBaseline() {
  return Bun.file(ROOT_BASELINE_PATH).text();
}

async function readRuntimeDatabaseSources() {
  const sourceDirectories = [
    join(__dirname, "../queries"),
    join(__dirname, "../scripts"),
  ];
  const sources: string[] = [];

  for (const directory of sourceDirectories) {
    for await (const path of new Bun.Glob("*.ts").scan({
      cwd: directory,
      absolute: true,
    })) {
      sources.push(await Bun.file(path).text());
    }
  }

  return sources.join("\n");
}

describe("Supabase migrations", () => {
  test("keep the authorization boundary synchronized with migration 0039", async () => {
    const canonical = await Bun.file(
      join(__dirname, "../../migrations/0039_harden_team_authorization.sql"),
    ).text();
    const integrationMigration = await Bun.file(
      join(
        __dirname,
        "../../../../supabase/migrations/20260810010000_authorization_boundary.sql",
      ),
    ).text();
    const markerIndex = integrationMigration.indexOf(CANONICAL_MARKER);

    expect(markerIndex).toBeGreaterThanOrEqual(0);
    expect(
      integrationMigration.slice(markerIndex + CANONICAL_MARKER.length),
    ).toBe(canonical);
  });

  test("keeps Supabase-owned auth tables outside the application baseline", async () => {
    const baseline = await readRootBaseline();

    expect(baseline).toMatch(/^--[\s\S]*\nBEGIN;\n/);
    expect(baseline.trimEnd()).toEndWith("COMMIT;");
    expect(baseline).not.toContain('CREATE TABLE "auth"."users"');
    expect(baseline).toContain('REFERENCES "auth"."users"("id")');
  });

  test("uses executable random defaults instead of quoted function names", async () => {
    const baseline = await readRootBaseline();

    expect(baseline).toContain(
      '"inbox_id" text DEFAULT public.generate_inbox(10)',
    );
    expect(baseline).toContain('"code" text DEFAULT public.nanoid(24)');
    expect(baseline).not.toContain("DEFAULT 'generate_inbox(10)'");
    expect(baseline).not.toContain("DEFAULT 'nanoid(24)'");
  });

  test("defines every custom function called directly by query SQL", async () => {
    const queryFiles = new Bun.Glob("*.ts").scan({
      cwd: join(__dirname, "../queries"),
      absolute: true,
    });
    const querySources: string[] = [];

    for await (const path of queryFiles) {
      querySources.push(await Bun.file(path).text());
    }

    const querySource = querySources.join("\n");
    const discoveredFunctions = Array.from(
      querySource.matchAll(
        /\b(?:get|global|match|total)_[a-z][a-z0-9_]*\s*\(/g,
      ),
      (match) => match[0].replace(/\s*\($/, ""),
    );
    const baseline = await readRootBaseline();

    expect([...new Set(discoveredFunctions)].sort()).toEqual(
      [...RUNTIME_QUERY_FUNCTIONS].sort(),
    );

    for (const functionName of RUNTIME_QUERY_FUNCTIONS) {
      expect(baseline).toContain(
        `CREATE OR REPLACE FUNCTION public.${functionName}(`,
      );
    }
  });

  test("schema-qualifies pg_trgm runtime functions and operators", async () => {
    const runtimeSources = await readRuntimeDatabaseSources();
    const baseline = await readRootBaseline();
    const unqualifiedFunctionCall =
      /(?<![\w.])(?:strict_word_similarity|word_similarity|similarity)\s*\(/;
    const unqualifiedWordSimilarityOperator = /\s%>\s/;

    expect(runtimeSources).not.toMatch(unqualifiedFunctionCall);
    expect(runtimeSources).not.toMatch(unqualifiedWordSimilarityOperator);
    expect(runtimeSources).toContain("extensions.word_similarity(");
    expect(runtimeSources).toContain("extensions.similarity(");
    expect(runtimeSources).toContain("OPERATOR(extensions.%>)");

    expect(baseline).not.toMatch(unqualifiedFunctionCall);
    expect(baseline).toContain("extensions.similarity(");
  });
});
