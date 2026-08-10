import { and, eq } from "drizzle-orm";
import { type Database, getPrimaryDb } from "../client";
import { tags, transactions, transactionTags } from "../schema";

type CreateTransactionTagParams = {
  teamId: string;
  transactionId: string;
  tagId: string;
};

export async function createTransactionTag(
  db: Database,
  params: CreateTransactionTagParams,
) {
  const primaryDb = getPrimaryDb(db);
  const [transaction, tag] = await Promise.all([
    primaryDb
      .select({ id: transactions.id })
      .from(transactions)
      .where(
        and(
          eq(transactions.id, params.transactionId),
          eq(transactions.teamId, params.teamId),
        ),
      )
      .limit(1),
    primaryDb
      .select({ id: tags.id })
      .from(tags)
      .where(and(eq(tags.id, params.tagId), eq(tags.teamId, params.teamId)))
      .limit(1),
  ]);

  if (!transaction[0] || !tag[0]) {
    throw new Error("Transaction or tag not found");
  }

  return primaryDb
    .insert(transactionTags)
    .values({
      teamId: params.teamId,
      transactionId: params.transactionId,
      tagId: params.tagId,
    })
    .returning();
}

type DeleteTransactionTagParams = {
  transactionId: string;
  tagId: string;
  teamId: string;
};

export async function deleteTransactionTag(
  db: Database,
  params: DeleteTransactionTagParams,
) {
  const { transactionId, tagId, teamId } = params;

  return db
    .delete(transactionTags)
    .where(
      and(
        eq(transactionTags.transactionId, transactionId),
        eq(transactionTags.tagId, tagId),
        eq(transactionTags.teamId, teamId),
      ),
    );
}
