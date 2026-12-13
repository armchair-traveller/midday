import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";
import type { ToolSet } from "ai";
import type {
  AIProviderDefinition,
  AIProviderName,
  WebSearchToolOptions,
} from "./types";

/**
 * Default embedding vector dimensions matching `vector(768)` in `@midday/db`.
 */
export const DEFAULT_EMBEDDING_DIMENSIONS = 768;

/**
 * Auto-detection precedence when `AI_PROVIDER` is not explicitly set.
 */
export const AUTO_DETECT_PROVIDERS: readonly AIProviderName[] = [
  "google",
  "openai",
];

/**
 * Extensible provider registry map.
 * Adding another provider (e.g. "anthropic") requires adding a single entry here
 * and extending `AIProviderName`.
 */
export const AI_PROVIDER_REGISTRY: Readonly<
  Record<AIProviderName, AIProviderDefinition>
> = {
  google: {
    name: "google",
    apiKeyEnvVar: "GOOGLE_GENERATIVE_AI_API_KEY",
    defaultModels: {
      default: "gemini-3-flash-preview",
      fast: "gemini-3.1-flash-lite",
      embedding: "gemini-embedding-001",
    },
    createLanguageModel(apiKey, modelId) {
      const google = createGoogleGenerativeAI({ apiKey });
      return google(modelId);
    },
    createEmbeddingModel(apiKey, modelId) {
      const google = createGoogleGenerativeAI({ apiKey });
      return google.embeddingModel(modelId);
    },
    getEmbeddingProviderOptions(dimensions) {
      return {
        google: {
          outputDimensionality: dimensions,
          taskType: "SEMANTIC_SIMILARITY",
        },
      };
    },
    createWebSearchTools(apiKey): ToolSet {
      const google = createGoogleGenerativeAI({ apiKey });
      return {
        google_search: google.tools.googleSearch({}),
      };
    },
  },
  openai: {
    name: "openai",
    apiKeyEnvVar: "OPENAI_API_KEY",
    defaultModels: {
      default: "gpt-5.4-mini",
      fast: "gpt-5.4-mini",
      embedding: "text-embedding-3-small",
    },
    createLanguageModel(apiKey, modelId) {
      const openai = createOpenAI({ apiKey });
      return openai(modelId);
    },
    createEmbeddingModel(apiKey, modelId) {
      const openai = createOpenAI({ apiKey });
      return openai.embeddingModel(modelId);
    },
    getEmbeddingProviderOptions(dimensions) {
      return {
        openai: {
          dimensions,
        },
      };
    },
    createWebSearchTools(apiKey, options?: WebSearchToolOptions): ToolSet {
      const openai = createOpenAI({ apiKey });
      const country = options?.country?.trim() || undefined;
      const timezone = options?.timezone?.trim() || undefined;
      const hasLocation = Boolean(country || timezone);

      return {
        web_search: openai.tools.webSearch({
          searchContextSize: "medium",
          ...(hasLocation
            ? {
                userLocation: {
                  type: "approximate" as const,
                  ...(country ? { country } : {}),
                  ...(timezone ? { timezone } : {}),
                },
              }
            : {}),
        }),
      };
    },
  },
};

export function isSupportedAIProvider(value: string): value is AIProviderName {
  return Object.hasOwn(AI_PROVIDER_REGISTRY, value);
}
