import { beforeAll, beforeEach, describe, expect, it } from "bun:test";
import crypto from "node:crypto";
import { SignJWT } from "jose";
import { decrypt, encrypt, generateFileKey, verifyFileKey } from "./index";

describe("Encryption/Decryption", () => {
  const plaintext = "This is a secret message.";
  const emptyPlaintext = "";
  let validKey: string;

  beforeAll(() => {
    // Generate a valid 32-byte key for testing
    validKey = crypto.randomBytes(32).toString("hex");
  });

  beforeEach(() => {
    // Set the environment variable before each test
    process.env.MIDDAY_ENCRYPTION_KEY = validKey;
  });

  it("should encrypt and decrypt a string successfully", () => {
    const encrypted = encrypt(plaintext);
    expect(typeof encrypted).toBe("string");
    // Basic check for base64 format
    expect(Buffer.from(encrypted, "base64").toString("base64")).toBe(encrypted);

    const decrypted = decrypt(encrypted);
    expect(decrypted).toBe(plaintext);
  });

  it("should encrypt and decrypt an empty string successfully", () => {
    const encrypted = encrypt(emptyPlaintext);
    expect(typeof encrypted).toBe("string");
    expect(Buffer.from(encrypted, "base64").toString("base64")).toBe(encrypted);

    const decrypted = decrypt(encrypted);
    expect(decrypted).toBe(emptyPlaintext);
  });
});

describe("File keys", () => {
  const teamId = "11111111-1111-4111-8111-111111111111";
  const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const secret = "file-key-test-secret";

  beforeEach(() => {
    process.env.FILE_KEY_SECRET = secret;
  });

  it("round trips the bound team and user IDs", async () => {
    const token = await generateFileKey(teamId, userId);

    await expect(verifyFileKey(token)).resolves.toEqual({ teamId, userId });
  });

  it("rejects legacy team-only keys without a user subject", async () => {
    const token = await new SignJWT({ teamId })
      .setProtectedHeader({ alg: "HS256" })
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(secret));

    await expect(verifyFileKey(token)).resolves.toBeNull();
  });

  it("rejects expired keys", async () => {
    const token = await new SignJWT({ teamId })
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(userId)
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(new TextEncoder().encode(secret));

    await expect(verifyFileKey(token)).resolves.toBeNull();
  });
});
