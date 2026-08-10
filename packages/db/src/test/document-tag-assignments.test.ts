import { describe, expect, mock, test } from "bun:test";
import {
  createDocumentTagAssignment,
  upsertDocumentTagAssignments,
} from "../queries/document-tag-assignments";
import { documents, documentTagAssignments, documentTags } from "../schema";

describe("document tag assignment boundaries", () => {
  test("validates against document tags before inserting the assignment", async () => {
    const limitMock = mock(() => Promise.resolve([{ id: "validated-id" }]));
    const whereMock = mock(() => ({ limit: limitMock }));
    const fromMock = mock(() => ({ where: whereMock }));
    const selectMock = mock(() => ({ from: fromMock }));
    const returningMock = mock(() =>
      Promise.resolve([{ id: "assignment-id" }]),
    );
    const valuesMock = mock(() => ({ returning: returningMock }));
    const insertMock = mock(() => ({ values: valuesMock }));
    const database = {
      select: selectMock,
      insert: insertMock,
      usePrimaryOnly: () => database,
    };

    await createDocumentTagAssignment(database as never, {
      documentId: "81000000-0000-4000-8000-000000000010",
      tagId: "81000000-0000-4000-8000-000000000011",
      teamId: "81000000-0000-4000-8000-000000000012",
    });

    expect(fromMock).toHaveBeenNthCalledWith(1, documents);
    expect(fromMock).toHaveBeenNthCalledWith(2, documentTags);
    expect(insertMock).toHaveBeenCalledWith(documentTagAssignments);
  });

  test("validates bulk worker assignments before inserting", async () => {
    const limitMock = mock(() => Promise.resolve([{ id: "validated-id" }]));
    const whereMock = mock(() => ({ limit: limitMock }));
    const fromMock = mock(() => ({ where: whereMock }));
    const selectMock = mock(() => ({ from: fromMock }));
    const returningMock = mock(() =>
      Promise.resolve([{ id: "assignment-id" }]),
    );
    const onConflictDoNothingMock = mock(() => ({
      returning: returningMock,
    }));
    const valuesMock = mock(() => ({
      onConflictDoNothing: onConflictDoNothingMock,
    }));
    const insertMock = mock(() => ({ values: valuesMock }));
    const database = {
      select: selectMock,
      insert: insertMock,
      usePrimaryOnly: () => database,
    };

    await upsertDocumentTagAssignments(database as never, [
      {
        documentId: "81000000-0000-4000-8000-000000000010",
        tagId: "81000000-0000-4000-8000-000000000011",
        teamId: "81000000-0000-4000-8000-000000000012",
      },
    ]);

    expect(fromMock).toHaveBeenNthCalledWith(1, documents);
    expect(fromMock).toHaveBeenNthCalledWith(2, documentTags);
    expect(insertMock).toHaveBeenCalledWith(documentTagAssignments);
  });
});
