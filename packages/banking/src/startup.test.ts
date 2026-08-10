import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const bankingEntry = pathToFileURL(resolve(__dirname, "index.ts")).href;
const credentialNames = [
  "PLAID_CLIENT_ID",
  "PLAID_SECRET",
  "GOCARDLESS_SECRET_ID",
  "GOCARDLESS_SECRET_KEY",
  "ENABLEBANKING_APPLICATION_ID",
  "ENABLE_BANKING_KEY_CONTENT",
  "ENABLEBANKING_REDIRECT_URL",
  "TELLER_CERT_BASE64",
  "TELLER_KEY_BASE64",
  "R2_ENDPOINT",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "R2_BUCKET_NAME",
  "LOGO_DEV_TOKEN",
];

function importBanking(flag: "true" | "false") {
  const env: Record<string, string | undefined> = {
    ...process.env,
    MIDDAY_BANKING_ENABLED: flag,
  };

  for (const name of credentialNames) {
    env[name] = "";
  }

  return Bun.spawnSync({
    cmd: [
      process.execPath,
      "--eval",
      `await import(${JSON.stringify(bankingEntry)});`,
    ],
    env,
    stdout: "pipe",
    stderr: "pipe",
  });
}

test("banking package startup imports are credential-free when disabled", () => {
  const result = importBanking("false");

  expect(result.success).toBe(true);
});

test("banking package startup imports remain strict when enabled", () => {
  const result = importBanking("true");

  expect(result.success).toBe(false);
  expect(result.stderr.toString()).toContain("Invalid environment variables");
});
