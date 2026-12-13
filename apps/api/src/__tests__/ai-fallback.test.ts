import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { resetAIWarningsForTesting } from "@midday/ai";
import type { Database } from "@midday/db/client";
import { simulateReadableStream, toUIMessageStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { createApiApp } from "../app";
import {
  createAssistantTools,
  streamMiddayAssistant,
} from "../chat/assistant-runtime";
import { type ChatToolContext, createChatTools } from "../chat/tools";
import { chatRouter } from "../rest/routers/chat";
import { generateLLMFilters } from "../utils/search-filters";
import { createTestApp } from "./helpers/test-app";

const AI_ENV_KEYS = [
  "AI_PROVIDER",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "OPENAI_API_KEY",
  "AI_MODEL",
  "AI_FAST_MODEL",
  "AI_EMBEDDING_MODEL",
] as const;

describe("BYOK AI graceful fallback when no AI key is configured", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of AI_ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    resetAIWarningsForTesting();
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
    resetAIWarningsForTesting();
  });

  test("POST /chat returns 503 AI_NOT_CONFIGURED when no AI key is set", async () => {
    const app = createTestApp();
    app.route("/chat", chatRouter);

    const res = await app.request("/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "What is my runway?" }],
      }),
    });

    expect(res.status).toBe(503);
    const body = (await res.json()) as { code: string; error: string };
    expect(body).toEqual({
      code: "AI_NOT_CONFIGURED",
      error:
        "Configure GOOGLE_GENERATIVE_AI_API_KEY or OPENAI_API_KEY to enable AI chat.",
    });
  });

  test("generateLLMFilters returns safe empty fallback without throwing", async () => {
    const result = await generateLLMFilters("unpaid invoices from acme");

    expect(result).toEqual({
      searchTerm: "unpaid invoices from acme",
      types: [],
      language: "english",
    });
  });

  test("createApiApp mounts under basePath and reports AI unconfigured cleanly on /health", async () => {
    const app = createApiApp({ basePath: "/api" });

    // Confirm /api/health returns structured payload even without AI keys
    const res = await app.request("/api/health");
    expect([200, 503]).toContain(res.status);
    const body = (await res.json()) as {
      status: string;
      db: string;
      ai: { configured: boolean; provider: string | null };
    };
    expect(body.ai).toEqual({ configured: false, provider: null });
    expect(["ok", "degraded"]).toContain(body.status);
  });
});

function createMockChatContext(): ChatToolContext {
  return {
    db: {} as Database,
    teamId: "team-test",
    userId: "user-test",
    userEmail: "owner@example.com",
    scopes: [],
    apiUrl: "http://localhost:3000/api",
    timezone: "UTC",
    locale: "en",
    countryCode: "US",
    dateFormat: null,
    timeFormat: 24,
  };
}

describe("AI SDK v7 native toolSearch + deferLoading assistant runtime", () => {
  test("createChatTools marks core tools eager and secondary domain tools deferred", () => {
    const tools = createChatTools(createMockChatContext());

    const eagerTools = [
      "invoices_list",
      "transactions_list",
      "bank_accounts_list",
      "search_global",
    ] as const;

    const deferredTools = [
      "invoices_summary",
      "customers_list",
      "reports_revenue",
      "reports_profit",
      "reports_burn_rate",
      "reports_runway",
      "reports_spending",
      "tracker_projects_list",
      "tracker_entries_list",
      "documents_list",
      "categories_list",
    ] as const;

    for (const name of eagerTools) {
      expect(tools[name].deferLoading).toBeUndefined();
    }
    for (const name of deferredTools) {
      expect(tools[name].deferLoading).toBe(true);
    }
  });

  test("createAssistantTools exposes eager search_tools alongside domain tools", () => {
    const tools = createAssistantTools(createMockChatContext());
    expect(tools.search_tools).toBeDefined();
    expect(tools.search_tools.deferLoading).toBeUndefined();
  });

  test("streamMiddayAssistant discovers deferred tools via toolSearch and streams via standalone toUIMessageStream", async () => {
    const usage = {
      inputTokens: {
        total: 10,
        noCache: 10,
        cacheRead: undefined,
        cacheWrite: undefined,
      },
      outputTokens: {
        total: 8,
        text: 8,
        reasoning: undefined,
      },
    };

    const mockModel = new MockLanguageModelV4({
      doStream: [
        {
          stream: simulateReadableStream({
            chunks: [
              {
                type: "tool-call",
                toolCallId: "call-search-1",
                toolName: "search_tools",
                input: JSON.stringify({ query: "runway" }),
              },
              {
                type: "finish",
                finishReason: { unified: "tool-calls", raw: "tool-calls" },
                usage,
              },
            ],
          }),
        },
        {
          stream: simulateReadableStream({
            chunks: [
              { type: "text-start", id: "text-1" },
              {
                type: "text-delta",
                id: "text-1",
                delta: "Discovered reports_runway.",
              },
              { type: "text-end", id: "text-1" },
              {
                type: "finish",
                finishReason: { unified: "stop", raw: "stop" },
                usage,
              },
            ],
          }),
        },
      ],
    });

    const result = await streamMiddayAssistant({
      chatCtx: createMockChatContext(),
      systemPrompt: "You are a helpful financial assistant.",
      modelMessages: [{ role: "user", content: "What is my cash runway?" }],
      model: mockModel,
    });

    const uiChunks: Array<{ type: string }> = [];
    const uiStream = toUIMessageStream({
      stream: result.stream,
      sendSources: true,
    });
    const reader = uiStream.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      uiChunks.push(value);
    }

    expect(mockModel.doStreamCalls).toHaveLength(2);

    const step1ToolNames = (mockModel.doStreamCalls[0]?.tools ?? []).map(
      (t) => t.name,
    );
    expect(step1ToolNames).toContain("search_tools");
    expect(step1ToolNames).toContain("invoices_list");
    expect(step1ToolNames).toContain("transactions_list");
    expect(step1ToolNames).toContain("bank_accounts_list");
    expect(step1ToolNames).toContain("search_global");
    expect(step1ToolNames).not.toContain("reports_runway");

    const step2ToolNames = (mockModel.doStreamCalls[1]?.tools ?? []).map(
      (t) => t.name,
    );
    expect(step2ToolNames).toContain("reports_runway");

    expect(uiChunks.some((chunk) => chunk.type === "text-delta")).toBe(true);
    expect(await result.text).toBe("Discovered reports_runway.");
  });
});
