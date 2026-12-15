import { describe, expect, test } from "bun:test";
import { getSelectedDocumentPaths } from "./utils";

describe("getSelectedDocumentPaths", () => {
  const docs = [
    {
      id: "11111111-1111-4111-8111-111111111111",
      pathTokens: ["team-1", "invoices", "inv-001.pdf"],
    },
    {
      id: "22222222-2222-4222-8222-222222222222",
      pathTokens: ["team-1", "inbox", "receipt-002.jpg"],
    },
    {
      id: "33333333-3333-4333-8333-333333333333",
      pathTokens: null,
    },
    {
      id: "44444444-4444-4444-8444-444444444444",
      pathTokens: [],
    },
  ];

  test("filters documents by UUID keys matching TanStack getRowId", () => {
    const selected = getSelectedDocumentPaths(docs, {
      "11111111-1111-4111-8111-111111111111": true,
      "22222222-2222-4222-8222-222222222222": true,
    });

    expect(selected).toEqual([
      "team-1/invoices/inv-001.pdf",
      "team-1/inbox/receipt-002.jpg",
    ]);
  });

  test("does not match numeric array indices when rowSelection is keyed by UUID", () => {
    const selected = getSelectedDocumentPaths(docs, {
      "0": true,
      "1": true,
    });

    expect(selected).toEqual([]);
  });

  test("ignores false entries and documents without valid pathTokens", () => {
    const selected = getSelectedDocumentPaths(docs, {
      "11111111-1111-4111-8111-111111111111": false,
      "22222222-2222-4222-8222-222222222222": true,
      "33333333-3333-4333-8333-333333333333": true,
      "44444444-4444-4444-8444-444444444444": true,
    });

    expect(selected).toEqual(["team-1/inbox/receipt-002.jpg"]);
  });

  test("returns empty array when no rows are selected", () => {
    expect(getSelectedDocumentPaths(docs, {})).toEqual([]);
  });
});
