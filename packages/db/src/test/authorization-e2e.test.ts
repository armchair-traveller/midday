import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Client, type QueryResult } from "pg";
import { isTestDatabaseAvailable } from "./helpers/test-database";

const SKIP = !isTestDatabaseAvailable();
const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ??
  "postgres://postgres:postgres@localhost:5433/midday_test";

const TEAM_ID = "81000000-0000-4000-8000-000000000001";
const OWNER_ID = "81000000-0000-4000-8000-000000000002";
const MEMBER_ID = "81000000-0000-4000-8000-000000000003";
const OUTSIDER_ID = "81000000-0000-4000-8000-000000000004";
const SECOND_OWNER_ID = "81000000-0000-4000-8000-000000000005";
const INVITE_ID = "81000000-0000-4000-8000-000000000006";
const CUSTOMER_ID = "81000000-0000-4000-8000-000000000007";
const DOCUMENT_ID = "81000000-0000-4000-8000-000000000008";
const INBOX_ID = "81000000-0000-4000-8000-000000000009";
const TRANSACTION_ID = "81000000-0000-4000-8000-000000000010";
const MEMBER_ACTIVITY_ID = "81000000-0000-4000-8000-000000000011";
const OWNER_ACTIVITY_ID = "81000000-0000-4000-8000-000000000012";
const CASCADE_TEAM_ID = "81000000-0000-4000-8000-000000000013";
const CASCADE_OWNER_ID = "81000000-0000-4000-8000-000000000014";
const DEFAULT_PRIVILEGE_RPC = "authorization_e2e_default_privilege_probe";

const BROWSER_READ_TABLES = [
  "activities",
  "customers",
  "documents",
  "inbox",
  "transactions",
] as const;

const BROWSER_ROWS = [
  ["activities", MEMBER_ACTIVITY_ID],
  ["customers", CUSTOMER_ID],
  ["documents", DOCUMENT_ID],
  ["inbox", INBOX_ID],
  ["transactions", TRANSACTION_ID],
] as const;

const TABLE_PRIVILEGES = [
  "SELECT",
  "INSERT",
  "UPDATE",
  "DELETE",
  "TRUNCATE",
  "REFERENCES",
  "TRIGGER",
] as const;

const COLUMN_WRITE_PRIVILEGES = ["INSERT", "UPDATE", "REFERENCES"] as const;

async function runAsRole<T extends Record<string, unknown>>(
  role: "authenticated" | "anon",
  userId: string | null,
  statement: string,
  values: unknown[] = [],
): Promise<QueryResult<T>> {
  const client = new Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();

  try {
    await client.query("BEGIN");
    await client.query(`SET LOCAL ROLE ${role}`);
    if (userId) {
      await client.query(
        "SELECT set_config('request.jwt.claim.sub', $1, true)",
        [userId],
      );
    }
    const result = await client.query<T>(statement, values);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

function runAsUser<T extends Record<string, unknown>>(
  userId: string,
  statement: string,
  values: unknown[] = [],
): Promise<QueryResult<T>> {
  return runAsRole("authenticated", userId, statement, values);
}

function runAsAnon<T extends Record<string, unknown>>(
  statement: string,
  values: unknown[] = [],
): Promise<QueryResult<T>> {
  return runAsRole("anon", null, statement, values);
}

async function runAsServer<T extends Record<string, unknown>>(
  statement: string,
  values: unknown[] = [],
): Promise<QueryResult<T>> {
  const client = new Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();

  try {
    await client.query("BEGIN");
    const result = await client.query<T>(statement, values);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    await client.end();
  }
}

async function restoreOwnerFixture(admin: Client): Promise<void> {
  await admin.query("BEGIN");
  try {
    await admin.query(
      `INSERT INTO public.users_on_team (user_id, team_id, role)
       VALUES ($1, $2, 'owner')
       ON CONFLICT (user_id, team_id)
       DO UPDATE SET role = 'owner'`,
      [OWNER_ID, TEAM_ID],
    );
    await admin.query(
      "DELETE FROM public.users_on_team WHERE user_id = $1 AND team_id = $2",
      [SECOND_OWNER_ID, TEAM_ID],
    );
    await admin.query("COMMIT");
  } catch (error) {
    await admin.query("ROLLBACK");
    throw error;
  }

  await admin.query("DELETE FROM public.users WHERE id = $1", [
    SECOND_OWNER_ID,
  ]);
}

describe.skipIf(SKIP)("PostgREST authorization database boundary", () => {
  let admin: Client;

  beforeAll(async () => {
    admin = new Client({ connectionString: TEST_DATABASE_URL });
    await admin.connect();
    await admin.query("BEGIN");
    await admin.query(
      `DROP FUNCTION IF EXISTS public.${DEFAULT_PRIVILEGE_RPC}()`,
    );
    await admin.query(
      `CREATE FUNCTION public.${DEFAULT_PRIVILEGE_RPC}()
       RETURNS text
       LANGUAGE sql
       AS $function$ SELECT 'default privileges are fail-closed'::text $function$`,
    );
    await admin.query("DELETE FROM public.teams WHERE id = ANY($1::uuid[])", [
      [TEAM_ID, CASCADE_TEAM_ID],
    ]);
    await admin.query("DELETE FROM public.users WHERE id = ANY($1::uuid[])", [
      [OWNER_ID, MEMBER_ID, OUTSIDER_ID, SECOND_OWNER_ID, CASCADE_OWNER_ID],
    ]);
    await admin.query("DELETE FROM auth.users WHERE id = ANY($1::uuid[])", [
      [OWNER_ID, MEMBER_ID, OUTSIDER_ID, SECOND_OWNER_ID, CASCADE_OWNER_ID],
    ]);
    await admin.query(
      `INSERT INTO auth.users (id)
       SELECT unnest($1::uuid[])`,
      [[OWNER_ID, MEMBER_ID, OUTSIDER_ID, SECOND_OWNER_ID, CASCADE_OWNER_ID]],
    );
    await admin.query(
      `INSERT INTO public.users (id, email)
       VALUES ($1, 'owner@example.com'), ($2, 'member@example.com'), ($3, 'outsider@example.com')
       ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email`,
      [OWNER_ID, MEMBER_ID, OUTSIDER_ID],
    );
    await admin.query(
      "INSERT INTO public.teams (id, name, inbox_id) VALUES ($1, 'Boundary Team', 'boundary-team-inbox')",
      [TEAM_ID],
    );
    await admin.query(
      `INSERT INTO public.users_on_team (user_id, team_id, role)
       VALUES ($1, $3, 'owner'), ($2, $3, 'member')`,
      [OWNER_ID, MEMBER_ID, TEAM_ID],
    );
    await admin.query(
      `INSERT INTO public.customers (id, team_id, name, email)
       VALUES ($1, $2, 'Boundary Customer', 'customer@example.com')`,
      [CUSTOMER_ID, TEAM_ID],
    );
    await admin.query(
      `INSERT INTO public.documents (id, team_id, name, title, body, owner_id)
       VALUES ($1, $2, 'boundary.pdf', 'Boundary document', 'Test body', $3)`,
      [DOCUMENT_ID, TEAM_ID, MEMBER_ID],
    );
    await admin.query(
      `INSERT INTO public.inbox
         (id, team_id, display_name, meta, reference_id)
       VALUES ($1, $2, 'Boundary inbox item', '{"products": []}'::json, $3)`,
      [INBOX_ID, TEAM_ID, `authorization-e2e-${INBOX_ID}`],
    );
    await admin.query(
      `INSERT INTO public.transactions
         (id, date, name, method, amount, currency, team_id, internal_id)
       VALUES ($1, '2026-01-01', 'Boundary transaction', 'other', 12.34, 'USD', $2, $3)`,
      [TRANSACTION_ID, TEAM_ID, `authorization-e2e-${TRANSACTION_ID}`],
    );
    await admin.query(
      `INSERT INTO public.activities
         (id, team_id, user_id, type, source, metadata)
       VALUES
         ($1, $3, $4, 'inbox_new', 'system', '{}'::jsonb),
         ($2, $3, $5, 'inbox_new', 'system', '{}'::jsonb)`,
      [MEMBER_ACTIVITY_ID, OWNER_ACTIVITY_ID, TEAM_ID, MEMBER_ID, OWNER_ID],
    );
    await admin.query("COMMIT");
  });

  afterAll(async () => {
    if (!admin) return;
    await admin.query(
      `DROP FUNCTION IF EXISTS public.${DEFAULT_PRIVILEGE_RPC}()`,
    );
    await admin.query("DELETE FROM public.teams WHERE id = ANY($1::uuid[])", [
      [TEAM_ID, CASCADE_TEAM_ID],
    ]);
    await admin.query("DELETE FROM public.users WHERE id = ANY($1::uuid[])", [
      [OWNER_ID, MEMBER_ID, OUTSIDER_ID, SECOND_OWNER_ID, CASCADE_OWNER_ID],
    ]);
    await admin.query("DELETE FROM auth.users WHERE id = ANY($1::uuid[])", [
      [OWNER_ID, MEMBER_ID, OUTSIDER_ID, SECOND_OWNER_ID, CASCADE_OWNER_ID],
    ]);
    await admin.end();
  });

  test("browser roles have only the explicit authenticated read allowlist", async () => {
    const tablePrivileges = await admin.query<{
      privilege: string;
      roleName: string;
      tableName: string;
    }>(
      `SELECT
         boundary_role.role_name AS "roleName",
         relation.relname AS "tableName",
         boundary_privilege.privilege
       FROM unnest($1::text[]) AS boundary_role(role_name)
       CROSS JOIN pg_catalog.pg_class AS relation
       JOIN pg_catalog.pg_namespace AS namespace
         ON namespace.oid = relation.relnamespace
       CROSS JOIN unnest($2::text[]) AS boundary_privilege(privilege)
       WHERE namespace.nspname = 'public'
         AND relation.relkind IN ('r', 'p', 'v', 'm', 'f')
         AND has_table_privilege(
           boundary_role.role_name,
           relation.oid,
           boundary_privilege.privilege
         )
       ORDER BY boundary_role.role_name, relation.relname, boundary_privilege.privilege`,
      [["authenticated", "anon"], [...TABLE_PRIVILEGES]],
    );

    expect(tablePrivileges.rows).toEqual(
      BROWSER_READ_TABLES.map((tableName) => ({
        roleName: "authenticated",
        tableName,
        privilege: "SELECT",
      })),
    );

    const unexpectedColumnReads = await admin.query<{
      roleName: string;
      tableName: string;
    }>(
      `SELECT
         boundary_role.role_name AS "roleName",
         relation.relname AS "tableName"
       FROM unnest($1::text[]) AS boundary_role(role_name)
       CROSS JOIN pg_catalog.pg_class AS relation
       JOIN pg_catalog.pg_namespace AS namespace
         ON namespace.oid = relation.relnamespace
       WHERE namespace.nspname = 'public'
         AND relation.relkind IN ('r', 'p', 'v', 'm', 'f')
         AND NOT (
           boundary_role.role_name = 'authenticated'
           AND relation.relname = ANY($2::text[])
         )
         AND has_any_column_privilege(
           boundary_role.role_name,
           relation.oid,
           'SELECT'
         )
       ORDER BY boundary_role.role_name, relation.relname`,
      [["authenticated", "anon"], [...BROWSER_READ_TABLES]],
    );
    expect(unexpectedColumnReads.rows).toEqual([]);

    const exposedColumnWrites = await admin.query<{
      columnName: string;
      privilege: string;
      roleName: string;
      tableName: string;
    }>(
      `SELECT
         boundary_role.role_name AS "roleName",
         relation.relname AS "tableName",
         attribute.attname AS "columnName",
         boundary_privilege.privilege
       FROM unnest($1::text[]) AS boundary_role(role_name)
       CROSS JOIN pg_catalog.pg_class AS relation
       JOIN pg_catalog.pg_namespace AS namespace
         ON namespace.oid = relation.relnamespace
       JOIN pg_catalog.pg_attribute AS attribute
         ON attribute.attrelid = relation.oid
       CROSS JOIN unnest($2::text[]) AS boundary_privilege(privilege)
       WHERE namespace.nspname = 'public'
         AND relation.relkind IN ('r', 'p', 'v', 'm', 'f')
         AND attribute.attnum > 0
         AND NOT attribute.attisdropped
         AND has_column_privilege(
           boundary_role.role_name,
           relation.oid,
           attribute.attnum,
           boundary_privilege.privilege
         )`,
      [["authenticated", "anon"], [...COLUMN_WRITE_PRIVILEGES]],
    );
    expect(exposedColumnWrites.rows).toEqual([]);

    const exposedSequences = await admin.query<{
      privilege: string;
      roleName: string;
      sequenceName: string;
    }>(
      `SELECT
         boundary_role.role_name AS "roleName",
         relation.relname AS "sequenceName",
         boundary_privilege.privilege
       FROM unnest($1::text[]) AS boundary_role(role_name)
       CROSS JOIN pg_catalog.pg_class AS relation
       JOIN pg_catalog.pg_namespace AS namespace
         ON namespace.oid = relation.relnamespace
       CROSS JOIN unnest($2::text[]) AS boundary_privilege(privilege)
       WHERE namespace.nspname = 'public'
         AND relation.relkind = 'S'
         AND has_sequence_privilege(
           boundary_role.role_name,
           relation.oid,
           boundary_privilege.privilege
         )`,
      [
        ["authenticated", "anon"],
        ["USAGE", "SELECT", "UPDATE"],
      ],
    );
    expect(exposedSequences.rows).toEqual([]);

    const exposedSchemaCreation = await admin.query<{
      roleName: string;
      schemaName: string;
    }>(
      `SELECT
         boundary_role.role_name AS "roleName",
         boundary_schema.schema_name AS "schemaName"
       FROM unnest($1::text[]) AS boundary_role(role_name)
       CROSS JOIN unnest($2::text[]) AS boundary_schema(schema_name)
       WHERE has_schema_privilege(
         boundary_role.role_name,
         boundary_schema.schema_name,
         'CREATE'
       )
       ORDER BY boundary_role.role_name, boundary_schema.schema_name`,
      [
        ["authenticated", "anon"],
        ["public", "private"],
      ],
    );
    expect(exposedSchemaCreation.rows).toEqual([]);

    const exposedPrivateFunctions = await admin.query<{
      functionName: string;
      roleName: string;
    }>(
      `SELECT
         boundary_role.role_name AS "roleName",
         boundary_function.function_name AS "functionName"
       FROM unnest($1::text[]) AS boundary_role(role_name)
       CROSS JOIN unnest($2::text[])
         AS boundary_function(function_name)
       WHERE has_function_privilege(
         boundary_role.role_name,
         boundary_function.function_name,
         'EXECUTE'
       )
       ORDER BY boundary_role.role_name, boundary_function.function_name`,
      [
        ["authenticated", "anon"],
        [
          "private.assert_team_has_owner()",
          "private.get_teams_for_authenticated_user()",
          "private.is_team_member(uuid)",
          "private.is_team_owner(uuid)",
          "private.serialize_team_membership_change()",
        ],
      ],
    );
    const storageAuthorization = await admin.query<{ installed: boolean }>(
      `SELECT EXISTS (
         SELECT 1
         FROM pg_catalog.pg_policies
         WHERE schemaname = 'storage'
           AND tablename = 'objects'
           AND policyname LIKE 'midday app owners %'
       ) AS installed`,
    );
    const expectedPrivateFunctions = [
      {
        roleName: "authenticated",
        functionName: "private.is_team_member(uuid)",
      },
    ];

    if (storageAuthorization.rows[0]?.installed) {
      expectedPrivateFunctions.push({
        roleName: "authenticated",
        functionName: "private.is_team_owner(uuid)",
      });
    }

    expect(exposedPrivateFunctions.rows).toEqual(expectedPrivateFunctions);

    const exposedPublicFunctions = await admin.query<{
      functionName: string;
      roleName: string;
    }>(
      `SELECT
         boundary_role.role_name AS "roleName",
         boundary_function.oid::regprocedure::text AS "functionName"
       FROM unnest($1::text[]) AS boundary_role(role_name)
       CROSS JOIN pg_catalog.pg_proc AS boundary_function
       JOIN pg_catalog.pg_namespace AS namespace
         ON namespace.oid = boundary_function.pronamespace
       WHERE namespace.nspname = 'public'
         AND has_function_privilege(
           boundary_role.role_name,
           boundary_function.oid,
           'EXECUTE'
         )
       ORDER BY
         boundary_role.role_name,
         boundary_function.oid::regprocedure::text`,
      [["authenticated", "anon"]],
    );
    expect(exposedPublicFunctions.rows).toEqual([]);

    const exposedDefaultPrivileges = await admin.query<{
      objectType: string;
      privilege: string;
      roleName: string;
      schemaName: string;
    }>(
      `SELECT
         COALESCE(namespace.nspname, '*') AS "schemaName",
         default_acl.defaclobjtype AS "objectType",
         CASE
           WHEN privilege.grantee = 0 THEN 'PUBLIC'
           ELSE granted_role.rolname
         END AS "roleName",
         privilege.privilege_type AS privilege
       FROM pg_catalog.pg_default_acl AS default_acl
       LEFT JOIN pg_catalog.pg_namespace AS namespace
         ON namespace.oid = default_acl.defaclnamespace
       CROSS JOIN LATERAL pg_catalog.aclexplode(default_acl.defaclacl)
         AS privilege
       LEFT JOIN pg_catalog.pg_roles AS granted_role
         ON granted_role.oid = privilege.grantee
       WHERE (
           (
             namespace.nspname = 'public'
             AND default_acl.defaclobjtype IN ('r', 'S', 'f')
           )
           OR (
             namespace.nspname = 'private'
             AND default_acl.defaclobjtype = 'f'
           )
           OR (
             default_acl.defaclnamespace = 0
             AND default_acl.defaclobjtype = 'f'
           )
         )
         AND (
           privilege.grantee = 0
           OR granted_role.rolname = ANY($1::text[])
         )`,
      [["authenticated", "anon"]],
    );
    expect(exposedDefaultPrivileges.rows).toEqual([]);
  });

  test("existing and default-privilege public RPCs reject browser execution", async () => {
    const rpcCalls = [
      "SELECT public.extract_product_names('{}'::json)",
      `SELECT public.${DEFAULT_PRIVILEGE_RPC}()`,
    ];

    for (const statement of rpcCalls) {
      await expect(runAsUser(MEMBER_ID, statement)).rejects.toMatchObject({
        code: "42501",
      });
      await expect(runAsAnon(statement)).rejects.toMatchObject({
        code: "42501",
      });
    }
  });

  test("all application tables use RLS and only the read allowlist has policies", async () => {
    const rowSecurity = await admin.query<{
      policyCount: number;
      rowSecurityEnabled: boolean;
      tableName: string;
    }>(
      `SELECT
         relation.relname AS "tableName",
         relation.relrowsecurity AS "rowSecurityEnabled",
         count(policy.oid)::int AS "policyCount"
       FROM pg_catalog.pg_class AS relation
       JOIN pg_catalog.pg_namespace AS namespace
         ON namespace.oid = relation.relnamespace
       LEFT JOIN pg_catalog.pg_policy AS policy
         ON policy.polrelid = relation.oid
       WHERE namespace.nspname = 'public'
         AND relation.relkind IN ('r', 'p')
       GROUP BY relation.relname, relation.relrowsecurity
       ORDER BY relation.relname`,
    );

    expect(rowSecurity.rows.length).toBeGreaterThan(0);
    expect(rowSecurity.rows.every((row) => row.rowSecurityEnabled)).toBe(true);
    expect(
      rowSecurity.rows
        .filter((row) => row.policyCount > 0)
        .map(({ policyCount, tableName }) => ({ policyCount, tableName })),
    ).toEqual(
      BROWSER_READ_TABLES.map((tableName) => ({
        policyCount: 1,
        tableName,
      })),
    );

    const policies = await admin.query<{
      command: string;
      policyName: string;
      roles: string;
      tableName: string;
    }>(
      `SELECT
         tablename AS "tableName",
         policyname AS "policyName",
         cmd AS command,
         array_to_string(roles, ',') AS roles
       FROM pg_catalog.pg_policies
       WHERE schemaname = 'public'
       ORDER BY tablename`,
    );

    expect(policies.rows).toEqual([
      {
        tableName: "activities",
        policyName: "Authenticated users can read their activities",
        command: "SELECT",
        roles: "authenticated",
      },
      {
        tableName: "customers",
        policyName: "Authenticated team members can read customers",
        command: "SELECT",
        roles: "authenticated",
      },
      {
        tableName: "documents",
        policyName: "Authenticated team members can read documents",
        command: "SELECT",
        roles: "authenticated",
      },
      {
        tableName: "inbox",
        policyName: "Authenticated team members can read inbox",
        command: "SELECT",
        roles: "authenticated",
      },
      {
        tableName: "transactions",
        policyName: "Authenticated team members can read transactions",
        command: "SELECT",
        roles: "authenticated",
      },
    ]);
  });

  test("team members can read allowlisted rows while outsiders cannot", async () => {
    for (const [tableName, rowId] of BROWSER_ROWS) {
      const member = await runAsUser<{ id: string }>(
        MEMBER_ID,
        `SELECT id FROM public.${tableName} WHERE id = $1`,
        [rowId],
      );
      const outsider = await runAsUser<{ id: string }>(
        OUTSIDER_ID,
        `SELECT id FROM public.${tableName} WHERE id = $1`,
        [rowId],
      );

      expect(member.rows).toEqual([{ id: rowId }]);
      expect(outsider.rows).toEqual([]);
    }
  });

  test("activity reads are user-scoped inside the team", async () => {
    const member = await runAsUser<{ id: string }>(
      MEMBER_ID,
      "SELECT id FROM public.activities WHERE team_id = $1 ORDER BY id",
      [TEAM_ID],
    );
    const owner = await runAsUser<{ id: string }>(
      OWNER_ID,
      "SELECT id FROM public.activities WHERE team_id = $1 ORDER BY id",
      [TEAM_ID],
    );

    expect(member.rows).toEqual([{ id: MEMBER_ACTIVITY_ID }]);
    expect(owner.rows).toEqual([{ id: OWNER_ACTIVITY_ID }]);
  });

  test("anonymous reads and every browser table write are denied", async () => {
    await expect(
      runAsAnon("SELECT id FROM public.transactions WHERE id = $1", [
        TRANSACTION_ID,
      ]),
    ).rejects.toMatchObject({ code: "42501" });

    for (const [tableName, rowId] of BROWSER_ROWS) {
      await expect(
        runAsUser(
          MEMBER_ID,
          `UPDATE public.${tableName} SET id = id WHERE id = $1`,
          [rowId],
        ),
      ).rejects.toMatchObject({ code: "42501" });
    }
  });

  test("governance and credentials are server-role-only", async () => {
    for (const tableName of ["teams", "users_on_team", "api_keys"] as const) {
      await expect(
        runAsUser(MEMBER_ID, `SELECT * FROM public.${tableName} LIMIT 1`),
      ).rejects.toMatchObject({ code: "42501" });
    }

    await expect(
      runAsUser(
        OWNER_ID,
        `UPDATE public.teams
         SET plan = 'pro', stripe_account_id = 'acct_attacker'
         WHERE id = $1`,
        [TEAM_ID],
      ),
    ).rejects.toMatchObject({ code: "42501" });

    const team = await admin.query(
      `SELECT plan, stripe_account_id
       FROM public.teams
       WHERE id = $1`,
      [TEAM_ID],
    );
    expect(team.rows).toEqual([{ plan: "trial", stripe_account_id: null }]);
  });

  test("invite acceptance stays available through the server role", async () => {
    await admin.query(
      `INSERT INTO public.user_invites
         (id, team_id, email, role, code, invited_by)
       VALUES ($1, $2, 'outsider@example.com', 'member', $3, $4)`,
      [INVITE_ID, TEAM_ID, `authorization-e2e-${INVITE_ID}`, OWNER_ID],
    );

    try {
      await expect(
        runAsUser(
          OUTSIDER_ID,
          "SELECT id FROM public.user_invites WHERE id = $1",
          [INVITE_ID],
        ),
      ).rejects.toMatchObject({ code: "42501" });

      let inTransaction = false;
      try {
        await admin.query("BEGIN");
        inTransaction = true;

        const invite = await admin.query<{
          id: string;
          role: "owner" | "member";
          teamId: string;
        }>(
          `SELECT id, role, team_id AS "teamId"
           FROM public.user_invites
           WHERE id = $1 AND lower(email) = lower($2)
           FOR UPDATE`,
          [INVITE_ID, "outsider@example.com"],
        );
        expect(invite.rows).toEqual([
          { id: INVITE_ID, role: "member", teamId: TEAM_ID },
        ]);

        await admin.query(
          `INSERT INTO public.users_on_team (user_id, team_id, role)
           VALUES ($1, $2, $3)`,
          [OUTSIDER_ID, TEAM_ID, invite.rows[0]!.role],
        );
        await admin.query("DELETE FROM public.user_invites WHERE id = $1", [
          INVITE_ID,
        ]);
        await admin.query("COMMIT");
        inTransaction = false;
      } catch (error) {
        if (inTransaction) await admin.query("ROLLBACK");
        throw error;
      }

      const acceptedMembership = await admin.query(
        `SELECT role
         FROM public.users_on_team
         WHERE user_id = $1 AND team_id = $2`,
        [OUTSIDER_ID, TEAM_ID],
      );
      expect(acceptedMembership.rows).toEqual([{ role: "member" }]);
    } finally {
      await admin.query(
        "DELETE FROM public.users_on_team WHERE user_id = $1 AND team_id = $2",
        [OUTSIDER_ID, TEAM_ID],
      );
      await admin.query("DELETE FROM public.user_invites WHERE id = $1", [
        INVITE_ID,
      ]);
    }
  });

  test("the server-side invariant rejects deletion of the last owner", async () => {
    await expect(
      runAsServer(
        "DELETE FROM public.users_on_team WHERE user_id = $1 AND team_id = $2",
        [OWNER_ID, TEAM_ID],
      ),
    ).rejects.toThrow("Team must retain at least one owner");

    const ownerMembership = await admin.query(
      "SELECT role FROM public.users_on_team WHERE user_id = $1 AND team_id = $2",
      [OWNER_ID, TEAM_ID],
    );
    expect(ownerMembership.rows).toEqual([{ role: "owner" }]);
  });

  test("explicit team deletion still cascades its owner membership", async () => {
    await admin.query("BEGIN");
    try {
      await admin.query(
        `INSERT INTO public.users (id, email)
         VALUES ($1, 'cascade-owner@example.com')
         ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email`,
        [CASCADE_OWNER_ID],
      );
      await admin.query(
        "INSERT INTO public.teams (id, name, inbox_id) VALUES ($1, 'Cascade Team', 'cascade-team-inbox')",
        [CASCADE_TEAM_ID],
      );
      await admin.query(
        `INSERT INTO public.users_on_team (user_id, team_id, role)
         VALUES ($1, $2, 'owner')`,
        [CASCADE_OWNER_ID, CASCADE_TEAM_ID],
      );
      await admin.query("COMMIT");
    } catch (error) {
      await admin.query("ROLLBACK");
      throw error;
    }

    try {
      const deleted = await runAsServer<{ id: string }>(
        "DELETE FROM public.teams WHERE id = $1 RETURNING id",
        [CASCADE_TEAM_ID],
      );
      expect(deleted.rows).toEqual([{ id: CASCADE_TEAM_ID }]);

      const survivors = await admin.query<{
        memberships: number;
        teams: number;
      }>(
        `SELECT
           (SELECT count(*)::int FROM public.teams WHERE id = $1) AS teams,
           (
             SELECT count(*)::int
             FROM public.users_on_team
             WHERE team_id = $1
           ) AS memberships`,
        [CASCADE_TEAM_ID],
      );
      expect(survivors.rows).toEqual([{ teams: 0, memberships: 0 }]);
    } finally {
      await admin.query("DELETE FROM public.teams WHERE id = $1", [
        CASCADE_TEAM_ID,
      ]);
      await admin.query("DELETE FROM public.users WHERE id = $1", [
        CASCADE_OWNER_ID,
      ]);
    }
  });

  test("repeatable-read owner deletions cannot commit from stale snapshots", async () => {
    await admin.query(
      `INSERT INTO public.users (id, email)
       VALUES ($1, 'second-owner@example.com')
       ON CONFLICT (id) DO UPDATE SET email = EXCLUDED.email`,
      [SECOND_OWNER_ID],
    );
    await admin.query(
      `INSERT INTO public.users_on_team (user_id, team_id, role)
       VALUES ($1, $2, 'owner')`,
      [SECOND_OWNER_ID, TEAM_ID],
    );

    const secondOwner = new Client({ connectionString: TEST_DATABASE_URL });
    await secondOwner.connect();

    try {
      await secondOwner.query("BEGIN ISOLATION LEVEL REPEATABLE READ");

      // Establish a repeatable-read snapshot while both owners exist.
      await secondOwner.query(
        "SELECT id FROM public.users_on_team WHERE team_id = $1",
        [TEAM_ID],
      );

      await runAsServer(
        "DELETE FROM public.users_on_team WHERE user_id = $1 AND team_id = $2",
        [OWNER_ID, TEAM_ID],
      );

      await expect(
        secondOwner.query(
          "DELETE FROM public.users_on_team WHERE user_id = $1 AND team_id = $2",
          [SECOND_OWNER_ID, TEAM_ID],
        ),
      ).rejects.toMatchObject({ code: "40001" });
      await secondOwner.query("ROLLBACK");

      const owners = await admin.query(
        `SELECT user_id
         FROM public.users_on_team
         WHERE team_id = $1 AND role = 'owner'`,
        [TEAM_ID],
      );
      expect(owners.rows).toEqual([{ user_id: SECOND_OWNER_ID }]);
    } finally {
      await secondOwner.query("ROLLBACK").catch(() => undefined);
      await secondOwner.end();
      await restoreOwnerFixture(admin);
    }
  });
});
