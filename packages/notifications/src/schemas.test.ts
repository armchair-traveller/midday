import { describe, expect, test } from "bun:test";
import { userSchema as baseUserSchema } from "./base";
import {
  invoiceCreatedSchema,
  invoiceScheduledSchema,
  invoiceSentSchema,
  userSchema,
} from "./schemas";

const USER_ID = "a1b2c3d4-e5f6-4789-a012-345678901234";
const TEAM_ID = "b2c3d4e5-f6a7-4890-b123-456789012345";
const INVOICE_ID = "c3d4e5f6-a7b8-4901-9234-567890123456";

describe("Notifications userSchema null/missing full_name handling", () => {
  test("accepts string, null, and undefined full_name in both schemas.ts and base.ts", () => {
    for (const schema of [userSchema, baseUserSchema]) {
      expect(
        schema.safeParse({
          id: USER_ID,
          full_name: "Jane Doe",
          email: "jane@example.com",
          team_id: TEAM_ID,
          role: "owner",
        }).success,
      ).toBe(true);

      expect(
        schema.safeParse({
          id: USER_ID,
          full_name: null,
          email: "jane@example.com",
          team_id: TEAM_ID,
          role: "owner",
        }).success,
      ).toBe(true);

      expect(
        schema.safeParse({
          id: USER_ID,
          full_name: undefined,
          email: "jane@example.com",
          team_id: TEAM_ID,
          role: "member",
        }).success,
      ).toBe(true);

      expect(
        schema.safeParse({
          id: USER_ID,
          email: "jane@example.com",
          team_id: TEAM_ID,
        }).success,
      ).toBe(true);
    }
  });

  test("validates invoice notification payloads when team members have null/missing full_name", () => {
    const users = [
      {
        id: USER_ID,
        full_name: undefined,
        email: "owner@example.com",
        locale: "en",
        team_id: TEAM_ID,
        role: "owner" as const,
      },
      {
        id: "d4e5f6a7-b8c9-4012-8345-678901234567",
        full_name: null,
        email: "member@example.com",
        locale: "en",
        team_id: TEAM_ID,
        role: "member" as const,
      },
    ];

    expect(
      invoiceSentSchema.safeParse({
        users,
        invoiceId: INVOICE_ID,
        token: "signed-token",
        invoiceNumber: "INV-0001",
        customerName: "Acme Corp",
        customerEmail: "billing@acme.test",
      }).success,
    ).toBe(true);

    expect(
      invoiceScheduledSchema.safeParse({
        users,
        invoiceId: INVOICE_ID,
        invoiceNumber: "INV-0001",
        scheduledAt: "2026-07-01T10:00:00.000Z",
        customerName: "Acme Corp",
      }).success,
    ).toBe(true);

    expect(
      invoiceCreatedSchema.safeParse({
        users,
        invoiceId: INVOICE_ID,
        invoiceNumber: "INV-0001",
        customerName: "Acme Corp",
      }).success,
    ).toBe(true);
  });
});
