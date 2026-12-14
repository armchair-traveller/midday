import type { InvoiceFormValues } from "./schema";

function stringifyOptionalJson(value: unknown): string | null | undefined {
  if (value === null) return null;
  if (value === undefined || value === "") return undefined;
  return typeof value === "string" ? value : JSON.stringify(value);
}

export const transformFormValuesToDraft = (values: InvoiceFormValues) => {
  const { deliveryType, ...restTemplate } = values.template;

  return {
    ...values,
    token: values.token ?? undefined,
    // Extract templateId from template.id for persistence
    templateId: values.template?.id ?? null,
    template: {
      ...restTemplate,
      ...(deliveryType !== "recurring" && { deliveryType }),
      ...(values.paymentDetails && {
        paymentDetails: stringifyOptionalJson(values.paymentDetails),
      }),
      ...(values.fromDetails && {
        fromDetails: stringifyOptionalJson(values.fromDetails),
      }),
    },
    paymentDetails: stringifyOptionalJson(values.paymentDetails),
    fromDetails: stringifyOptionalJson(values.fromDetails),
    customerDetails: stringifyOptionalJson(values.customerDetails),
    noteDetails: stringifyOptionalJson(values.noteDetails),
  };
};

export function getInvoiceErrorMessage(
  error: { message?: string | null } | null | undefined,
  fallback: string,
): string {
  const message = error?.message?.trim();
  if (!message) {
    return fallback;
  }

  const looksTechnical =
    message.length > 240 ||
    message.includes("\n") ||
    message.startsWith("[") ||
    message.startsWith("{") ||
    /Failed query:|postgres|ECONNREFUSED|ETIMEDOUT/i.test(message);

  return looksTechnical ? fallback : message;
}
