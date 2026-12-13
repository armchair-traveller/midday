import { Resend } from "resend";

let cachedClient: Resend | null = null;
let cachedApiKey: string | undefined;

/**
 * Lazily instantiates a Resend client when `RESEND_API_KEY` is configured.
 * Returns `null` when email sending is unconfigured so app boot never crashes.
 */
export function getResendClient(): Resend | null {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  if (!apiKey) {
    return null;
  }

  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new Resend(apiKey);
    cachedApiKey = apiKey;
  }

  return cachedClient;
}
