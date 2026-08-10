import { describe, expect, test } from "bun:test";
import { type Database, getPrimaryDb } from "../client";

describe("getPrimaryDb", () => {
  test("returns an already-primary adapter when replica routing is absent", () => {
    const database = { marker: "worker-primary" } as unknown as Database;

    expect(getPrimaryDb(database)).toBe(database);
  });

  test("pins replica-aware adapters to their primary database", () => {
    const primary = { marker: "primary" } as unknown as Database;
    const database = {
      usePrimaryOnly: () => primary,
    } as unknown as Database;

    expect(getPrimaryDb(database)).toBe(primary);
  });
});
