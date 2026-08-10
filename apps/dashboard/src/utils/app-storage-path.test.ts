import { describe, expect, test } from "bun:test";
import { buildAppAssetStoragePath } from "./app-storage-path";

describe("buildAppAssetStoragePath", () => {
  const teamId = "00000000-0000-4000-8000-000000000001";

  test("prefixes app assets with the authorized team", () => {
    expect(buildAppAssetStoragePath(teamId, "logos", "logo.png")).toEqual([
      teamId,
      "logos",
      "logo.png",
    ]);
    expect(
      buildAppAssetStoragePath(teamId, "screenshots", "screen.webp"),
    ).toEqual([teamId, "screenshots", "screen.webp"]);
  });

  test("rejects traversal in a generated asset path", () => {
    expect(() =>
      buildAppAssetStoragePath(teamId, "logos", "../logo.png"),
    ).toThrow("unsafe segment");
  });
});
