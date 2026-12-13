import {
  embed,
  embedMany,
  type FinishReason,
  type FlexibleSchema,
  generateText,
  type LanguageModel,
  type LanguageModelUsage,
  type ModelMessage,
  Output,
} from "ai";
import { isAIConfigured } from "./config";
import { getEmbeddingModel, getLanguageModel } from "./models";
import type {
  AIEnv,
  AIModelTier,
  AIProviderName,
  AIProviderOptions,
} from "./types";

interface GenerateStructuredObjectBaseOptions<T> {
  schema: FlexibleSchema<T>;
  schemaName?: string;
  schemaDescription?: string;
  tier?: AIModelTier;
  model?: LanguageModel;
  instructions?: string;
  temperature?: number;
  maxOutputTokens?: number;
  maxRetries?: number;
  abortSignal?: AbortSignal;
  providerOptions?: AIProviderOptions;
  env?: AIEnv;
}

export type GenerateStructuredObjectOptions<T> =
  | (GenerateStructuredObjectBaseOptions<T> & {
      prompt: string;
      messages?: never;
    })
  | (GenerateStructuredObjectBaseOptions<T> & {
      messages: ModelMessage[];
      prompt?: never;
    });

export interface GenerateStructuredObjectResult<T> {
  readonly output: T;
  readonly usage: LanguageModelUsage;
  readonly finishReason: FinishReason;
}

/**
 * Generate a typed structured object using AI SDK v7 `generateText` + `Output.object`
 * (never the deprecated `generateObject`).
 */
export async function generateStructuredObject<T>(
  options: GenerateStructuredObjectOptions<T>,
): Promise<GenerateStructuredObjectResult<T>> {
  const {
    schema,
    schemaName,
    schemaDescription,
    tier = "default",
    model,
    instructions,
    temperature,
    maxOutputTokens,
    maxRetries,
    abortSignal,
    providerOptions,
    env,
  } = options;

  const resolvedModel = model ?? getLanguageModel(tier, env);
  const outputSpec = Output.object<T>({
    schema,
    ...(schemaName ? { name: schemaName } : {}),
    ...(schemaDescription ? { description: schemaDescription } : {}),
  });

  const commonParams = {
    model: resolvedModel,
    output: outputSpec,
    ...(instructions !== undefined ? { instructions } : {}),
    ...(temperature !== undefined ? { temperature } : {}),
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
    ...(maxRetries !== undefined ? { maxRetries } : {}),
    ...(abortSignal !== undefined ? { abortSignal } : {}),
    ...(providerOptions !== undefined ? { providerOptions } : {}),
  };

  const result =
    "messages" in options && options.messages !== undefined
      ? await generateText({
          ...commonParams,
          messages: options.messages,
        })
      : await generateText({
          ...commonParams,
          prompt: options.prompt,
        });

  return {
    output: result.output,
    usage: result.usage,
    finishReason: result.finishReason,
  };
}

export interface EmbedTextResult {
  readonly embedding: number[];
  readonly model: string;
  readonly provider: AIProviderName;
  readonly dimensions: number;
}

export interface EmbedTextsResult {
  readonly embeddings: number[][];
  readonly model: string;
  readonly provider: AIProviderName;
  readonly dimensions: number;
}

/**
 * Embed a single string using the active provider and configured vector dimensions.
 * Throws `AINotConfiguredError` if no AI provider is configured.
 */
export async function embedText(
  value: string,
  env: AIEnv = process.env,
): Promise<EmbedTextResult> {
  const embeddingConfig = getEmbeddingModel(env);
  const { embedding } = await embed({
    model: embeddingConfig.model,
    value,
    dimensions: embeddingConfig.dimensions,
    ...(embeddingConfig.providerOptions
      ? { providerOptions: embeddingConfig.providerOptions }
      : {}),
  });

  return {
    embedding,
    model: embeddingConfig.modelName,
    provider: embeddingConfig.provider,
    dimensions: embeddingConfig.dimensions,
  };
}

/**
 * Embed multiple strings in a batch using the active provider and configured vector dimensions.
 * Throws `AINotConfiguredError` if no AI provider is configured.
 */
export async function embedTexts(
  values: string[],
  env: AIEnv = process.env,
): Promise<EmbedTextsResult> {
  const embeddingConfig = getEmbeddingModel(env);
  if (values.length === 0) {
    return {
      embeddings: [],
      model: embeddingConfig.modelName,
      provider: embeddingConfig.provider,
      dimensions: embeddingConfig.dimensions,
    };
  }

  const { embeddings } = await embedMany({
    model: embeddingConfig.model,
    values,
    dimensions: embeddingConfig.dimensions,
    ...(embeddingConfig.providerOptions
      ? { providerOptions: embeddingConfig.providerOptions }
      : {}),
  });

  return {
    embeddings,
    model: embeddingConfig.modelName,
    provider: embeddingConfig.provider,
    dimensions: embeddingConfig.dimensions,
  };
}

/**
 * Safe variant of `embedText` that returns `null` when AI is not configured.
 */
export async function embedTextSafe(
  value: string,
  env: AIEnv = process.env,
): Promise<EmbedTextResult | null> {
  if (!isAIConfigured(env)) {
    return null;
  }

  return embedText(value, env);
}

/**
 * Safe variant of `embedTexts` that returns `null` when AI is not configured.
 */
export async function embedTextsSafe(
  values: string[],
  env: AIEnv = process.env,
): Promise<EmbedTextsResult | null> {
  if (!isAIConfigured(env)) {
    return null;
  }

  return embedTexts(values, env);
}
