import { beforeEach, describe, expect, spyOn, test } from "bun:test";
import { embed, embedMany } from "ai";
import { MockEmbeddingModelV4, MockLanguageModelV4 } from "ai/test";
import { z } from "zod";
import {
  AINotConfiguredError,
  DEFAULT_EMBEDDING_DIMENSIONS,
  embedText,
  embedTextSafe,
  embedTexts,
  embedTextsSafe,
  generateStructuredObject,
  getAIConfig,
  getEmbeddingModel,
  getLanguageModel,
  getWebSearchTool,
  isAIConfigured,
  resetAIWarningsForTesting,
} from "./index";

describe("@midday/ai config & provider auto-detection", () => {
  beforeEach(() => {
    resetAIWarningsForTesting();
  });

  test("returns null / unconfigured when no keys are set", () => {
    expect(getAIConfig({})).toBeNull();
    expect(isAIConfigured({})).toBe(false);
    expect(
      getAIConfig({
        GOOGLE_GENERATIVE_AI_API_KEY: "   ",
        OPENAI_API_KEY: "",
      }),
    ).toBeNull();
  });

  test("auto-detects Google when both Google and OpenAI keys are set", () => {
    const env = {
      GOOGLE_GENERATIVE_AI_API_KEY: "google-test-key",
      OPENAI_API_KEY: "openai-test-key",
    };

    expect(isAIConfigured(env)).toBe(true);
    expect(getAIConfig(env)).toEqual({
      provider: "google",
      model: "gemini-3-flash-preview",
      fastModel: "gemini-3.1-flash-lite",
      embeddingModel: "gemini-embedding-001",
      embeddingDimensions: DEFAULT_EMBEDDING_DIMENSIONS,
    });
  });

  test("falls back to OpenAI when only OPENAI_API_KEY is set", () => {
    const env = {
      OPENAI_API_KEY: "openai-test-key",
    };

    expect(isAIConfigured(env)).toBe(true);
    expect(getAIConfig(env)).toEqual({
      provider: "openai",
      model: "gpt-5.4-mini",
      fastModel: "gpt-5.4-mini",
      embeddingModel: "text-embedding-3-small",
      embeddingDimensions: 768,
    });
  });

  test("respects explicit AI_PROVIDER=openai even when Google key is present", () => {
    const env = {
      AI_PROVIDER: "openai",
      GOOGLE_GENERATIVE_AI_API_KEY: "google-test-key",
      OPENAI_API_KEY: "openai-test-key",
    };

    const config = getAIConfig(env);
    expect(config?.provider).toBe("openai");
    expect(config?.model).toBe("gpt-5.4-mini");
    expect(config?.embeddingModel).toBe("text-embedding-3-small");
  });

  test("normalizes explicit AI_PROVIDER casing and whitespace", () => {
    const env = {
      AI_PROVIDER: "  GOOGLE  ",
      GOOGLE_GENERATIVE_AI_API_KEY: "google-test-key",
    };

    expect(getAIConfig(env)?.provider).toBe("google");
  });

  test("fails gracefully to null with one-time warning when explicit AI_PROVIDER is missing its key", () => {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});

    try {
      const env = {
        AI_PROVIDER: "google",
        OPENAI_API_KEY: "openai-test-key",
      };

      expect(getAIConfig(env)).toBeNull();
      expect(isAIConfigured(env)).toBe(false);
      // Should only warn once for the same misconfiguration
      expect(warnSpy).toHaveBeenCalledTimes(1);
    } finally {
      warnSpy.mockRestore();
    }
  });

  test("fails gracefully to null with one-time warning for unsupported AI_PROVIDER", () => {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});

    try {
      const env = {
        AI_PROVIDER: "mistral",
        OPENAI_API_KEY: "openai-test-key",
      };

      expect(getAIConfig(env)).toBeNull();
      expect(getAIConfig(env)).toBeNull();
      expect(warnSpy).toHaveBeenCalledTimes(1);
    } finally {
      warnSpy.mockRestore();
    }
  });

  test("supports custom AI_MODEL, AI_FAST_MODEL, AI_EMBEDDING_MODEL, and AI_EMBEDDING_DIMENSIONS overrides", () => {
    const env = {
      AI_PROVIDER: "google",
      GOOGLE_GENERATIVE_AI_API_KEY: "google-test-key",
      AI_MODEL: "gemini-3.8-flash",
      AI_FAST_MODEL: "gemini-3.1-flash-lite",
      AI_EMBEDDING_MODEL: "gemini-embedding-2",
      AI_EMBEDDING_DIMENSIONS: "512",
    };

    expect(getAIConfig(env)).toEqual({
      provider: "google",
      model: "gemini-3.8-flash",
      fastModel: "gemini-3.1-flash-lite",
      embeddingModel: "gemini-embedding-2",
      embeddingDimensions: 512,
    });
  });

  test("falls back to 768 dims when AI_EMBEDDING_DIMENSIONS is invalid", () => {
    const warnSpy = spyOn(console, "warn").mockImplementation(() => {});

    try {
      for (const badValue of ["0", "-10", "abc", "768.5"]) {
        const config = getAIConfig({
          OPENAI_API_KEY: "openai-test-key",
          AI_EMBEDDING_DIMENSIONS: badValue,
        });
        expect(config?.embeddingDimensions).toBe(768);
      }
      expect(warnSpy).toHaveBeenCalledTimes(4);
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe("@midday/ai model factories & providerOptions", () => {
  test("getLanguageModel throws AINotConfiguredError when unconfigured", () => {
    expect(() => getLanguageModel("default", {})).toThrow(AINotConfiguredError);
    try {
      getLanguageModel("fast", {});
    } catch (err) {
      expect(err).toBeInstanceOf(AINotConfiguredError);
      expect((err as AINotConfiguredError).code).toBe("AI_NOT_CONFIGURED");
    }
  });

  test("getLanguageModel resolves default and fast tiers for Google and OpenAI", () => {
    const googleEnv = { GOOGLE_GENERATIVE_AI_API_KEY: "google-key" };
    const googleDefault = getLanguageModel("default", googleEnv);
    const googleFast = getLanguageModel("fast", googleEnv);

    expect(typeof googleDefault).toBe("object");
    expect((googleDefault as { modelId: string }).modelId).toBe(
      "gemini-3-flash-preview",
    );
    expect((googleFast as { modelId: string }).modelId).toBe(
      "gemini-3.1-flash-lite",
    );

    const openaiEnv = {
      OPENAI_API_KEY: "openai-key",
      AI_MODEL: "gpt-5.4",
      AI_FAST_MODEL: "gpt-5.4-mini",
    };
    const openaiDefault = getLanguageModel("default", openaiEnv);
    const openaiFast = getLanguageModel("fast", openaiEnv);

    expect((openaiDefault as { modelId: string }).modelId).toBe("gpt-5.4");
    expect((openaiFast as { modelId: string }).modelId).toBe("gpt-5.4-mini");
  });

  test("getEmbeddingModel throws AINotConfiguredError when unconfigured", () => {
    expect(() => getEmbeddingModel({})).toThrow(AINotConfiguredError);
  });

  test("getEmbeddingModel configures 768 dimensions and taskType providerOptions for Google", () => {
    const emb = getEmbeddingModel({
      GOOGLE_GENERATIVE_AI_API_KEY: "google-key",
    });

    expect(emb.provider).toBe("google");
    expect(emb.modelName).toBe("gemini-embedding-001");
    expect(emb.dimensions).toBe(768);
    expect(emb.providerOptions).toEqual({
      google: {
        taskType: "SEMANTIC_SIMILARITY",
      },
    });
  });

  test("getEmbeddingModel configures 768 dimensions with undefined providerOptions for OpenAI", () => {
    const emb = getEmbeddingModel({
      OPENAI_API_KEY: "openai-key",
    });

    expect(emb.provider).toBe("openai");
    expect(emb.modelName).toBe("text-embedding-3-small");
    expect(emb.dimensions).toBe(768);
    expect(emb.providerOptions).toBeUndefined();
  });

  test("getWebSearchTool returns provider-specific tool map or {} when unconfigured", () => {
    expect(getWebSearchTool(undefined, {})).toEqual({});

    const googleTools = getWebSearchTool(undefined, {
      GOOGLE_GENERATIVE_AI_API_KEY: "google-key",
    });
    expect(Object.keys(googleTools)).toEqual(["google_search"]);

    const openaiTools = getWebSearchTool(
      { country: "US", timezone: "America/New_York" },
      { OPENAI_API_KEY: "openai-key" },
    );
    expect(Object.keys(openaiTools)).toEqual(["web_search"]);
  });
});

describe("@midday/ai helpers", () => {
  test("embedText & embedTexts throw AINotConfiguredError when unconfigured", async () => {
    await expect(embedText("invoice", {})).rejects.toThrow(
      AINotConfiguredError,
    );
    await expect(embedTexts(["invoice", "receipt"], {})).rejects.toThrow(
      AINotConfiguredError,
    );
  });

  test("embedTextSafe & embedTextsSafe return null when unconfigured", async () => {
    expect(await embedTextSafe("invoice", {})).toBeNull();
    expect(await embedTextsSafe(["invoice", "receipt"], {})).toBeNull();
  });

  test("embedTexts returns empty embeddings for empty input when configured", async () => {
    const result = await embedTexts([], {
      OPENAI_API_KEY: "openai-key",
    });
    expect(result).toEqual({
      embeddings: [],
      model: "text-embedding-3-small",
      provider: "openai",
      dimensions: 768,
    });
  });

  test("embed and embedMany pass top-level dimensions in AI SDK v7", async () => {
    const mockEmbeddingModel = new MockEmbeddingModelV4({
      doEmbed: async ({ values, dimensions }) => ({
        embeddings: values.map(() =>
          Array.from({ length: dimensions ?? 768 }, () => 0.1),
        ),
        warnings: [],
      }),
    });

    const single = await embed({
      model: mockEmbeddingModel,
      value: "invoice",
      dimensions: 768,
    });
    expect(single.embedding).toHaveLength(768);
    expect(mockEmbeddingModel.doEmbedCalls[0]?.dimensions).toBe(768);

    const batch = await embedMany({
      model: mockEmbeddingModel,
      values: ["invoice", "receipt"],
      dimensions: 512,
    });
    expect(batch.embeddings).toHaveLength(2);
    expect(batch.embeddings[0]).toHaveLength(512);
    expect(mockEmbeddingModel.doEmbedCalls[1]?.dimensions).toBe(512);
  });

  test("generateStructuredObject uses AI SDK v7 Output.object and forwards instructions", async () => {
    const mockModel = new MockLanguageModelV4({
      doGenerate: {
        content: [
          {
            type: "text",
            text: JSON.stringify({ title: "Acme Invoice", taxRate: 20 }),
          },
        ],
        finishReason: { unified: "stop", raw: "stop" },
        usage: {
          inputTokens: {
            total: 10,
            noCache: 10,
            cacheRead: undefined,
            cacheWrite: undefined,
          },
          outputTokens: {
            total: 12,
            text: 12,
            reasoning: undefined,
          },
        },
        warnings: [],
      },
    });

    const { output, finishReason } = await generateStructuredObject({
      model: mockModel,
      instructions: "Extract invoice fields accurately.",
      schema: z.object({
        title: z.string(),
        taxRate: z.number(),
      }),
      prompt: "Extract invoice title and tax rate",
    });

    expect(output).toEqual({ title: "Acme Invoice", taxRate: 20 });
    expect(finishReason).toBe("stop");
    expect(mockModel.doGenerateCalls).toHaveLength(1);
    expect(mockModel.doGenerateCalls[0]?.prompt[0]).toEqual({
      role: "system",
      content: "Extract invoice fields accurately.",
    });

    await expect(
      generateStructuredObject({
        model: mockModel,
        schema: z.object({ title: z.string() }),
        messages: [
          { role: "system", content: "Legacy inline system message" },
          { role: "user", content: "Hello" },
        ],
      }),
    ).rejects.toThrow();
  });

  test("generateStructuredObject throws AINotConfiguredError when unconfigured and no model override", async () => {
    await expect(
      generateStructuredObject({
        schema: z.object({ title: z.string() }),
        prompt: "Hello",
        env: {},
      }),
    ).rejects.toThrow(AINotConfiguredError);
  });
});
