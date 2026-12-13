import {
  deleteDocumentSchema,
  getDocumentSchema,
  getDocumentsSchema,
  getRelatedDocumentsSchema,
  processDocumentSchema,
  reprocessDocumentSchema,
  signedUrlSchema,
  signedUrlsSchema,
} from "@api/schemas/documents";
import { createAdminClient } from "@api/services/supabase";
import { createTRPCRouter, protectedProcedure } from "@api/trpc/init";
import { isAIConfigured } from "@midday/ai";
import type { Database } from "@midday/db/client";
import {
  checkDocumentAttachments,
  deleteDocument,
  getDocumentById,
  getDocuments,
  getRelatedDocuments,
  updateDocumentByFileName,
  updateDocumentProcessingStatus,
  updateDocuments,
} from "@midday/db/queries";
import { DocumentClassifier } from "@midday/documents/classifier";
import { loadDocument } from "@midday/documents/loader";
import {
  getContentSample,
  isMimeTypeSupportedForProcessing,
} from "@midday/documents/utils";
import { createLoggerWithContext } from "@midday/logger";
import { remove, signedUrl } from "@midday/supabase/storage";
import { TRPCError } from "@trpc/server";

const logger = createLoggerWithContext("trpc:documents");

async function processDocumentInline(
  db: Database,
  {
    teamId,
    filePath,
    mimetype,
  }: {
    teamId: string;
    filePath: string[];
    mimetype: string;
  },
): Promise<void> {
  const fileName = filePath.join("/");

  try {
    const supabase = await createAdminClient();
    if (!supabase?.storage?.from) {
      await updateDocumentByFileName(db, {
        fileName,
        teamId,
        processingStatus: "completed",
      });
      return;
    }

    const { data: fileData, error: downloadError } = await supabase.storage
      .from("vault")
      .download(fileName);

    if (downloadError || !fileData) {
      logger.warn("Document download failed during inline processing", {
        teamId,
        fileName,
        error: downloadError?.message,
      });
      await updateDocumentByFileName(db, {
        fileName,
        teamId,
        processingStatus: "completed",
      });
      return;
    }

    if (mimetype.startsWith("image/")) {
      if (isAIConfigured()) {
        try {
          const arrayBuffer = await fileData.arrayBuffer();
          const classifier = new DocumentClassifier();
          const result = await classifier.classifyImage({
            content: arrayBuffer,
          });

          if (result) {
            await updateDocumentByFileName(db, {
              fileName,
              teamId,
              title: result.title ?? undefined,
              summary: result.summary ?? undefined,
              date: result.date ?? undefined,
              language: result.language ?? undefined,
              processingStatus: "completed",
            });
            return;
          }
        } catch (error) {
          logger.warn("Image classification failed, marking completed", {
            teamId,
            fileName,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }

      await updateDocumentByFileName(db, {
        fileName,
        teamId,
        processingStatus: "completed",
      });
      return;
    }

    let extractedContent: string | null = null;
    try {
      extractedContent = await loadDocument({
        content: fileData,
        metadata: { mimetype },
      });
    } catch (error) {
      logger.warn("Document text extraction failed, marking completed", {
        teamId,
        fileName,
        mimetype,
        error: error instanceof Error ? error.message : String(error),
      });
    }

    let title: string | undefined;
    let summary: string | undefined;
    let date: string | undefined;
    let language: string | undefined;

    if (extractedContent && isAIConfigured()) {
      try {
        const sample = getContentSample(extractedContent);
        const classifier = new DocumentClassifier();
        const classified = await classifier.classifyDocument({
          content: sample,
        });
        if (classified) {
          title = classified.title ?? undefined;
          summary = classified.summary ?? undefined;
          date = classified.date ?? undefined;
          language = classified.language ?? undefined;
        }
      } catch (error) {
        logger.warn("Document classification failed, saving extracted text", {
          teamId,
          fileName,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    await updateDocumentByFileName(db, {
      fileName,
      teamId,
      title,
      summary,
      body: extractedContent ?? undefined,
      date,
      language,
      processingStatus: "completed",
    });
  } catch (error) {
    logger.error("Unexpected error in inline document processing", {
      teamId,
      fileName,
      error: error instanceof Error ? error.message : String(error),
    });
    await updateDocumentByFileName(db, {
      fileName,
      teamId,
      processingStatus: "failed",
    }).catch(() => {});
  }
}

export const documentsRouter = createTRPCRouter({
  get: protectedProcedure
    .input(getDocumentsSchema)
    .query(async ({ input, ctx: { db, teamId } }) => {
      return getDocuments(db, {
        teamId: teamId!,
        ...input,
      });
    }),

  getById: protectedProcedure
    .input(getDocumentSchema)
    .query(async ({ input, ctx: { db, teamId } }) => {
      const result = await getDocumentById(db, {
        id: input.id,
        filePath: input.filePath,
        teamId: teamId!,
      });

      return result ?? null;
    }),

  getRelatedDocuments: protectedProcedure
    .input(getRelatedDocumentsSchema)
    .query(async ({ input, ctx: { db, teamId } }) => {
      return getRelatedDocuments(db, {
        id: input.id,
        pageSize: input.pageSize,
        teamId: teamId!,
      });
    }),

  checkAttachments: protectedProcedure
    .input(deleteDocumentSchema)
    .query(async ({ input, ctx: { db, teamId } }) => {
      return checkDocumentAttachments(db, {
        id: input.id,
        teamId: teamId!,
      });
    }),

  delete: protectedProcedure
    .input(deleteDocumentSchema)
    .mutation(async ({ input, ctx: { db, supabase, teamId } }) => {
      const document = await deleteDocument(db, {
        id: input.id,
        teamId: teamId!,
      });

      if (!document?.pathTokens) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Document not found",
        });
      }

      await remove(supabase, {
        bucket: "vault",
        path: document.pathTokens,
      });

      return document;
    }),

  processDocument: protectedProcedure
    .input(processDocumentSchema)
    .mutation(async ({ ctx: { teamId, db }, input }) => {
      const supportedDocuments = input.filter((item) =>
        isMimeTypeSupportedForProcessing(item.mimetype),
      );

      const unsupportedDocuments = input.filter(
        (item) => !isMimeTypeSupportedForProcessing(item.mimetype),
      );

      if (unsupportedDocuments.length > 0) {
        const unsupportedNames = unsupportedDocuments.map((doc) =>
          doc.filePath.join("/"),
        );

        await updateDocuments(db, {
          ids: unsupportedNames,
          teamId: teamId!,
          processingStatus: "completed",
        });
      }

      if (supportedDocuments.length === 0) {
        return;
      }

      await Promise.all(
        supportedDocuments.map((item) =>
          processDocumentInline(db, {
            teamId: teamId!,
            filePath: item.filePath,
            mimetype: item.mimetype,
          }),
        ),
      );

      return {
        jobs: supportedDocuments.map((item) => ({
          id: `process-doc_${teamId}_${item.filePath.join("/")}`,
        })),
      };
    }),

  reprocessDocument: protectedProcedure
    .input(reprocessDocumentSchema)
    .mutation(async ({ ctx: { teamId, db }, input }) => {
      const document = await getDocumentById(db, {
        id: input.id,
        teamId: teamId!,
      });

      if (!document) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Document not found",
        });
      }

      const mimetype =
        (document.metadata as { mimetype?: string })?.mimetype ??
        "application/octet-stream";

      if (!document.pathTokens || document.pathTokens.length === 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Document has no file path and cannot be reprocessed",
        });
      }

      if (!isMimeTypeSupportedForProcessing(mimetype)) {
        await updateDocumentProcessingStatus(db, {
          id: input.id,
          processingStatus: "completed",
        });
        return {
          success: true,
          skipped: true,
          document: { id: input.id, processingStatus: "completed" as const },
        };
      }

      await updateDocumentProcessingStatus(db, {
        id: input.id,
        processingStatus: "pending",
      });

      await processDocumentInline(db, {
        teamId: teamId!,
        filePath: document.pathTokens,
        mimetype,
      });

      return {
        success: true,
        jobId: `reprocess-doc_${teamId}_${document.pathTokens.join("/")}_${Date.now()}`,
        document: { id: input.id, processingStatus: "completed" as const },
      };
    }),

  signedUrl: protectedProcedure
    .input(signedUrlSchema)
    .mutation(async ({ input, ctx: { supabase } }) => {
      const { data } = await signedUrl(supabase, {
        bucket: "vault",
        path: input.filePath,
        expireIn: input.expireIn,
      });

      return data;
    }),

  signedUrls: protectedProcedure
    .input(signedUrlsSchema)
    .mutation(async ({ input, ctx: { supabase } }) => {
      const results = await Promise.all(
        input.map((filePath) =>
          signedUrl(supabase, {
            bucket: "vault",
            path: filePath,
            expireIn: 60,
          }),
        ),
      );

      return results
        .map((r) => r.data?.signedUrl)
        .filter((url): url is string => !!url);
    }),
});
