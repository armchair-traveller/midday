import { describe, expect, test } from "bun:test";
import { convertToModelMessages, type ModelMessage, type UIMessage } from "ai";
import {
  decodeDataUrl,
  formatChatStreamError,
  MAX_CHAT_ATTACHMENT_BYTES,
  prepareModelMessageAttachments,
} from "../chat/utils";

function makeBase64DataUrl(mediaType: string, bytes: Uint8Array): string {
  return `data:${mediaType};base64,${Buffer.from(bytes).toString("base64")}`;
}

describe("chat utils: decodeDataUrl", () => {
  test("decodes valid PNG and PDF base64 data URLs", () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);
    const pngUrl = new URL(makeBase64DataUrl("image/png", pngBytes));

    const decodedPng = decodeDataUrl(pngUrl);
    expect(decodedPng).not.toBeNull();
    expect(decodedPng?.mediaType).toBe("image/png");
    expect(Array.from(decodedPng!.data)).toEqual(Array.from(pngBytes));

    const pdfBytes = new TextEncoder().encode("%PDF-1.7\n");
    const decodedPdf = decodeDataUrl(
      makeBase64DataUrl("application/pdf", pdfBytes),
    );
    expect(decodedPdf).not.toBeNull();
    expect(decodedPdf?.mediaType).toBe("application/pdf");
    expect(new TextDecoder().decode(decodedPdf!.data)).toBe("%PDF-1.7\n");
  });

  test("normalizes image/jpg media type to image/jpeg", () => {
    const decoded = decodeDataUrl(
      makeBase64DataUrl("IMAGE/JPG", new Uint8Array([0xff, 0xd8, 0xff])),
    );
    expect(decoded?.mediaType).toBe("image/jpeg");
  });

  test("returns null for non-data URLs, malformed base64, and oversized payloads", () => {
    expect(decodeDataUrl(new URL("https://example.com/a.png"))).toBeNull();
    expect(decodeDataUrl("data:image/png,not-base64")).toBeNull();
    expect(decodeDataUrl("data:image/png;base64,!!!invalid!!!")).toBeNull();
    expect(decodeDataUrl("data:image/png;base64,")).toBeNull();

    const oversized = new Uint8Array(MAX_CHAT_ATTACHMENT_BYTES + 1);
    expect(
      decodeDataUrl(makeBase64DataUrl("application/pdf", oversized)),
    ).toBeNull();
  });
});

describe("chat utils: prepareModelMessageAttachments", () => {
  test("converts AI SDK v7 FileUIPart data URLs into canonical inline FileParts for images and PDFs", async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const pdfBytes = new TextEncoder().encode("%PDF-1.4\nhello");

    const uiMessages: UIMessage[] = [
      {
        id: "msg-1",
        role: "user",
        parts: [
          { type: "text", text: "Analyze this receipt and invoice" },
          {
            type: "file",
            mediaType: "image/png",
            filename: "receipt.png",
            url: makeBase64DataUrl("image/png", pngBytes),
          },
          {
            type: "file",
            mediaType: "application/pdf",
            filename: "invoice.pdf",
            url: makeBase64DataUrl("application/pdf", pdfBytes),
          },
        ],
      },
    ];

    const modelMessages = await convertToModelMessages(uiMessages);
    const summary = prepareModelMessageAttachments(modelMessages);

    expect(summary).toEqual({
      attachedCount: 2,
      omittedCount: 0,
      omittedReasons: [],
    });

    const userMsg = modelMessages[0];
    expect(userMsg?.role).toBe("user");
    expect(Array.isArray(userMsg?.content)).toBe(true);
    if (userMsg?.role !== "user" || !Array.isArray(userMsg.content)) {
      throw new Error("Expected user array content");
    }

    expect(userMsg.content).toHaveLength(3);
    expect(userMsg.content[0]).toEqual({
      type: "text",
      text: "Analyze this receipt and invoice",
    });

    const imageFilePart = userMsg.content[1];
    expect(imageFilePart?.type).toBe("file");
    if (imageFilePart?.type === "file") {
      expect(imageFilePart.mediaType).toBe("image/png");
      expect(imageFilePart.filename).toBe("receipt.png");
      expect(imageFilePart.data).toBeInstanceOf(Uint8Array);
      expect(Array.from(imageFilePart.data as Uint8Array)).toEqual(
        Array.from(pngBytes),
      );
    }

    const pdfFilePart = userMsg.content[2];
    expect(pdfFilePart?.type).toBe("file");
    if (pdfFilePart?.type === "file") {
      expect(pdfFilePart.mediaType).toBe("application/pdf");
      expect(pdfFilePart.filename).toBe("invoice.pdf");
      expect(pdfFilePart.data).toBeInstanceOf(Uint8Array);
      expect(new TextDecoder().decode(pdfFilePart.data as Uint8Array)).toBe(
        "%PDF-1.4\nhello",
      );
    }
  });

  test("converts legacy ImagePart with data URL into canonical FilePart", () => {
    const webpBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
    const messages: ModelMessage[] = [
      {
        role: "user",
        content: [
          {
            type: "image",
            image: new URL(makeBase64DataUrl("image/webp", webpBytes)),
          },
        ],
      },
    ];

    const summary = prepareModelMessageAttachments(messages);
    expect(summary.attachedCount).toBe(1);
    expect(summary.omittedCount).toBe(0);

    const content = messages[0]?.content;
    expect(Array.isArray(content)).toBe(true);
    if (!Array.isArray(content)) throw new Error("Expected array content");
    expect(content[0]).toEqual({
      type: "file",
      mediaType: "image/webp",
      data: webpBytes,
    });
  });

  test("omits unsupported MIME types and spoofed headers with a clean note", async () => {
    const svgBytes = new TextEncoder().encode("<svg></svg>");
    const htmlBytes = new TextEncoder().encode("<html></html>");

    const uiMessages: UIMessage[] = [
      {
        id: "msg-unsupported",
        role: "user",
        parts: [
          { type: "text", text: "Check these files" },
          {
            type: "file",
            mediaType: "image/svg+xml",
            filename: "logo.svg",
            url: makeBase64DataUrl("image/svg+xml", svgBytes),
          },
          {
            type: "file",
            mediaType: "image/png",
            filename: "spoofed.png",
            url: makeBase64DataUrl("text/html", htmlBytes),
          },
        ],
      },
    ];

    const modelMessages = await convertToModelMessages(uiMessages);
    const summary = prepareModelMessageAttachments(modelMessages);

    expect(summary.attachedCount).toBe(0);
    expect(summary.omittedCount).toBe(2);

    const content = modelMessages[0]?.content;
    if (!Array.isArray(content)) throw new Error("Expected array content");
    expect(content.every((p) => p.type === "text")).toBe(true);
    expect(content[1]).toMatchObject({
      type: "text",
      text: expect.stringContaining('"logo.svg" omitted'),
    });
    expect(content[2]).toMatchObject({
      type: "text",
      text: expect.stringContaining('"spoofed.png" omitted'),
    });
  });

  test("blocks external HTTP/HTTPS file URLs to prevent SSRF", async () => {
    const uiMessages: UIMessage[] = [
      {
        id: "msg-ssrf",
        role: "user",
        parts: [
          {
            type: "file",
            mediaType: "image/png",
            filename: "remote.png",
            url: "http://169.254.169.254/latest/meta-data/",
          },
        ],
      },
    ];

    const modelMessages = await convertToModelMessages(uiMessages);
    const summary = prepareModelMessageAttachments(modelMessages);

    expect(summary.attachedCount).toBe(0);
    expect(summary.omittedCount).toBe(1);
    const content = modelMessages[0]?.content;
    if (!Array.isArray(content)) throw new Error("Expected array content");
    expect(content[0]).toMatchObject({
      type: "text",
      text: expect.stringContaining("external file URLs are not supported"),
    });
  });

  test("enforces 3 MB per-file and per-message cumulative size caps", async () => {
    const twoMb = new Uint8Array(2 * 1024 * 1024);
    const overThreeMb = new Uint8Array(MAX_CHAT_ATTACHMENT_BYTES + 1);

    const uiMessages: UIMessage[] = [
      {
        id: "msg-size",
        role: "user",
        parts: [
          {
            type: "file",
            mediaType: "image/jpeg",
            filename: "too-big.jpg",
            url: makeBase64DataUrl("image/jpeg", overThreeMb),
          },
          {
            type: "file",
            mediaType: "application/pdf",
            filename: "first-2mb.pdf",
            url: makeBase64DataUrl("application/pdf", twoMb),
          },
          {
            type: "file",
            mediaType: "application/pdf",
            filename: "second-2mb.pdf",
            url: makeBase64DataUrl("application/pdf", twoMb),
          },
        ],
      },
    ];

    const modelMessages = await convertToModelMessages(uiMessages);
    const summary = prepareModelMessageAttachments(modelMessages);

    expect(summary.attachedCount).toBe(1);
    expect(summary.omittedCount).toBe(2);

    const content = modelMessages[0]?.content;
    if (!Array.isArray(content)) throw new Error("Expected array content");
    expect(content[0]).toMatchObject({
      type: "text",
      text: expect.stringContaining("exceeds the 3 MB attachment size limit"),
    });
    expect(content[1]?.type).toBe("file");
    expect(content[2]).toMatchObject({
      type: "text",
      text: expect.stringContaining("3 MB total attachment limit"),
    });
  });
});

describe("chat utils: formatChatStreamError", () => {
  test("maps status codes to safe user messages and redacts secrets from logs", () => {
    const authErr = Object.assign(
      new Error(
        "Invalid API key AIzaSySecretKey1234567890 for Bearer tok.abc.def",
      ),
      { statusCode: 401 },
    );
    const formattedAuth = formatChatStreamError(authErr);
    expect(formattedAuth.safeMessage).toContain("API key configuration");
    expect(formattedAuth.logContext.statusCode).toBe(401);
    expect(String(formattedAuth.logContext.errorMessage)).not.toContain(
      "AIzaSySecretKey1234567890",
    );
    expect(String(formattedAuth.logContext.errorMessage)).not.toContain(
      "tok.abc.def",
    );

    const rateLimitErr = Object.assign(new Error("RESOURCE_EXHAUSTED"), {
      statusCode: 429,
    });
    expect(formatChatStreamError(rateLimitErr).safeMessage).toContain(
      "rate-limited",
    );

    const payloadErr = Object.assign(new Error("Request entity too large"), {
      statusCode: 413,
    });
    expect(formatChatStreamError(payloadErr).safeMessage).toContain(
      "too large",
    );

    const serverErr = Object.assign(new Error("Upstream 503 unavailable"), {
      statusCode: 503,
    });
    expect(formatChatStreamError(serverErr).safeMessage).toContain(
      "temporarily unavailable",
    );
  });
});
