import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  CategoryEmbeddings,
  generateCategoryEmbedding,
  generateCategoryEmbeddings,
} from "./embeddings";

const AI_ENV_KEYS = [
  "AI_PROVIDER",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "OPENAI_API_KEY",
  "AI_MODEL",
  "AI_FAST_MODEL",
  "AI_EMBEDDING_MODEL",
  "AI_EMBEDDING_DIMENSIONS",
] as const;

describe("@midday/categories embeddings", () => {
  const savedEnv: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of AI_ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const key of AI_ENV_KEYS) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
  });

  test("returns null cleanly when no AI key is configured", async () => {
    expect(await generateCategoryEmbedding("Software")).toBeNull();
    expect(await generateCategoryEmbeddings(["Software", "Travel"])).toBeNull();

    const service = new CategoryEmbeddings();
    expect(await service.embed("Office Supplies")).toBeNull();
    expect(await service.embedMany(["Office Supplies", "Meals"])).toBeNull();
  });
});
