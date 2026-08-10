import {
  createAttachmentsSchema,
  deleteAttachmentSchema,
  processTransactionAttachmentSchema,
} from "@api/schemas/transaction-attachments";
import { createTRPCRouter, protectedProcedure } from "@api/trpc/init";
import { getPrimaryDb } from "@midday/db/client";
import {
  createAttachments,
  deleteAttachment,
  getTransactionById,
} from "@midday/db/queries";
import { allowedMimeTypes } from "@midday/documents/utils";
import { triggerJob } from "@midday/job-client";
import { validateStoragePath } from "@midday/utils/storage-path";
import { TRPCError } from "@trpc/server";

function requireTeamStoragePath(path: readonly string[], teamId: string) {
  try {
    validateStoragePath(path, teamId);
  } catch {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Attachment path does not belong to this team",
    });
  }
}

export const transactionAttachmentsRouter = createTRPCRouter({
  createMany: protectedProcedure
    .input(createAttachmentsSchema)
    .mutation(async ({ input, ctx: { db, teamId, session } }) => {
      input.forEach((attachment) => {
        requireTeamStoragePath(attachment.path, teamId!);
      });

      return createAttachments(db, {
        teamId: teamId!,
        userId: session.user.id,
        attachments: input,
      });
    }),

  delete: protectedProcedure
    .input(deleteAttachmentSchema)
    .mutation(async ({ input, ctx: { db, teamId } }) => {
      return deleteAttachment(db, {
        id: input.id,
        teamId: teamId!,
      });
    }),

  processAttachment: protectedProcedure
    .input(processTransactionAttachmentSchema)
    .mutation(async ({ input, ctx: { db, teamId } }) => {
      const allowedAttachments = input.filter((item) =>
        allowedMimeTypes.includes(item.mimetype),
      );

      if (allowedAttachments.length === 0) {
        return;
      }

      allowedAttachments.forEach((item) => {
        requireTeamStoragePath(item.filePath, teamId!);
      });

      const transactionIds = [
        ...new Set(allowedAttachments.map((item) => item.transactionId)),
      ];
      const teamTransactions = await Promise.all(
        transactionIds.map((id) =>
          getTransactionById(getPrimaryDb(db), { id, teamId: teamId! }),
        ),
      );

      if (teamTransactions.some((transaction) => !transaction)) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Transaction not found",
        });
      }

      // Trigger BullMQ jobs for each attachment
      const jobResults = await Promise.all(
        allowedAttachments.map((item) =>
          triggerJob(
            "process-transaction-attachment",
            {
              filePath: item.filePath,
              mimetype: item.mimetype,
              teamId: teamId!,
              transactionId: item.transactionId,
            },
            "transactions",
          ),
        ),
      );

      return {
        jobs: jobResults.map((result) => ({ id: result.id })),
      };
    }),
});
