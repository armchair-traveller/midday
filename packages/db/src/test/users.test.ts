import { describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Database } from "../client";
import { deleteUser, getSoleMemberTeamIds } from "../queries/users";
import * as schema from "../schema";

type CapturedQuery = {
  sql: string;
  params: unknown[];
};

type MembershipRow = {
  userId: string;
  teamId: string;
};

/**
 * Create a Drizzle instance backed by an in-memory `pg`-compatible client stub
 * that captures all executed SQL + params and evaluates the sole-member
 * `users_on_team` membership query against the given rows.
 */
function createInMemoryMembershipDb(memberships: MembershipRow[]) {
  const queries: CapturedQuery[] = [];

  const handleQuery = (
    queryConfig: string | { text: string; values?: unknown[] },
    paramsArg?: unknown[],
  ) => {
    const text =
      typeof queryConfig === "string" ? queryConfig : queryConfig.text;
    const values =
      paramsArg ??
      (typeof queryConfig === "string" ? [] : (queryConfig.values ?? []));
    const normalizedSql = text.replace(/\s+/g, " ").trim();

    if (
      normalizedSql === "begin" ||
      normalizedSql === "commit" ||
      normalizedSql === "rollback"
    ) {
      queries.push({ sql: normalizedSql, params: values });
      return Promise.resolve({ rows: [], rowCount: 0 });
    }

    queries.push({ sql: normalizedSql, params: values });

    // Simulate the full-membership sole-member subquery against `memberships`
    const lowerSql = normalizedSql.toLowerCase();
    if (
      lowerSql.includes('from "users_on_team"') &&
      lowerSql.includes("group by") &&
      lowerSql.includes("having count(distinct")
    ) {
      const targetUserId = values[0] as string;
      const userTeamIds = new Set(
        memberships
          .filter((row) => row.userId === targetUserId)
          .map((row) => row.teamId),
      );

      const soleTeams: Array<[string]> = [];
      for (const teamId of userTeamIds) {
        const distinctMembers = new Set(
          memberships
            .filter((row) => row.teamId === teamId)
            .map((row) => row.userId),
        );
        if (distinctMembers.size === 1) {
          soleTeams.push([teamId]);
        }
      }

      // Drizzle `rowMode: "array"` expects positional arrays matching selected columns
      return Promise.resolve({
        rows: soleTeams,
        rowCount: soleTeams.length,
      });
    }

    return Promise.resolve({ rows: [], rowCount: 0 });
  };

  const client = {
    query: handleQuery,
    release: () => {},
  };

  const poolStub = {
    query: handleQuery,
    connect: async () => client,
  };

  const db = drizzle(poolStub as never, {
    schema,
    casing: "snake_case",
  }) as unknown as Database;

  return { db, queries };
}

describe("users queries: getSoleMemberTeamIds & deleteUser", () => {
  test("compiles full-membership subquery with integer count(distinct user_id) = 1 and identifies only sole-member teams", async () => {
    const { db, queries } = createInMemoryMembershipDb([
      { userId: "user-1", teamId: "team-sole-a" },
      { userId: "user-1", teamId: "team-sole-b" },
      { userId: "user-1", teamId: "team-shared" },
      { userId: "user-2", teamId: "team-shared" },
      { userId: "user-2", teamId: "team-other-only" },
    ]);

    const soleTeams = await getSoleMemberTeamIds(db, "user-1");

    expect(soleTeams).toEqual(["team-sole-a", "team-sole-b"]);
    expect(queries).toHaveLength(1);
    const sqlText = queries[0]!.sql.toLowerCase();
    // Must query full team membership via subquery rather than filtering outer table by user_id
    expect(sqlText).toContain('where "users_on_team"."team_id" in (select');
    expect(sqlText).toContain('group by "users_on_team"."team_id"');
    expect(sqlText).toContain(
      'having count(distinct "users_on_team"."user_id")::int = 1',
    );
    expect(queries[0]!.params).toEqual(["user-1"]);
  });

  test("deleteUser runs in a transaction and deletes sole-member teams before deleting the user", async () => {
    const { db, queries } = createInMemoryMembershipDb([
      { userId: "user-1", teamId: "team-sole-a" },
      { userId: "user-1", teamId: "team-shared" },
      { userId: "user-2", teamId: "team-shared" },
    ]);

    const result = await deleteUser(db, "user-1");

    expect(result).toEqual({ id: "user-1" });

    const sqlStatements = queries.map((q) => q.sql.toLowerCase());
    expect(sqlStatements[0]).toBe("begin");
    expect(sqlStatements[sqlStatements.length - 1]).toBe("commit");

    const deleteTeamsIndex = sqlStatements.findIndex((s) =>
      s.startsWith('delete from "teams"'),
    );
    const deleteUsersIndex = sqlStatements.findIndex((s) =>
      s.startsWith('delete from "users"'),
    );

    expect(deleteTeamsIndex).toBeGreaterThan(0);
    expect(deleteUsersIndex).toBeGreaterThan(deleteTeamsIndex);
    expect(queries[deleteTeamsIndex]!.params).toEqual(["team-sole-a"]);
    expect(queries[deleteUsersIndex]!.params).toEqual(["user-1"]);
  });

  test("deleteUser skips deleting teams when user only belongs to shared teams", async () => {
    const { db, queries } = createInMemoryMembershipDb([
      { userId: "user-1", teamId: "team-shared" },
      { userId: "user-2", teamId: "team-shared" },
    ]);

    const result = await deleteUser(db, "user-1");

    expect(result).toEqual({ id: "user-1" });
    const sqlStatements = queries.map((q) => q.sql.toLowerCase());
    expect(sqlStatements.some((s) => s.startsWith('delete from "teams"'))).toBe(
      false,
    );
    expect(sqlStatements.some((s) => s.startsWith('delete from "users"'))).toBe(
      true,
    );
  });
});
