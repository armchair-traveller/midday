import { describe, expect, it, mock } from "bun:test";
import type { Database } from "../client";
import { createTransactionCategory } from "../queries/transaction-categories";

function createMockInsertDb() {
  const insertedValues: Record<string, unknown>[] = [];
  const db = {
    insert: mock(() => ({
      values: mock((value: Record<string, unknown>) => {
        insertedValues.push(value);
        return {
          returning: mock(async () => [
            {
              id: "cat-1",
              ...value,
            },
          ]),
        };
      }),
    })),
  };

  return {
    db: db as unknown as Database,
    insertedValues,
  };
}

describe("createTransactionCategory", () => {
  it("persists excluded=true when creating an excluded custom category", async () => {
    const { db, insertedValues } = createMockInsertDb();

    const result = await createTransactionCategory(db, {
      teamId: "team-1",
      name: "Owner Draw",
      excluded: true,
    });

    expect(result?.excluded).toBe(true);
    expect(insertedValues[0]).toMatchObject({
      teamId: "team-1",
      name: "Owner Draw",
      excluded: true,
    });
  });

  it("defaults excluded=false when omitted", async () => {
    const { db, insertedValues } = createMockInsertDb();

    const result = await createTransactionCategory(db, {
      teamId: "team-1",
      name: "Software",
    });

    expect(result?.excluded).toBe(false);
    expect(insertedValues[0]).toMatchObject({
      teamId: "team-1",
      name: "Software",
      excluded: false,
    });
  });
});
