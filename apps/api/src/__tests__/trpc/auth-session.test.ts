import { describe, expect, test } from "bun:test";
import { extractSession } from "../../utils/session-claims";

describe("JWT session identity", () => {
  test("uses the signed top-level email instead of user-writable metadata", () => {
    const session = extractSession({
      sub: "user-id",
      email: "verified@example.com",
      user_metadata: {
        email: "invited-owner@example.com",
        full_name: "Display Name",
      },
    });

    expect(session.user.email).toBe("verified@example.com");
    expect(session.user.full_name).toBe("Display Name");
  });

  test("fails closed when the signed email claim is absent", () => {
    const session = extractSession({
      sub: "user-id",
      user_metadata: { email: "invited-owner@example.com" },
    });

    expect(session.user.email).toBeUndefined();
  });
});
