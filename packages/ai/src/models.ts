import type { LanguageModel, ToolSet } from "ai";
import { resolveAIConfigInternal } from "./config";
import { AINotConfiguredError } from "./errors";
import type {
  AIEnv,
  AIModelTier,
  EmbeddingModelConfig,
  WebSearchToolOptions,
} from "./types";

/**
 * Return a configured AI SDK v6 `LanguageModel` for the requested tier.
 * Throws `AINotConfiguredError` if no AI provider/key is configured.
 */
export function getLanguageModel(
  tier: AIModelTier = "default",
  env: AIEnv = process.env,
): LanguageModel {
  const resolved = resolveAIConfigInternal(env);
  if (!resolved) {
    throw new AINotConfiguredError();
  }

  const modelId =
    tier === "fast" ? resolved.config.fastModel : resolved.config.model;

  return resolved.definition.createLanguageModel(resolved.apiKey, modelId);
}

/**
 * Return the active embedding model and provider options (enforcing configured
 * vector dimensions — 768 by default — across providers).
 * Throws `AINotConfiguredError` if no AI provider/key is configured.
 */
export function getEmbeddingModel(
  env: AIEnv = process.env,
): EmbeddingModelConfig {
  const resolved = resolveAIConfigInternal(env);
  if (!resolved) {
    throw new AINotConfiguredError();
  }

  const { embeddingModel, embeddingDimensions, provider } = resolved.config;

  return {
    model: resolved.definition.createEmbeddingModel(
      resolved.apiKey,
      embeddingModel,
    ),
    modelName: embeddingModel,
    provider,
    dimensions: embeddingDimensions,
    providerOptions:
      resolved.definition.getEmbeddingProviderOptions(embeddingDimensions),
  };
}

/**
 * Return the provider-appropriate built-in web search tool map,
 * or `{}` when no AI provider is configured.
 */
export function getWebSearchTool(
  options?: WebSearchToolOptions,
  env: AIEnv = process.env,
): ToolSet {
  const resolved = resolveAIConfigInternal(env);
  if (!resolved) {
    return {};
  }

  return resolved.definition.createWebSearchTools(resolved.apiKey, options);
}
