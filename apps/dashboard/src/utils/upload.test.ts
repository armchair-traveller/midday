import { describe, expect, test } from "bun:test";
import { buildResumableObjectName, getResumableUploadEndpoint } from "./upload";

describe("getResumableUploadEndpoint", () => {
  test("uses a managed Supabase project URL", () => {
    expect(getResumableUploadEndpoint("https://project.supabase.co")).toBe(
      "https://project.supabase.co/storage/v1/upload/resumable",
    );
  });

  test("uses a self-hosted URL and removes trailing slashes", () => {
    expect(getResumableUploadEndpoint("http://localhost:54321///")).toBe(
      "http://localhost:54321/storage/v1/upload/resumable",
    );
  });
});

describe("buildResumableObjectName", () => {
  const teamId = "00000000-0000-4000-8000-000000000001";

  test("builds a validated team-scoped object name", () => {
    expect(buildResumableObjectName([teamId, "inbox"], "receipt.pdf")).toBe(
      `${teamId}/inbox/receipt.pdf`,
    );
  });

  test("rejects encoded traversal without decoding the object name", () => {
    expect(() =>
      buildResumableObjectName([teamId, "inbox"], "%252e%252e"),
    ).toThrow("unsafe segment");
  });

  test("rejects a missing or undefined team root", () => {
    expect(() => buildResumableObjectName([], "receipt.pdf")).toThrow(
      "must start with a team",
    );
    expect(() =>
      buildResumableObjectName(
        [undefined as unknown as string, "inbox"],
        "receipt.pdf",
      ),
    ).toThrow("must start with a team");
  });
});
