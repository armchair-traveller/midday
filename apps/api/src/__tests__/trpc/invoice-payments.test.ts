import { describe, expect, test } from "bun:test";
import { createCallerFactory } from "../../trpc/init";
import { invoicePaymentsRouter } from "../../trpc/routers/invoice-payments";
import { BILLING_DISABLED_MESSAGE } from "../../utils/billing";
import { createTestContext } from "../helpers/test-context";
import { mocks } from "../setup";

const createCaller = createCallerFactory(invoicePaymentsRouter);

describe("tRPC: invoicePayments.stripeStatus", () => {
  test("always returns a provider-free disconnected status", async () => {
    mocks.getTeamById.mockClear();
    const caller = createCaller(createTestContext());
    const result = await caller.stripeStatus();

    expect(result).toEqual({
      connected: false,
      status: null,
      stripeAccountId: null,
    });
    expect(mocks.getTeamById).not.toHaveBeenCalled();
  });

  test("throws when team id is missing from context", async () => {
    mocks.simulateMissingTeamOnce();

    const caller = createCaller(createTestContext());

    await expect(caller.stripeStatus()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    expect(mocks.getTeamById).not.toHaveBeenCalled();
  });
});

describe("tRPC: invoicePayments.getConnectUrl", () => {
  test("is hard-disabled", async () => {
    const caller = createCaller(createTestContext());

    await expect(caller.getConnectUrl()).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: BILLING_DISABLED_MESSAGE,
    });
  });

  test("throws when team id is missing from context", async () => {
    mocks.simulateMissingTeamOnce();
    const caller = createCaller(createTestContext());

    await expect(caller.getConnectUrl()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});

describe("tRPC: invoicePayments.disconnectStripe", () => {
  test("is hard-disabled before any provider or database call", async () => {
    mocks.getTeamById.mockClear();
    mocks.updateTeam.mockClear();
    const caller = createCaller(createTestContext());

    await expect(caller.disconnectStripe()).rejects.toMatchObject({
      code: "FORBIDDEN",
      message: BILLING_DISABLED_MESSAGE,
    });
    expect(mocks.getTeamById).not.toHaveBeenCalled();
    expect(mocks.updateTeam).not.toHaveBeenCalled();
  });
});
