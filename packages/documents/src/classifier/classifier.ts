import { generateStructuredObject, isAIConfigured } from "@midday/ai";
import type { z } from "zod/v4";
import { documentClassifierPrompt, imageClassifierPrompt } from "../prompt";
import { documentClassifierSchema, imageClassifierSchema } from "../schema";
import type {
  DocumentClassifierImageRequest,
  DocumentClassifierRequest,
} from "../types";

export type DocumentClassificationResult = z.infer<
  typeof documentClassifierSchema
>;
export type ImageClassificationResult = z.infer<typeof imageClassifierSchema>;

export class DocumentClassifier {
  async #processDocument({
    content,
  }: DocumentClassifierRequest): Promise<DocumentClassificationResult | null> {
    if (!isAIConfigured()) {
      return null;
    }

    const { output } = await generateStructuredObject({
      tier: "fast",
      schema: documentClassifierSchema,
      temperature: 0.1,
      messages: [
        {
          role: "system",
          content: documentClassifierPrompt,
        },
        {
          role: "user",
          content,
        },
      ],
    });

    if (!output.title) {
      const retryPrompt = `${documentClassifierPrompt}

CRITICAL: The previous attempt returned a null title, which is not acceptable. You MUST provide a title. Even if the document is unclear, construct a descriptive title from available information. Examples of acceptable titles even for unclear documents:
- "Business Document - [Date if available]"
- "Invoice from [Company Name if visible]"
- "Receipt from [Store Name if visible]"
- "Contract Document - [Date if available]"
Never return null for the title field.`;

      const { output: retryOutput } = await generateStructuredObject({
        tier: "fast",
        schema: documentClassifierSchema,
        temperature: 0.1,
        messages: [
          {
            role: "system",
            content: retryPrompt,
          },
          {
            role: "user",
            content,
          },
        ],
      });

      return retryOutput;
    }

    return output;
  }

  async #processImage(
    request: DocumentClassifierImageRequest,
  ): Promise<ImageClassificationResult | null> {
    if (!isAIConfigured()) {
      return null;
    }

    const { output } = await generateStructuredObject({
      tier: "fast",
      schema: imageClassifierSchema,
      temperature: 0.1,
      messages: [
        {
          role: "system",
          content: imageClassifierPrompt,
        },
        {
          role: "user",
          content: [
            {
              type: "image",
              image: request.content,
            },
          ],
        },
      ],
    });

    if (!output.title) {
      const retryPrompt = `${imageClassifierPrompt}

CRITICAL: The previous attempt returned a null title, which is not acceptable. You MUST provide a title. Even if the image is unclear, construct a descriptive title from visible information. Use OCR to extract text if needed. Examples of acceptable titles even for unclear images:
- "Receipt from [Store Name if visible] - [Date if visible]"
- "Invoice from [Company Name if visible]"
- "Business Document Image - [Date if visible]"
- "Product Photo - [Product Name if visible]"
Never return null for the title field.`;

      const { output: retryOutput } = await generateStructuredObject({
        tier: "fast",
        schema: imageClassifierSchema,
        temperature: 0.1,
        messages: [
          {
            role: "system",
            content: retryPrompt,
          },
          {
            role: "user",
            content: [
              {
                type: "image",
                image: request.content,
              },
            ],
          },
        ],
      });

      return retryOutput;
    }

    return output;
  }

  public async classifyDocument(
    request: DocumentClassifierRequest,
  ): Promise<DocumentClassificationResult | null> {
    return this.#processDocument(request);
  }

  public async classifyImage(
    request: DocumentClassifierImageRequest,
  ): Promise<ImageClassificationResult | null> {
    return this.#processImage(request);
  }
}
