import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { resetAIWarningsForTesting } from "@midday/ai";
import { createApiApp } from "../app";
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
