import { describe, expect, test } from "bun:test";
import { invoiceFormSchema, lineItemSchema } from "./schema";
import { getInvoiceErrorMessage, transformFormValuesToDraft } from "./utils";

const VALID_UUID = "a1b2c3d4-e5f6-4789-a012-345678901234";
const CUSTOMER_UUID = "b2c3d4e5-f6a7-4890-b123-456789012345";

function createValidInvoiceForm() {
  return {
    id: VALID_UUID,
    status: "draft",
    template: {
      customerLabel: "To",
      fromLabel: "From",
      invoiceNoLabel: "Invoice No",
      issueDateLabel: "Issue Date",
      dueDateLabel: "Due Date",
      descriptionLabel: "Description",
      priceLabel: "Price",
      quantityLabel: "Qty",
      totalLabel: "Total",
      paymentLabel: "Payment Details",
      noteLabel: "Note",
      currency: "USD",
      size: "a4" as const,
      dateFormat: "dd/MM/yyyy" as const,
      deliveryType: "create" as const,
    },
    fromDetails: { type: "doc", content: [] },
    customerDetails: { type: "doc", content: [] },
    customerId: CUSTOMER_UUID,
    customerName: "Acme Corp",
    paymentDetails: null,
    noteDetails: null,
    dueDate: "2026-07-01T00:00:00.000Z",
    issueDate: "2026-06-01T00:00:00.000Z",
    invoiceNumber: "INV-0001",
    amount: 100,
    lineItems: [
      {
        name: "Consulting",
        quantity: 1,
        price: 100,
      },
    ],
  };
}

describe("invoiceFormSchema & lineItemSchema", () => {
  test("accepts nullable customerName, token, and lineItem unit/vat/tax/taxRate", () => {
    const result = invoiceFormSchema.safeParse({
      ...createValidInvoiceForm(),
      customerName: null,
      token: null,
      lineItems: [
        {
          name: "Design retainer",
          quantity: 2,
          price: 90,
          unit: null,
          vat: null,
          tax: null,
          taxRate: null,
        },
      ],
    });

    expect(result.success).toBe(true);
  });

  test("accepts omitted optional fields as well as populated strings/numbers", () => {
    const withUndefined = lineItemSchema.safeParse({
      name: "Hosting",
      quantity: 1,
      price: 50,
    });
    const withValues = lineItemSchema.safeParse({
      name: "Hosting",
      quantity: 1,
      price: 50,
      unit: "month",
      vat: 10,
      tax: 5,
      taxRate: 10,
    });

    expect(withUndefined.success).toBe(true);
    expect(withValues.success).toBe(true);
  });

  test("still rejects invalid line items (empty name or negative vat/tax)", () => {
    expect(
      lineItemSchema.safeParse({
        name: "",
        quantity: 1,
        price: 10,
      }).success,
    ).toBe(false);

    expect(
      lineItemSchema.safeParse({
        name: "Valid",
        quantity: 1,
        price: 10,
        vat: -1,
      }).success,
    ).toBe(false);

    expect(
      lineItemSchema.safeParse({
        name: "Valid",
        quantity: 1,
        price: 10,
        tax: -5,
      }).success,
    ).toBe(false);
  });
});

describe("transformFormValuesToDraft", () => {
  test("normalizes null token to undefined and omits recurring deliveryType", () => {
    const parsed = invoiceFormSchema.parse({
      ...createValidInvoiceForm(),
      token: null,
      template: {
        ...createValidInvoiceForm().template,
        deliveryType: "recurring",
      },
    });

    const draftPayload = transformFormValuesToDraft(parsed);

    expect(draftPayload.token).toBeUndefined();
    expect("deliveryType" in draftPayload.template).toBe(false);
    expect(draftPayload.customerDetails).toBe('{"type":"doc","content":[]}');
    expect(draftPayload.paymentDetails).toBeNull();
  });

  test("preserves non-recurring deliveryType on template", () => {
    const parsed = invoiceFormSchema.parse({
      ...createValidInvoiceForm(),
      template: {
        ...createValidInvoiceForm().template,
        deliveryType: "create_and_send",
      },
    });

    const draftPayload = transformFormValuesToDraft(parsed);
    expect(draftPayload.template.deliveryType).toBe("create_and_send");
  });
});

describe("getInvoiceErrorMessage", () => {
  const FALLBACK = "An unexpected error occurred. Please try again.";

  test("returns actionable user-facing error messages", () => {
    expect(
      getInvoiceErrorMessage(
        { message: "Customer email is required to send this invoice" },
        FALLBACK,
      ),
    ).toBe("Customer email is required to send this invoice");
  });

  test("falls back on empty, multiline, JSON, or SQL errors", () => {
    expect(getInvoiceErrorMessage(undefined, FALLBACK)).toBe(FALLBACK);
    expect(getInvoiceErrorMessage({ message: "   " }, FALLBACK)).toBe(FALLBACK);
    expect(
      getInvoiceErrorMessage(
        { message: '[{"code":"invalid_type"}]' },
        FALLBACK,
      ),
    ).toBe(FALLBACK);
    expect(
      getInvoiceErrorMessage(
        { message: "Failed query: SELECT * FROM invoices" },
        FALLBACK,
      ),
    ).toBe(FALLBACK);
    expect(
      getInvoiceErrorMessage({ message: "Line 1\nLine 2" }, FALLBACK),
    ).toBe(FALLBACK);
  });
});
