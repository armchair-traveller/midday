import { describe, expect, mock, test } from "bun:test";
import type { Database } from "../client";
import {
  deleteInvoice,
  draftInvoice,
  InvoiceDeleteError,
  normalizeInvoiceJsonbField,
} from "../queries/invoices";

const SAMPLE_DOC = {
  type: "doc",
  content: [
    {
      type: "paragraph",
      content: [{ type: "text", text: "Acme Corp" }],
    },
  ],
};

describe("normalizeInvoiceJsonbField", () => {
  test("preserves raw TipTap doc objects without stringifying", () => {
    const result = normalizeInvoiceJsonbField(SAMPLE_DOC);
    expect(result).toEqual(SAMPLE_DOC);
    expect(typeof result).toBe("object");
  });

  test("defensively parses single-stringified JSON into objects", () => {
    const result = normalizeInvoiceJsonbField(JSON.stringify(SAMPLE_DOC));
    expect(result).toEqual(SAMPLE_DOC);
    expect(typeof result).toBe("object");
  });

  test("defensively unwraps double-stringified JSON into objects", () => {
    const doubleEncoded = JSON.stringify(JSON.stringify(SAMPLE_DOC));
    const result = normalizeInvoiceJsonbField(doubleEncoded);
    expect(result).toEqual(SAMPLE_DOC);
    expect(typeof result).toBe("object");
  });

  test("handles null, undefined, whitespace, and non-JSON strings safely", () => {
    expect(normalizeInvoiceJsonbField(undefined)).toBeUndefined();
    expect(normalizeInvoiceJsonbField(null)).toBeNull();
    expect(normalizeInvoiceJsonbField("")).toBeNull();
    expect(normalizeInvoiceJsonbField("   ")).toBeNull();
    expect(normalizeInvoiceJsonbField("plain text")).toBe("plain text");
  });
});

describe("draftInvoice JSONB normalization", () => {
  test("normalizes stringified TipTap JSONB fields before writing to DB", async () => {
    let insertedValues: Record<string, unknown> | undefined;
    let conflictSet: Record<string, unknown> | undefined;

    const returning = mock(async () => [{ id: "inv-1" }]);
    const onConflictDoUpdate = mock((arg: { set: Record<string, unknown> }) => {
      conflictSet = arg.set;
      return { returning };
    });
    const values = mock((arg: Record<string, unknown>) => {
      insertedValues = arg;
      return { onConflictDoUpdate };
    });
    const insert = mock(() => ({ values }));
    const fakeDb = { insert } as unknown as Database;

    await draftInvoice(fakeDb, {
      id: "inv-1",
      teamId: "team-1",
      userId: "user-1",
      token: "signed-token",
      invoiceNumber: "INV-001",
      issueDate: "2026-06-01T00:00:00.000Z",
      dueDate: "2026-07-01T00:00:00.000Z",
      template: { currency: "eur" },
      fromDetails: JSON.stringify(SAMPLE_DOC),
      customerDetails: SAMPLE_DOC,
      paymentDetails: JSON.stringify(JSON.stringify(SAMPLE_DOC)),
      noteDetails: JSON.stringify(SAMPLE_DOC),
      topBlock: JSON.stringify(SAMPLE_DOC),
      bottomBlock: SAMPLE_DOC,
    });

    expect(insertedValues?.currency).toBe("EUR");
    expect(insertedValues?.fromDetails).toEqual(SAMPLE_DOC);
    expect(insertedValues?.customerDetails).toEqual(SAMPLE_DOC);
    expect(insertedValues?.paymentDetails).toEqual(SAMPLE_DOC);
    expect(insertedValues?.noteDetails).toEqual(SAMPLE_DOC);
    expect(insertedValues?.topBlock).toEqual(SAMPLE_DOC);
    expect(insertedValues?.bottomBlock).toEqual(SAMPLE_DOC);

    expect(conflictSet?.fromDetails).toEqual(SAMPLE_DOC);
    expect(conflictSet?.customerDetails).toEqual(SAMPLE_DOC);
    expect(conflictSet?.paymentDetails).toEqual(SAMPLE_DOC);
    expect(conflictSet?.noteDetails).toEqual(SAMPLE_DOC);
    expect(conflictSet?.topBlock).toEqual(SAMPLE_DOC);
    expect(conflictSet?.bottomBlock).toEqual(SAMPLE_DOC);
  });
});

describe("deleteInvoice error behavior", () => {
  test("returns deleted row when draft/canceled invoice is deleted", async () => {
    const fakeDb = {
      delete: mock(() => ({
        where: mock(() => ({
          returning: mock(async () => [{ id: "inv-draft" }]),
        })),
      })),
    } as unknown as Database;

    const result = await deleteInvoice(fakeDb, {
      id: "inv-draft",
      teamId: "team-1",
    });

    expect(result).toEqual({ id: "inv-draft" });
  });

  test("throws INVALID_STATUS when invoice exists with non-deletable status", async () => {
    const fakeDb = {
      delete: mock(() => ({
        where: mock(() => ({
          returning: mock(async () => []),
        })),
      })),
      select: mock(() => ({
        from: mock(() => ({
          where: mock(() => ({
            limit: mock(async () => [{ id: "inv-paid", status: "paid" }]),
          })),
        })),
      })),
    } as unknown as Database;

    let caught: unknown;
    try {
      await deleteInvoice(fakeDb, { id: "inv-paid", teamId: "team-1" });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(InvoiceDeleteError);
    expect((caught as InvoiceDeleteError).code).toBe("INVALID_STATUS");
    expect((caught as InvoiceDeleteError).message).toContain("paid");
  });

  test("throws NOT_FOUND when invoice does not exist", async () => {
    const fakeDb = {
      delete: mock(() => ({
        where: mock(() => ({
          returning: mock(async () => []),
        })),
      })),
      select: mock(() => ({
        from: mock(() => ({
          where: mock(() => ({
            limit: mock(async () => []),
          })),
        })),
      })),
    } as unknown as Database;

    let caught: unknown;
    try {
      await deleteInvoice(fakeDb, { id: "inv-missing", teamId: "team-1" });
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(InvoiceDeleteError);
    expect((caught as InvoiceDeleteError).code).toBe("NOT_FOUND");
  });
});
