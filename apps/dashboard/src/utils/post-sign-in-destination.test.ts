import { describe, expect, test } from "bun:test";
import { getPostSignInDestination } from "./post-sign-in-destination";

describe("post-sign-in destination", () => {
  test.each([
    "2026-04-19T23:59:59.999Z",
    "2026-04-20T00:00:00.000Z",
    "2026-08-09T00:00:00.000Z",
  ])("sends a teamless user created at %s to onboarding", (createdAt) => {
    expect(
      getPostSignInDestination({
        fullName: "New user",
        teamId: null,
        createdAt,
      }),
    ).toBe("onboarding");
  });

  test("sends a user with a completed profile and team to the dashboard", () => {
    expect(
      getPostSignInDestination({
        fullName: "Existing user",
        teamId: "team-id",
        createdAt: "2026-08-09T00:00:00.000Z",
      }),
    ).toBe("dashboard");
  });
});
