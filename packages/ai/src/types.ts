import type { EmbeddingModel, embed, LanguageModel, ToolSet } from "ai";

export type AIProviderName = "google" | "openai";

export type AIModelTier = "default" | "fast";

export type AIEnv = Record<string, string | undefined>;

export type AIProviderOptions = NonNullable<
  Parameters<typeof embed>[0]["providerOptions"]
>;

export interface AIConfig {
  readonly provider: AIProviderName;
  readonly model: string;
  readonly fastModel: string;
  readonly embeddingModel: string;
  readonly embeddingDimensions: number;
}

export interface EmbeddingModelConfig {
  readonly model: EmbeddingModel;
  readonly modelName: string;
  readonly provider: AIProviderName;
  readonly dimensions: number;
  readonly providerOptions: AIProviderOptions | undefined;
}

export interface WebSearchToolOptions {
  readonly country?: string | null;
  readonly timezone?: string | null;
}

export interface AIProviderDefinition {
  readonly name: AIProviderName;
  readonly apiKeyEnvVar: string;
  readonly defaultModels: {
    readonly default: string;
    readonly fast: string;
    readonly embedding: string;
  };
  createLanguageModel(apiKey: string, modelId: string): LanguageModel;
  createEmbeddingModel(apiKey: string, modelId: string): EmbeddingModel;
  getEmbeddingProviderOptions(): AIProviderOptions | undefined;
  createWebSearchTools(apiKey: string, options?: WebSearchToolOptions): ToolSet;
}
