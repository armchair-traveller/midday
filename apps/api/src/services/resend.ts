import { Resend } from "resend";

let resendClient: Resend | undefined;

export function isResendConfigured() {
  return Boolean(process.env.RESEND_API_KEY);
}

export function getResend() {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error(
      "Email delivery is disabled. Set RESEND_API_KEY to enable it.",
    );
  }

  resendClient ??= new Resend(apiKey);
  return resendClient;
}
