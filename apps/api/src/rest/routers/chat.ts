import { streamMiddayAssistant } from "@api/chat/assistant-runtime";
import { buildSystemPrompt } from "@api/chat/prompt";
import type { ChatToolContext } from "@api/chat/tools";
import {
  formatChatStreamError,
  prepareModelMessageAttachments,
  writeChatTitle,
} from "@api/chat/utils";
import {
  type RateLimitInfo,
  rateLimiter,
} from "@api/rest/middleware/rate-limit";
import type { Context } from "@api/rest/types";
import { getGeoContext } from "@api/utils/geo";
import { OpenAPIHono } from "@hono/zod-openapi";
import { isAIConfigured } from "@midday/ai";
import { logger } from "@midday/logger";
import { getApiUrl } from "@midday/utils/envs";
import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  safeValidateUIMessages,
  toUIMessageStream,
} from "ai";
import { z } from "zod";

const chatRequestSchema = z.object({
  messages: z.array(z.unknown()),
  timezone: z.string().optional(),
  localTime: z.string().optional(),
});

type ChatContext = {
  Variables: Context["Variables"] & {
    rateLimit: RateLimitInfo;
  };
};

const app = new OpenAPIHono<ChatContext>();

app.use(
  rateLimiter<ChatContext>({
    windowMs: 10 * 60 * 1000,
    limit: Number(process.env.CHAT_RATE_LIMIT) || 100,
    keyGenerator: (c) => c.get("session")?.user?.id ?? "unknown",
    handler: (c) =>
      c.json(
        { code: "RATE_LIMIT_EXCEEDED", error: "Chat rate limit exceeded" },
        429,
      ),
  }),
);

app.post("/", async (c) => {
  if (!isAIConfigured()) {
    return c.json(
      {
        code: "AI_NOT_CONFIGURED",
        error:
          "Configure GOOGLE_GENERATIVE_AI_API_KEY or OPENAI_API_KEY to enable AI chat.",
      },
      503,
    );
  }

  try {
    const db = c.get("db");
    const teamId = c.get("teamId");
    const session = c.get("session");
    const scopes = c.get("scopes") ?? [];
    const geo = getGeoContext(c.req);
    const user = c.get("user");

    const parsedBody = chatRequestSchema.safeParse(await c.req.json());
    if (!parsedBody.success) {
      return c.json(
        {
          code: "INVALID_REQUEST",
          error: "Invalid chat request payload",
        },
        400,
      );
    }

    const validatedMessages = await safeValidateUIMessages({
      messages: parsedBody.data.messages,
    });
    if (!validatedMessages.success) {
      return c.json(
        {
          code: "INVALID_REQUEST",
          error: "Invalid chat messages",
        },
        400,
      );
    }

    const uiMessages = validatedMessages.data;
    const clientTimezone = parsedBody.data.timezone || null;
    const clientLocalTime = parsedBody.data.localTime || null;
    const resolvedTimezone =
      user?.timezone || clientTimezone || geo.timezone || "UTC";

    const chatCtx: ChatToolContext = {
      db,
      teamId,
      userId: user?.id ?? session.user.id,
      userEmail: user?.email ?? session.user.email ?? null,
      scopes,
      apiUrl: getApiUrl(),
      timezone: resolvedTimezone,
      locale: user?.locale || geo.locale || "en",
      countryCode: geo.country,
      dateFormat: user?.dateFormat ?? null,
      timeFormat: user?.timeFormat ?? null,
    };

    const systemPrompt = buildSystemPrompt({
      fullName: user?.fullName ?? null,
      locale: user?.locale || geo.locale || "en",
      timezone: resolvedTimezone,
      dateFormat: user?.dateFormat ?? null,
      timeFormat: user?.timeFormat ?? 24,
      baseCurrency: user?.team?.baseCurrency ?? "USD",
      teamName: user?.team?.name ?? null,
      countryCode: user?.team?.countryCode ?? geo.country,
      localTime: clientLocalTime,
    });

    const modelMessages = await convertToModelMessages(uiMessages);
    const attachmentSummary = prepareModelMessageAttachments(modelMessages);
    if (attachmentSummary.omittedCount > 0) {
      logger.warn("[chat] Omitted invalid or oversized chat attachments", {
        teamId,
        attachedCount: attachmentSummary.attachedCount,
        omittedCount: attachmentSummary.omittedCount,
        reasons: attachmentSummary.omittedReasons,
      });
    }

    const rateLimitInfo = c.get("rateLimit");

    const handleStreamError = (error: unknown): string => {
      const { safeMessage, logContext } = formatChatStreamError(error);
      logger.error("[chat] Stream error", {
        teamId,
        userId: chatCtx.userId,
        ...logContext,
      });
      return safeMessage;
    };

    const stream = createUIMessageStream({
      onError: handleStreamError,
      execute: async ({ writer }) => {
        if (rateLimitInfo) {
          writer.write({
            type: "data-rate-limit",
            id: "rate-limit",
            data: {
              limit: rateLimitInfo.limit,
              remaining: rateLimitInfo.remaining,
            },
          });
        }

        const titlePromise = writeChatTitle(writer, uiMessages);
        const result = await streamMiddayAssistant({
          chatCtx,
          systemPrompt,
          modelMessages,
        });

        writer.merge(
          toUIMessageStream({
            stream: result.stream,
            sendSources: true,
            onError: handleStreamError,
          }),
        );
        await titlePromise;
      },
    });

    return createUIMessageStreamResponse({ stream });
  } catch (err) {
    logger.error("[chat] Error:", { error: err });

    return c.json(
      { error: err instanceof Error ? err.message : "Internal error" },
      500,
    );
  }
});

export const chatRouter = app;
