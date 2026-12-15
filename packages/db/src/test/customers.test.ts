import { describe, expect, test } from "bun:test";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Database } from "../client";
import {
  buildGetCustomerByIdQuery,
  buildGetCustomersQuery,
} from "../queries/customers";
import * as schema from "../schema";

// Create a Drizzle query-builder instance backed by a dummy client so `.toSQL()`
// generates real PostgreSQL SQL without opening any network connection.
const queryBuilderDb = drizzle.mock({ schema }) as unknown as Database;

const TEAM_ID = "b2c3d4e5-f6a7-4890-b123-456789012345";
const CUSTOMER_ID = "a1b2c3d4-e5f6-4789-a012-345678901234";

describe("customers aggregation queries (Cartesian join prevention)", () => {
  test("buildGetCustomersQuery aggregates invoices, projects, and tags in independent subqueries", () => {
    const { query } = buildGetCustomersQuery(queryBuilderDb, {
      teamId: TEAM_ID,
      pageSize: 25,
    });
    const { sql } = query.toSQL();

    // Must join three independent pre-aggregated subqueries
    expect(sql).toContain('"invoice_stats"');
    expect(sql).toContain('"project_stats"');
    expect(sql).toContain('"tag_stats"');

    // Each subquery groups independently by customer_id
    expect(sql).toContain('group by "invoices"."customer_id"');
    expect(sql).toContain('group by "tracker_projects"."customer_id"');
    expect(sql).toContain('group by "customer_tags"."customer_id"');

    // Outer query must NOT group by customers.id or left-join raw invoices/projects/tags directly
    expect(sql).not.toContain('group by "customers"."id"');
    expect(sql).not.toContain('left join "invoices"');
    expect(sql).not.toContain('left join "tracker_projects"');
    expect(sql).not.toContain('left join "customer_tags"');

    // Outer query coalesces nullable subquery columns cleanly
    expect(sql).toContain('coalesce("total_revenue", 0)');
    expect(sql).toContain('coalesce("outstanding_amount", 0)');
    expect(sql).toContain('coalesce("invoice_count", 0)');
    expect(sql).toContain('coalesce("project_count", 0)');
    expect(sql).toContain('coalesce("tags_json", \'[]\'::json) as "tags"');
  });

  test("buildGetCustomerByIdQuery aggregates invoices, projects, and tags in independent subqueries", () => {
    const query = buildGetCustomerByIdQuery(queryBuilderDb, {
      id: CUSTOMER_ID,
      teamId: TEAM_ID,
    });
    const { sql } = query.toSQL();

    expect(sql).toContain('"invoice_stats"');
    expect(sql).toContain('"project_stats"');
    expect(sql).toContain('"tag_stats"');
    expect(sql).toContain('group by "invoices"."customer_id"');
    expect(sql).toContain('group by "tracker_projects"."customer_id"');
    expect(sql).toContain('group by "customer_tags"."customer_id"');
    expect(sql).not.toContain('group by "customers"."id"');
  });

  test("buildGetCustomersQuery sorts on subquery columns without referencing raw joined tables", () => {
    const sortCases: Array<{ sort: [string, string]; expectedOrder: string }> =
      [
        {
          sort: ["total_revenue", "desc"],
          expectedOrder: 'order by coalesce("total_revenue", 0) desc',
        },
        {
          sort: ["outstanding", "asc"],
          expectedOrder: 'order by coalesce("outstanding_amount", 0) asc',
        },
        {
          sort: ["invoices", "desc"],
          expectedOrder: 'order by coalesce("invoice_count", 0) desc',
        },
        {
          sort: ["projects", "asc"],
          expectedOrder: 'order by coalesce("project_count", 0) asc',
        },
        {
          sort: ["tags", "asc"],
          expectedOrder: 'order by "first_tag_name" asc',
        },
        {
          sort: ["last_invoice", "desc"],
          expectedOrder: 'order by "last_invoice_date" desc',
        },
      ];

    for (const { sort, expectedOrder } of sortCases) {
      const { query } = buildGetCustomersQuery(queryBuilderDb, {
        teamId: TEAM_ID,
        sort,
      });
      const { sql } = query.toSQL();
      expect(sql).toContain(expectedOrder);
    }
  });
});
