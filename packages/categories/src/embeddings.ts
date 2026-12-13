import { embedTextSafe, embedTextsSafe } from "@midday/ai";

export interface CategoryEmbeddingResult {
  embedding: number[];
  model: string;
}

export interface CategoryEmbeddingsResult {
  embeddings: number[][];
  model: string;
}

/**
 * Generate a single embedding for a category name.
 * Returns `null` cleanly when no AI provider/key is configured.
 */
export async function generateCategoryEmbedding(
  categoryName: string,
): Promise<CategoryEmbeddingResult | null> {
  const result = await embedTextSafe(categoryName);
  if (!result) {
    return null;
  }

  return {
    embedding: result.embedding,
    model: result.model,
  };
}

/**
 * Generate embeddings for multiple category names.
 * Returns `null` cleanly when no AI provider/key is configured.
 */
export async function generateCategoryEmbeddings(
  categoryNames: string[],
): Promise<CategoryEmbeddingsResult | null> {
  const result = await embedTextsSafe(categoryNames);
  if (!result) {
    return null;
  }

  return {
    embeddings: result.embeddings,
    model: result.model,
  };
}

/**
 * Category Embedding Service
 * Provides a consistent interface for generating category embeddings
 */
export class CategoryEmbeddings {
  /**
   * Generate embedding for a single category
   */
  public async embed(
    categoryName: string,
  ): Promise<CategoryEmbeddingResult | null> {
    return generateCategoryEmbedding(categoryName);
  }

  /**
   * Generate embeddings for multiple categories
   */
  public async embedMany(
    categoryNames: string[],
  ): Promise<CategoryEmbeddingsResult | null> {
    return generateCategoryEmbeddings(categoryNames);
  }
}
