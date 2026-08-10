import { describe, expect, test } from "bun:test";
import type { RuntimeCapabilities } from "@/hooks/use-runtime-capabilities";
import {
  getNavigationItems,
  getOnboardingStepKeys,
  getSettingsNavigationItems,
  hasAppsSurface,
  hasInboxSurface,
  isNavigationItemActive,
} from "./runtime-ui";

const disabledCapabilities: RuntimeCapabilities = {
  accounting: false,
  ai: false,
  banking: false,
  billing: false,
  bots: false,
  inboxProviders: false,
  recurringInvoices: false,
  upcomingNotifications: false,
};

describe("runtime capability UI", () => {
  test("keeps manual workflows while hiding disabled integration surfaces", () => {
    const items = getNavigationItems(disabledCapabilities);
    const paths = items.map((item) => item.path);
    const transactions = items.find((item) => item.path === "/transactions");
    const settings = items.find((item) => item.path === "/settings");

    expect(paths).not.toContain("/apps");
    expect(paths).not.toContain("/inbox");
    expect(hasInboxSurface(disabledCapabilities)).toBe(false);
    expect(transactions?.children).toEqual([
      { path: "/transactions/categories", name: "Categories" },
      { path: "/transactions?step=import&hide=true", name: "Import" },
      { path: "/transactions?createTransaction=true", name: "Create new" },
    ]);
    expect(settings?.children).not.toContainEqual({
      path: "/settings/billing",
      name: "Billing",
    });
    expect(settings?.children).toContainEqual({
      path: "/settings/accounts",
      name: "Accounts",
    });
    expect(getSettingsNavigationItems(disabledCapabilities)).toContainEqual({
      path: "/settings/accounts",
      label: "Accounts",
    });
  });

  test("skips provider-only onboarding steps but retains CSV guidance", () => {
    expect(getOnboardingStepKeys(disabledCapabilities)).toEqual([
      "set-name",
      "create-team",
      "connect-bank",
      "reconciliation",
      "connect-mcp",
    ]);
  });

  test("restores each surface only for its exact capability", () => {
    const enabledCapabilities: RuntimeCapabilities = {
      ...disabledCapabilities,
      banking: true,
      billing: true,
      bots: true,
      inboxProviders: true,
    };
    const items = getNavigationItems(enabledCapabilities);
    const transactions = items.find((item) => item.path === "/transactions");

    expect(hasAppsSurface(enabledCapabilities)).toBe(true);
    expect(items.map((item) => item.path)).toEqual(
      expect.arrayContaining(["/apps", "/inbox"]),
    );
    expect(transactions?.children).toContainEqual({
      path: "/transactions?step=connect",
      name: "Connect bank",
    });
    expect(getSettingsNavigationItems(enabledCapabilities)).toContainEqual({
      path: "/settings/billing",
      label: "Billing",
    });
    expect(getOnboardingStepKeys(enabledCapabilities)).toContain(
      "connect-chat",
    );
  });

  test("enables Inbox for either supported Inbox capability", () => {
    expect(
      hasInboxSurface({ ...disabledCapabilities, inboxProviders: true }),
    ).toBe(true);
    expect(hasInboxSurface({ ...disabledCapabilities, bots: true })).toBe(true);
  });

  test("has no active route during hydration and activates after mount", () => {
    expect(isNavigationItemActive(null, "/transactions")).toBe(false);
    expect(isNavigationItemActive("/transactions", "/transactions")).toBe(true);
    expect(isNavigationItemActive("/transactions", "/vault")).toBe(false);
  });
});
