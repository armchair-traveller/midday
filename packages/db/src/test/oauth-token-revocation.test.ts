import { describe, expect, test } from "bun:test";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { Database } from "../client";
import { revokeAccessToken } from "../queries/oauth-flow";

describe("OAuth token revocation query", () => {
  test("matches access or refresh token hashes within the authenticated application", async () => {
    const token = "mid_refresh_token_test";
    const applicationId = "123e4567-e89b-12d3-a456-426614174000";
    const returningRow = { id: applicationId, token: "hashed-access-token" };
    let condition: SQL | undefined;
    const db = {
      update: () => ({
        set: () => ({
          where: (whereCondition: SQL | undefined) => {
            condition = whereCondition;
            return {
              returning: () => Promise.resolve([returningRow]),
            };
          },
        }),
      }),
    } as unknown as Database;

    const result = await revokeAccessToken(db, { token, applicationId });
    const query = new PgDialect().sqlToQuery(condition!);

    expect(result).toEqual(returningRow);
    expect(query.sql).toContain('"oauth_access_tokens"."token" = $1');
    expect(query.sql).toContain(
      'or "oauth_access_tokens"."refresh_token" = $2',
    );
    expect(query.sql).toContain('"oauth_access_tokens"."revoked" = $3');
    expect(query.sql).toContain('"oauth_access_tokens"."application_id" = $4');
    expect(query.params[0]).toBe(query.params[1]);
    expect(query.params[0]).not.toBe(token);
    expect(query.params.slice(2)).toEqual([false, applicationId]);
  });
});
