import type { RuntimeCapabilities } from "@/hooks/use-runtime-capabilities";

export type NavigationItem = {
  path: string;
  name: string;
  children?: NavigationItem[];
};

const navigationItems: NavigationItem[] = [
  { path: "/", name: "Overview" },
  { path: "/reports", name: "Reports" },
  {
    path: "/transactions",
    name: "Transactions",
    children: [
      { path: "/transactions/categories", name: "Categories" },
      { path: "/transactions?step=connect", name: "Connect bank" },
      {
        path: "/transactions?step=import&hide=true",
        name: "Import",
      },
      { path: "/transactions?createTransaction=true", name: "Create new" },
    ],
  },
  {
    path: "/inbox",
    name: "Inbox",
    children: [{ path: "/inbox/settings", name: "Settings" }],
  },
  {
    path: "/invoices",
    name: "Invoices",
    children: [
      { path: "/invoices/products", name: "Products" },
      { path: "/invoices?invoiceType=create", name: "Create new" },
    ],
  },
  {
    path: "/tracker",
    name: "Tracker",
    children: [{ path: "/tracker?create=true", name: "Create new" }],
  },
  {
    path: "/customers",
    name: "Customers",
    children: [{ path: "/customers?createCustomer=true", name: "Create new" }],
  },
  { path: "/vault", name: "Vault" },
  {
    path: "/apps",
    name: "Apps",
    children: [
      { path: "/apps", name: "All" },
      { path: "/apps?tab=installed", name: "Installed" },
    ],
  },
  {
    path: "/settings",
    name: "Settings",
    children: [
      { path: "/settings", name: "General" },
      { path: "/settings/billing", name: "Billing" },
      { path: "/settings/accounts", name: "Accounts" },
      { path: "/settings/members", name: "Members" },
      { path: "/settings/notifications", name: "Notifications" },
      { path: "/settings/developer", name: "Developer" },
    ],
  },
];

export type SettingsNavigationItem = {
  path: string;
  label: string;
};

const onboardingStepKeys = [
  "set-name",
  "create-team",
  "connect-bank",
  "connect-inbox",
  "reconciliation",
  "connect-mcp",
  "connect-chat",
] as const;

export type OnboardingStepKey = (typeof onboardingStepKeys)[number];

const settingsNavigationItems: SettingsNavigationItem[] = [
  { path: "/settings", label: "General" },
  { path: "/settings/billing", label: "Billing" },
  { path: "/settings/accounts", label: "Accounts" },
  { path: "/settings/members", label: "Members" },
  { path: "/settings/notifications", label: "Notifications" },
  { path: "/settings/developer", label: "Developer" },
];

export function hasAppsSurface(capabilities: RuntimeCapabilities): boolean {
  return (
    capabilities.accounting ||
    capabilities.ai ||
    capabilities.billing ||
    capabilities.bots ||
    capabilities.inboxProviders
  );
}

export function hasInboxSurface(capabilities: RuntimeCapabilities): boolean {
  return capabilities.inboxProviders || capabilities.bots;
}

export function getNavigationItems(
  capabilities: RuntimeCapabilities,
): NavigationItem[] {
  const showApps = hasAppsSurface(capabilities);
  const showInbox = hasInboxSurface(capabilities);

  return navigationItems
    .filter((item) => {
      if (item.path === "/apps") return showApps;
      if (item.path === "/inbox") return showInbox;
      return true;
    })
    .map((item) => {
      if (!item.children) return item;

      return {
        ...item,
        children: item.children.filter((child) => {
          if (child.path === "/transactions?step=connect") {
            return capabilities.banking;
          }
          if (child.path === "/settings/billing") {
            return capabilities.billing;
          }
          return true;
        }),
      };
    });
}

export function getSettingsNavigationItems(
  capabilities: RuntimeCapabilities,
): SettingsNavigationItem[] {
  return settingsNavigationItems.filter(
    (item) => item.path !== "/settings/billing" || capabilities.billing,
  );
}

export function getOnboardingStepKeys(
  capabilities: RuntimeCapabilities,
): OnboardingStepKey[] {
  return onboardingStepKeys.filter((step) => {
    if (step === "connect-inbox") {
      return hasInboxSurface(capabilities);
    }
    if (step === "connect-chat") {
      return capabilities.bots;
    }
    return true;
  });
}

/**
 * The first server render and first browser render intentionally have no
 * active route. Next rewrites can make usePathname disagree across that
 * boundary; applying the path after mount keeps hydration deterministic.
 */
export function isNavigationItemActive(
  pathname: string | null,
  itemPath: string,
): boolean {
  if (!pathname) return false;
  if (pathname === "/") return itemPath === "/";

  const firstSegment = pathname.split("/")[1];
  return itemPath.startsWith(`/${firstSegment}`);
}
