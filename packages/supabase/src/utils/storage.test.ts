import { describe, expect, test } from "bun:test";
import { remove, upload } from "./storage";

describe("storage object names", () => {
  test("allows immutable uploads without changing the shared default", async () => {
    const uploadOptions: Array<{ upsert: boolean; cacheControl: string }> = [];
    const client = {
      storage: {
        from() {
          return {
            upload(
              _path: string,
              _file: File,
              options: { upsert: boolean; cacheControl: string },
            ) {
              uploadOptions.push(options);
              return Promise.resolve({ error: null });
            },
            getPublicUrl(path: string) {
              return { data: { publicUrl: `http://localhost/${path}` } };
            },
          };
        },
      },
    };
    const file = new File(["date,amount"], "transactions.csv");

    await upload(client, {
      bucket: "vault",
      path: ["team-id", "imports", "first.csv"],
      file,
    });
    await upload(client, {
      bucket: "vault",
      path: ["team-id", "imports", "second.csv"],
      file,
      upsert: false,
    });

    expect(uploadOptions).toEqual([
      { upsert: true, cacheControl: "3600" },
      { upsert: false, cacheControl: "3600" },
    ]);
  });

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
