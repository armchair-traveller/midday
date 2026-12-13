import {
  createDocumentTagSchema,
  deleteDocumentTagSchema,
} from "@api/schemas/document-tags";
import { createTRPCRouter, protectedProcedure } from "@api/trpc/init";
import {
  createDocumentTag,
  createDocumentTagEmbedding,
  deleteDocumentTag,
  getDocumentTags,
} from "@midday/db/queries";
import { Embed } from "@midday/documents/embed";
import slugify from "@sindresorhus/slugify";

export const documentTagsRouter = createTRPCRouter({
  get: protectedProcedure.query(async ({ ctx: { db, teamId } }) => {
    return getDocumentTags(db, teamId!);
  }),

  create: protectedProcedure
    .input(createDocumentTagSchema)
    .mutation(async ({ ctx: { db, teamId }, input }) => {
      const data = await createDocumentTag(db, {
        teamId: teamId!,
        name: input.name,
        slug: slugify(input.name),
      });

      // Embed tag when an AI provider is configured; skip cleanly otherwise
      if (data) {
        const embedService = new Embed();
        const embedded = await embedService.embed(input.name);

        if (embedded) {
          await createDocumentTagEmbedding(db, {
            slug: data.slug,
            name: input.name,
            embedding: JSON.stringify(embedded.embedding),
            model: embedded.model,
          });
        }
      }

      return data;
    }),

  delete: protectedProcedure
    .input(deleteDocumentTagSchema)
    .mutation(async ({ ctx: { db, teamId }, input }) => {
      return deleteDocumentTag(db, {
        id: input.id,
        teamId: teamId!,
      });
    }),
});
