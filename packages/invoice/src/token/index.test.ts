import { afterEach, describe, expect, it } from "bun:test";
import { generateToken, getInvoiceJwtSecret, verify } from "./index";

const ORIGINAL_SECRET = process.env.INVOICE_JWT_SECRET;

afterEach(() => {
  if (ORIGINAL_SECRET === undefined) {
    delete process.env.INVOICE_JWT_SECRET;
  } else {
    process.env.INVOICE_JWT_SECRET = ORIGINAL_SECRET;
  }
});

describe("invoice JWT token", () => {
  describe("getInvoiceJwtSecret", () => {
    it("throws when INVOICE_JWT_SECRET is missing or empty", () => {
      expect(() => getInvoiceJwtSecret({})).toThrow("INVOICE_JWT_SECRET");
      expect(() => getInvoiceJwtSecret({ INVOICE_JWT_SECRET: "" })).toThrow(
        "INVOICE_JWT_SECRET",
      );
      expect(() => getInvoiceJwtSecret({ INVOICE_JWT_SECRET: "   " })).toThrow(
        "INVOICE_JWT_SECRET",
      );
    });

    it("throws when INVOICE_JWT_SECRET is shorter than 16 characters", () => {
      expect(() =>
        getInvoiceJwtSecret({ INVOICE_JWT_SECRET: "secret" }),
      ).toThrow("at least 16 characters");
      expect(() =>
        getInvoiceJwtSecret({ INVOICE_JWT_SECRET: "123456789012345" }),
      ).toThrow("at least 16 characters");
    });

    it("returns encoded bytes when secret meets minimum length", () => {
      const secret = getInvoiceJwtSecret({
        INVOICE_JWT_SECRET: "a-valid-32-character-test-secret!!",
      });
      expect(secret).toBeInstanceOf(Uint8Array);
      expect(secret.length).toBeGreaterThanOrEqual(16);
    });
  });

  describe("generateToken & verify", () => {
    it("fails fast if INVOICE_JWT_SECRET is unset", async () => {
      delete process.env.INVOICE_JWT_SECRET;
      await expect(generateToken("inv-123")).rejects.toThrow(
        "INVOICE_JWT_SECRET",
      );
      await expect(verify("eyJ.eyJ.sig")).rejects.toThrow("INVOICE_JWT_SECRET");
    });

    it("signs and verifies an invoice ID round-trip", async () => {
      process.env.INVOICE_JWT_SECRET = "super-secret-invoice-jwt-key-123456";

      const token = await generateToken("inv-abc-123");
      expect(typeof token).toBe("string");
      expect(token.split(".")).toHaveLength(3);

      const payload = await verify(token);
      expect(payload.id).toBe("inv-abc-123");
    });

    it("rejects tokens signed with a different secret", async () => {
      process.env.INVOICE_JWT_SECRET = "first-secret-invoice-jwt-key-123456";
      const token = await generateToken("inv-xyz-789");

      process.env.INVOICE_JWT_SECRET = "second-secret-invoice-jwt-key-987654";
      await expect(verify(token)).rejects.toThrow();
    });

    it("rejects malformed or empty tokens cleanly", async () => {
      process.env.INVOICE_JWT_SECRET = "super-secret-invoice-jwt-key-123456";

      await expect(verify("")).rejects.toThrow();
      await expect(verify("   ")).rejects.toThrow();
      await expect(verify("invalid-token")).rejects.toThrow();
      await expect(verify("not.a.valid-jwt")).rejects.toThrow();
    });
  });
});
