import { and, eq } from "drizzle-orm";
import { type Database, getPrimaryDb } from "../client";
import { documents, documentTagAssignments, documentTags } from "../schema";

export type CreateDocumentTagAssignmentParams = {
  documentId: string;
  tagId: string;
  teamId: string;
};

async function validateDocumentTagAssignment(
  db: Database,
  params: CreateDocumentTagAssignmentParams,
) {
  const [document, tag] = await Promise.all([
    db
      .select({ id: documents.id })
      .from(documents)
      .where(
        and(
          eq(documents.id, params.documentId),
          eq(documents.teamId, params.teamId),
        ),
      )
      .limit(1),
    db
      .select({ id: documentTags.id })
      .from(documentTags)
      .where(
        and(
          eq(documentTags.id, params.tagId),
          eq(documentTags.teamId, params.teamId),
        ),
      )
      .limit(1),
  ]);

  if (!document[0] || !tag[0]) {
    throw new Error("Document or tag not found");
  }
}

export const createDocumentTagAssignment = async (
  db: Database,
  params: CreateDocumentTagAssignmentParams,
) => {
  const primaryDb = getPrimaryDb(db);
  await validateDocumentTagAssignment(primaryDb, params);

  const [result] = await primaryDb
    .insert(documentTagAssignments)
    .values({
      documentId: params.documentId,
      tagId: params.tagId,
      teamId: params.teamId,
    })
    .returning();

  return result;
};

export type DeleteDocumentTagAssignmentParams = {
  documentId: string;
  tagId: string;
  teamId: string;
};

export const deleteDocumentTagAssignment = async (
  db: Database,
  params: DeleteDocumentTagAssignmentParams,
) => {
  const [result] = await db
    .delete(documentTagAssignments)
    .where(
      and(
        eq(documentTagAssignments.documentId, params.documentId),
        eq(documentTagAssignments.tagId, params.tagId),
        eq(documentTagAssignments.teamId, params.teamId),
      ),
    )
    .returning();

  return result;
};

export type UpsertDocumentTagAssignmentParams = {
  documentId: string;
  tagId: string;
  teamId: string;
};

export const upsertDocumentTagAssignments = async (
  db: Database,
  params: UpsertDocumentTagAssignmentParams[],
) => {
  if (params.length === 0) {
    return [];
  }

  const primaryDb = getPrimaryDb(db);
  await Promise.all(
    params.map((assignment) =>
      validateDocumentTagAssignment(primaryDb, assignment),
    ),
  );

  return primaryDb
    .insert(documentTagAssignments)
    .values(params)
    .onConflictDoNothing({
      target: [documentTagAssignments.documentId, documentTagAssignments.tagId],
    })
    .returning();
};
