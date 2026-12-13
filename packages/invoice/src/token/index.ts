import * as jose from "jose";

const MIN_SECRET_LENGTH = 16;

export function getInvoiceJwtSecret(
  env: Record<string, string | undefined> = process.env,
): Uint8Array {
  const rawSecret = env.INVOICE_JWT_SECRET?.trim();

  if (!rawSecret) {
    throw new Error(
      "INVOICE_JWT_SECRET environment variable is required and must not be empty.",
    );
  }

  if (rawSecret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `INVOICE_JWT_SECRET must be at least ${MIN_SECRET_LENGTH} characters long.`,
    );
  }

  return new TextEncoder().encode(rawSecret);
}

export async function verify(token: string) {
  const secret = getInvoiceJwtSecret();

  if (typeof token !== "string" || token.trim().length === 0) {
    throw new Error("Invalid invoice token.");
  }

  const { payload } = await jose.jwtVerify(token, secret, {
    algorithms: ["HS256"],
  });

  return payload;
}

export async function generateToken(id: string) {
  const secret = getInvoiceJwtSecret();
  const token = await new jose.SignJWT({ id })
    .setProtectedHeader({ alg: "HS256" })
    .sign(secret);

  return token;
}
