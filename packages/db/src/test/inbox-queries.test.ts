import { describe, expect, mock, test } from "bun:test";
import type { Database } from "../client";
import { createDocumentTagEmbedding } from "../queries/document-tag-embedings";
import { deleteInbox, unmatchTransaction } from "../queries/inbox";
import { documentTagEmbeddings, transactions } from "../schema";

type UpdateCall = {
  table: unknown;
  payload: Record<string, unknown>;
};

function createInboxTaxCountMockDb(countReturnValue: number | string) {
  const updateCalls: UpdateCall[] = [];
  let selectCallIndex = 0;

  const selectResults = [
    // 1. Initial inbox select
    [
      {
        id: "inbox-1",
        transactionId: "tx-1",
        attachmentId: "att-1",
        groupedInboxId: null,
        status: "done",
      },
    ],
    // 2. Remaining attachments count query (may come back as pg bigint string or int)
    [{ count: countReturnValue }],
    // 3. Final inbox select
    [
      {
        id: "inbox-1",
        filePath: ["team-1", "inbox", "receipt.pdf"],
      },
    ],
  ];

  const db = {
    select: mock(() => ({
      from: mock(() => ({
        leftJoin: mock(() => ({
          where: mock(() => ({
            limit: mock(() => Promise.resolve(selectResults[2])),
          })),
        })),
        where: mock(() => {
          const idx = selectCallIndex++;
          const rows = selectResults[idx] ?? [];
          const result = Promise.resolve(rows) as Promise<unknown[]> & {
            limit: ReturnType<typeof mock>;
            orderBy: ReturnType<typeof mock>;
          };
          result.limit = mock(() => Promise.resolve(rows));
          result.orderBy = mock(() => ({
            limit: mock(() => Promise.resolve([])),
          }));
          return result;
        }),
      })),
    })),
    delete: mock(() => ({
      where: mock(() => Promise.resolve()),
    })),
    update: mock((table: unknown) => ({
      set: mock((payload: Record<string, unknown>) => {
        updateCalls.push({ table, payload });
        return {
          where: mock(() => {
            const p = Promise.resolve() as Promise<void> & {
              returning: ReturnType<typeof mock>;
            };
            p.returning = mock(() =>
              Promise.resolve([
                {
                  id: "inbox-1",
                  filePath: ["team-1", "inbox", "receipt.pdf"],
                },
              ]),
            );
            return p;
          }),
        };
      }),
    })),
  };

  return { db: db as unknown as Database, updateCalls };
}

describe("inbox bigint count(*)::int tax clearing", () => {
  test("deleteInbox clears transaction taxRate and taxType when remaining count is string '0'", async () => {
    const { db, updateCalls } = createInboxTaxCountMockDb("0");

    await deleteInbox(db, { id: "inbox-1", teamId: "team-1" });

    const txTaxReset = updateCalls.find(
      (call) =>
        call.table === transactions &&
        call.payload.taxRate === null &&
        call.payload.taxType === null,
    );
    expect(txTaxReset).toBeDefined();
  });

  test("deleteInbox clears transaction taxRate and taxType when remaining count is numeric 0", async () => {
    const { db, updateCalls } = createInboxTaxCountMockDb(0);

    await deleteInbox(db, { id: "inbox-1", teamId: "team-1" });

    const txTaxReset = updateCalls.find(
      (call) =>
        call.table === transactions &&
        call.payload.taxRate === null &&
        call.payload.taxType === null,
    );
    expect(txTaxReset).toBeDefined();
  });

  test("deleteInbox keeps transaction taxRate and taxType when another attachment remains", async () => {
    const { db, updateCalls } = createInboxTaxCountMockDb("1");

    await deleteInbox(db, { id: "inbox-1", teamId: "team-1" });

    const txTaxReset = updateCalls.find((call) => call.table === transactions);
    expect(txTaxReset).toBeUndefined();
  });

  test("unmatchTransaction clears transaction taxRate and taxType when remaining count is string '0'", async () => {
    const updateCalls: UpdateCall[] = [];
    let selectIndex = 0;

    const responses = [
      // 1. Primary inbox lookup
      [{ id: "inbox-1", groupedInboxId: null, transactionId: "tx-1" }],
      // 2. Related inbox items
      [
        {
          id: "inbox-1",
          transactionId: "tx-1",
          attachmentId: "att-1",
          status: "done",
        },
      ],
      // 3. Original match suggestion lookup
      [],
      // 4. Remaining attachments count (pg bigint string "0")
      [{ count: "0" }],
      // 5. Final updated inbox return
      [{ id: "inbox-1", status: "pending", transactionId: null }],
    ];

    const db = {
      select: mock(() => ({
        from: mock(() => ({
          leftJoin: mock(() => ({
            where: mock(() => ({
              limit: mock(() => Promise.resolve(responses[4])),
            })),
          })),
          where: mock(() => {
            const rows = responses[selectIndex++] ?? [];
            const p = Promise.resolve(rows) as Promise<unknown[]> & {
              limit: ReturnType<typeof mock>;
              orderBy: ReturnType<typeof mock>;
            };
            p.limit = mock(() => Promise.resolve(rows));
            p.orderBy = mock(() => ({
              limit: mock(() => Promise.resolve(rows)),
            }));
            return p;
          }),
        })),
      })),
      delete: mock(() => ({
        where: mock(() => Promise.resolve()),
      })),
      update: mock((table: unknown) => ({
        set: mock((payload: Record<string, unknown>) => {
          updateCalls.push({ table, payload });
          return {
            where: mock(() => Promise.resolve()),
          };
        }),
      })),
    };

    await unmatchTransaction(db as unknown as Database, {
      id: "inbox-1",
      teamId: "team-1",
      userId: "user-1",
    });

    const txTaxReset = updateCalls.find(
      (call) =>
        call.table === transactions &&
        call.payload.taxRate === null &&
        call.payload.taxType === null,
    );
    expect(txTaxReset).toBeDefined();
  });
});

describe("createDocumentTagEmbedding duplicate slug safety", () => {
  test("chains onConflictDoNothing targeting documentTagEmbeddings.slug", async () => {
    const onConflictDoNothing = mock(() => Promise.resolve([]));
    const values = mock(() => ({ onConflictDoNothing }));
    const insert = mock(() => ({ values }));

    const mockDb = { insert } as unknown as Database;

    await createDocumentTagEmbedding(mockDb, {
      slug: "receipts",
      name: "Receipts",
      embedding: JSON.stringify([0.1, 0.2, 0.3]),
      model: "gemini-embedding-001",
    });

    expect(insert).toHaveBeenCalledWith(documentTagEmbeddings);
    expect(values).toHaveBeenCalledWith({
      slug: "receipts",
      name: "Receipts",
      embedding: [0.1, 0.2, 0.3],
      model: "gemini-embedding-001",
    });
    expect(onConflictDoNothing).toHaveBeenCalledWith({
      target: documentTagEmbeddings.slug,
    });
  });
});
