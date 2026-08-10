import { describe, expect, test } from "bun:test";
import { basename, resolve } from "node:path";

const sourceRoots = [
  resolve(import.meta.dir, ".."),
  resolve(import.meta.dir, "../../../website/src"),
];

const forbiddenShutdownFragments = [
  "new-user-gate",
  "new_user_cutoff",
  "isblockednewuser",
  "waitlist=1",
  "joining ramp",
  "joining-ramp",
  "not accepting new sign-ups",
  "winding midday down",
  "midday is shutting down",
  "sunsetbanner",
];

describe("self-hosted UI", () => {
  test("does not contain shutdown-only gating or messaging", async () => {
    const violations: string[] = [];
    const sourceGlob = new Bun.Glob("**/*.{ts,tsx,md,mdx}");

    for (const sourceRoot of sourceRoots) {
      for await (const file of sourceGlob.scan({
        absolute: true,
        cwd: sourceRoot,
      })) {
        if (basename(file) === "self-hosted-ui.test.ts") {
          continue;
        }

        const contents = (await Bun.file(file).text()).toLowerCase();

        for (const fragment of forbiddenShutdownFragments) {
          if (contents.includes(fragment)) {
            violations.push(`${file}: ${fragment}`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
