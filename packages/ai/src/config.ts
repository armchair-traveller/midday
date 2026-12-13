import {
  AI_PROVIDER_REGISTRY,
  AUTO_DETECT_PROVIDERS,
  DEFAULT_EMBEDDING_DIMENSIONS,
  isSupportedAIProvider,
} from "./providers";
import type { AIConfig, AIEnv, AIProviderDefinition } from "./types";

const emittedWarnings = new Set<string>();

function warnOnce(key: string, message: string): void {
  if (emittedWarnings.has(key)) return;
  emittedWarnings.add(key);
  console.warn(message);
}

/**
 * Reset one-time warning deduplication state (intended for unit tests).
 */
export function resetAIWarningsForTesting(): void {
  emittedWarnings.clear();
}

function readTrimmed(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

function parseEmbeddingDimensions(raw: string | undefined): number {
  const trimmed = readTrimmed(raw);
  if (!trimmed) {
    return DEFAULT_EMBEDDING_DIMENSIONS;
  }

  if (!/^\d+$/.test(trimmed)) {
    warnOnce(
      `invalid-dimensions:${trimmed}`,
      `[ai] Invalid AI_EMBEDDING_DIMENSIONS="${trimmed}". Expected a positive integer; falling back to ${DEFAULT_EMBEDDING_DIMENSIONS}.`,
    );
    return DEFAULT_EMBEDDING_DIMENSIONS;
  }

  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    warnOnce(
      `invalid-dimensions:${trimmed}`,
      `[ai] Invalid AI_EMBEDDING_DIMENSIONS="${trimmed}". Expected a positive integer; falling back to ${DEFAULT_EMBEDDING_DIMENSIONS}.`,
    );
    return DEFAULT_EMBEDDING_DIMENSIONS;
  }

  return parsed;
}

export interface ResolvedAIConfigInternal {
  readonly config: AIConfig;
  readonly definition: AIProviderDefinition;
  readonly apiKey: string;
}

export function resolveAIConfigInternal(
  env: AIEnv = process.env,
): ResolvedAIConfigInternal | null {
  const explicitProviderRaw = readTrimmed(env.AI_PROVIDER)?.toLowerCase();
  let definition: AIProviderDefinition | null = null;
  let apiKey: string | undefined;

  if (explicitProviderRaw) {
    if (!isSupportedAIProvider(explicitProviderRaw)) {
      warnOnce(
        `unsupported-provider:${explicitProviderRaw}`,
        `[ai] Unsupported AI_PROVIDER="${explicitProviderRaw}". Supported providers: ${AUTO_DETECT_PROVIDERS.join(", ")}. AI features are disabled.`,
      );
      return null;
    }

    const explicitDef = AI_PROVIDER_REGISTRY[explicitProviderRaw];
    const explicitKey = readTrimmed(env[explicitDef.apiKeyEnvVar]);
    if (!explicitKey) {
      warnOnce(
        `missing-key:${explicitProviderRaw}`,
        `[ai] AI_PROVIDER="${explicitProviderRaw}" is set, but ${explicitDef.apiKeyEnvVar} is missing. AI features are disabled.`,
      );
      return null;
    }

    definition = explicitDef;
    apiKey = explicitKey;
  } else {
    for (const candidateName of AUTO_DETECT_PROVIDERS) {
      const candidateDef = AI_PROVIDER_REGISTRY[candidateName];
      const candidateKey = readTrimmed(env[candidateDef.apiKeyEnvVar]);
      if (candidateKey) {
        definition = candidateDef;
        apiKey = candidateKey;
        break;
      }
    }
  }

  if (!definition || !apiKey) {
    return null;
  }

  const model = readTrimmed(env.AI_MODEL) ?? definition.defaultModels.default;
  const fastModel =
    readTrimmed(env.AI_FAST_MODEL) ?? definition.defaultModels.fast;
  const embeddingModel =
    readTrimmed(env.AI_EMBEDDING_MODEL) ?? definition.defaultModels.embedding;
  const embeddingDimensions = parseEmbeddingDimensions(
    env.AI_EMBEDDING_DIMENSIONS,
  );

  return {
    config: {
      provider: definition.name,
      model,
      fastModel,
      embeddingModel,
      embeddingDimensions,
    },
    definition,
    apiKey,
  };
}

/**
 * Lazily inspect environment variables and return the resolved AI configuration,
 * or `null` when no valid provider/key combination is configured.
 * Never instantiates any SDK client or throws at boot.
 */
export function getAIConfig(env: AIEnv = process.env): AIConfig | null {
  return resolveAIConfigInternal(env)?.config ?? null;
}

/**
 * Returns `true` when an AI provider and its matching API key are configured.
 */
export function isAIConfigured(env: AIEnv = process.env): boolean {
  return resolveAIConfigInternal(env) !== null;
}
