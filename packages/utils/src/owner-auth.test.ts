import { describe, expect, test } from "bun:test";
import {
  getAllowedOwnerEmails,
  isAllowedOwnerEmail,
  isOwnerAllowlistConfigured,
} from "./owner-auth";

describe("owner-auth fail-closed allowlist", () => {
  test("fails closed when neither ALLOWED_OWNER_EMAILS nor OWNER_EMAIL is set", () => {
    const env = {};
    expect(getAllowedOwnerEmails(env)).toEqual([]);
    expect(isOwnerAllowlistConfigured(env)).toBe(false);
    expect(isAllowedOwnerEmail("owner@example.com", env)).toBe(false);
  });

  test("fails closed when env vars are empty, whitespace, or wildcard", () => {
    expect(isOwnerAllowlistConfigured({ ALLOWED_OWNER_EMAILS: "" })).toBe(
      false,
    );
    expect(isOwnerAllowlistConfigured({ ALLOWED_OWNER_EMAILS: " , , " })).toBe(
      false,
    );
    expect(isOwnerAllowlistConfigured({ ALLOWED_OWNER_EMAILS: "*" })).toBe(
      false,
    );
    expect(
      isAllowedOwnerEmail("anyone@example.com", { ALLOWED_OWNER_EMAILS: "*" }),
    ).toBe(false);
    expect(isOwnerAllowlistConfigured({ OWNER_EMAIL: "   " })).toBe(false);
  });

  test("supports single OWNER_EMAIL with normalization", () => {
    const env = { OWNER_EMAIL: "  Owner@Example.COM  " };
    expect(getAllowedOwnerEmails(env)).toEqual(["owner@example.com"]);
    expect(isOwnerAllowlistConfigured(env)).toBe(true);
    expect(isAllowedOwnerEmail("owner@example.com", env)).toBe(true);
    expect(isAllowedOwnerEmail("  OWNER@example.com ", env)).toBe(true);
    expect(isAllowedOwnerEmail("other@example.com", env)).toBe(false);
  });

  test("supports comma-separated ALLOWED_OWNER_EMAILS with deduplication", () => {
    const env = {
      ALLOWED_OWNER_EMAILS:
        " Alice@Example.com, bob@example.com , alice@example.com, ",
    };

    expect(getAllowedOwnerEmails(env)).toEqual([
      "alice@example.com",
      "bob@example.com",
    ]);
    expect(isOwnerAllowlistConfigured(env)).toBe(true);
    expect(isAllowedOwnerEmail("ALICE@EXAMPLE.COM", env)).toBe(true);
    expect(isAllowedOwnerEmail("bob@example.com", env)).toBe(true);
    expect(isAllowedOwnerEmail("charlie@example.com", env)).toBe(false);
  });

  test("prefers ALLOWED_OWNER_EMAILS over OWNER_EMAIL when both are set", () => {
    const env = {
      ALLOWED_OWNER_EMAILS: "primary@example.com",
      OWNER_EMAIL: "fallback@example.com",
    };

    expect(getAllowedOwnerEmails(env)).toEqual(["primary@example.com"]);
    expect(isAllowedOwnerEmail("primary@example.com", env)).toBe(true);
    expect(isAllowedOwnerEmail("fallback@example.com", env)).toBe(false);
  });

  test("falls back to OWNER_EMAIL if ALLOWED_OWNER_EMAILS is blank", () => {
    const env = {
      ALLOWED_OWNER_EMAILS: "   ",
      OWNER_EMAIL: "owner@example.com",
    };

    expect(getAllowedOwnerEmails(env)).toEqual(["owner@example.com"]);
    expect(isAllowedOwnerEmail("owner@example.com", env)).toBe(true);
  });

  test("rejects null, undefined, and empty candidate emails", () => {
    const env = { OWNER_EMAIL: "owner@example.com" };
    expect(isAllowedOwnerEmail(null, env)).toBe(false);
    expect(isAllowedOwnerEmail(undefined, env)).toBe(false);
    expect(isAllowedOwnerEmail("", env)).toBe(false);
    expect(isAllowedOwnerEmail("   ", env)).toBe(false);
  });
});
