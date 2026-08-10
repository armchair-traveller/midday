import { describe, expect, mock, test } from "bun:test";
import type { Database } from "@midday/db/client";
import type { UpdateDocumentByPathParams } from "@midday/db/queries";
import {
  getExhaustedImportSource,
  updateImportSourceDocumentStatus,
} from "./import-source-document";

const teamId = "7ba7b810-9dad-11d1-80b4-00c04fd430c8";
const filePath = [teamId, "imports", "transactions.csv"];
const db = {} as Database;

describe("import source document status", () => {
  test("transitions a successful import from processing to completed", async () => {
    const updateDocument = mock(
      (_db: Database, _input: UpdateDocumentByPathParams) =>
        Promise.resolve([]),
    );

    await updateImportSourceDocumentStatus(
      db,
      { filePath, teamId },
      "processing",
      updateDocument,
    );
    await updateImportSourceDocumentStatus(
      db,
      { filePath, teamId },
      "completed",
      updateDocument,
    );

    expect(updateDocument.mock.calls.map(([, input]) => input)).toEqual([
      {
        pathTokens: filePath,
        teamId,
        processingStatus: "processing",
      },
      {
        pathTokens: filePath,
        teamId,
        title: "transactions.csv",
        summary: "Transaction import source",
        processingStatus: "completed",
      },
    ]);
  });

  test("selects only exhausted import jobs for the failed transition", async () => {
    const immutableFilePath = [teamId, "imports", "import-id-transactions.csv"];
    const data = {
      filePath: immutableFilePath,
      sourceFileName: "transactions.csv",
      teamId,
    };

    expect(
      getExhaustedImportSource({
        name: "import-transactions",
        data,
        attemptsMade: 1,
        opts: { attempts: 3 },
      }),
    ).toBeNull();
    expect(
      getExhaustedImportSource({
        name: "export-transactions",
        data,
        attemptsMade: 3,
        opts: { attempts: 3 },
      }),
    ).toBeNull();

    const source = getExhaustedImportSource({
      name: "import-transactions",
      data,
      attemptsMade: 3,
      opts: { attempts: 3 },
    });
    expect(source).toEqual(data);

    const updateDocument = mock(
      (_db: Database, _input: UpdateDocumentByPathParams) =>
        Promise.resolve([]),
    );
    await updateImportSourceDocumentStatus(
      db,
      source!,
      "failed",
      updateDocument,
    );

    expect(updateDocument).toHaveBeenCalledWith(db, {
      pathTokens: immutableFilePath,
      teamId,
      title: "transactions.csv",
      processingStatus: "failed",
    });
  });
});
