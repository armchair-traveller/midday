import { embedTextSafe, embedTextsSafe } from "@midday/ai";

export class Embed {
  public async embedMany(content: string[]): Promise<{
    embeddings: number[][];
    model: string;
  } | null> {
    const result = await embedTextsSafe(content);
    if (!result) {
      return null;
    }

    return {
      embeddings: result.embeddings,
      model: result.model,
    };
  }

  public async embed(content: string): Promise<{
    embedding: number[];
    model: string;
  } | null> {
    const result = await embedTextSafe(content);
    if (!result) {
      return null;
    }

    return {
      embedding: result.embedding,
      model: result.model,
    };
  }
}
