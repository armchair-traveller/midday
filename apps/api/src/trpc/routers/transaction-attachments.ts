import {
  createAttachmentsSchema,
  deleteAttachmentSchema,
  processTransactionAttachmentSchema,
} from "@api/schemas/transaction-attachments";
import { processTransactionAttachmentsInline } from "@api/services/inbox-processing";
import { createTRPCRouter, protectedProcedure } from "@api/trpc/init";
import { createAttachments, deleteAttachment } from "@midday/db/queries";
import { logger } from "@midday/logger";
import { remove } from "@midday/supabase/storage";

export const transactionAttachmentsRouter = createTRPCRouter({
  createMany: protectedProcedure
    .input(createAttachmentsSchema)
    .mutation(async ({ input, ctx: { db, teamId, session } }) => {
      return createAttachments(db, {
        teamId: teamId!,
        userId: session.user.id,
        attachments: input,
      });
    }),

  delete: protectedProcedure
    .input(deleteAttachmentSchema)
    .mutation(async ({ input, ctx: { db, supabase, teamId } }) => {
      const result = await deleteAttachment(db, {
        id: input.id,
        teamId: teamId!,
      });

      if (
        result &&
        "path" in result &&
        Array.isArray(result.path) &&
        result.path.length > 0 &&
        (!("shouldDeleteFromStorage" in result) ||
          result.shouldDeleteFromStorage !== false)
      ) {
        try {
          const storageResult = await remove(supabase, {
            bucket: "vault",
            path: result.path,
          });

          if (storageResult?.error) {
            logger.error(
              "Failed to delete transaction attachment from storage",
              {
                attachmentId: input.id,
                teamId: teamId!,
                error:
                  storageResult.error instanceof Error
                    ? storageResult.error.message
                    : String(
                        storageResult.error.message ?? storageResult.error,
                      ),
              },
            );
          }
        } catch (error) {
          logger.error("Failed to delete transaction attachment from storage", {
            attachmentId: input.id,
            teamId: teamId!,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      return result;
    }),

  processAttachment: protectedProcedure
    .input(processTransactionAttachmentSchema)
    .mutation(async ({ input, ctx: { db, teamId } }) => {
      if (input.length === 0) {
        return {
          jobs: [],
          results: [],
        };
      }

      const results = await processTransactionAttachmentsInline(db, {
        teamId: teamId!,
        items: input,
      });

      return {
        jobs: results.map((item) => ({
          id: item.id,
        })),
        results,
      };
    }),
});
