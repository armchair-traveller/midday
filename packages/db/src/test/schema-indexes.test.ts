import { describe, expect, test } from "bun:test";
import { is } from "drizzle-orm";
import { getTableConfig, IndexedColumn, PgTable } from "drizzle-orm/pg-core";
import * as schema from "../schema";

const operatorClassesByColumnType: Record<string, readonly string[]> = {
  PgBoolean: ["bool_ops"],
  PgCustomColumn: ["tsvector_ops"],
  PgDateString: ["date_ops"],
  PgText: ["gin_trgm_ops", "gist_trgm_ops", "text_ops"],
  PgTimestampString: ["timestamptz_ops"],
  PgUUID: ["uuid_ops"],
};

describe("schema indexes", () => {
  test("use operator classes compatible with their column types", () => {
    const mismatches: string[] = [];

    for (const value of Object.values(schema)) {
      if (!is(value, PgTable)) {
        continue;
      }

      const table = getTableConfig(value);

      for (const index of table.indexes) {
        for (const column of index.config.columns) {
          if (!is(column, IndexedColumn) || !column.indexConfig.opClass) {
            continue;
          }

          const allowedOperatorClasses =
            operatorClassesByColumnType[column.type] ?? [];

          if (!allowedOperatorClasses.includes(column.indexConfig.opClass)) {
            mismatches.push(
              `${table.name}.${index.config.name}.${column.name}: ${column.type} cannot use ${column.indexConfig.opClass}`,
            );
          }
        }
      }
    }

    expect(mismatches).toEqual([]);
  });
});
