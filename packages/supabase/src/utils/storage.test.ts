import { describe, expect, test } from "bun:test";
import { remove } from "./storage";

describe("storage object names", () => {
  test("passes the raw canonical object name to remove", async () => {
    const removedPaths: string[][] = [];
    const client = {
      storage: {
        from(bucket: string) {
          expect(bucket).toBe("vault");

          return {
            remove(paths: string[]) {
              removedPaths.push(paths);
              return Promise.resolve({ data: [], error: null });
            },
          };
        },
      },
    };

    await remove(client, {
      bucket: "vault",
      path: ["team-id", "inbox", "Q3 100%.pdf"],
    });
    await remove(client, {
      bucket: "vault",
      path: ["team-id", "inbox", "receipt%20one.pdf"],
    });

    expect(removedPaths).toEqual([
      ["team-id/inbox/Q3 100%.pdf"],
      ["team-id/inbox/receipt%20one.pdf"],
    ]);
  });
});
