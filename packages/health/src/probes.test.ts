import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { checkDependencies, clearCache } from "./checker";
import {
  apiDependencies,
  enableBankingProbe,
  gocardlessProbe,
  plaidProbe,
  tellerProbe,
  workerDependencies,
} from "./probes";
import type { Dependency } from "./registry";

const providerConstructor = mock(() => undefined);

mock.module("@midday/banking", () => ({
  Provider: class {
    constructor() {
      providerConstructor();
    }
  },
}));

const runtimeFeatureFlags = [
  "MIDDAY_ACCOUNTING_ENABLED",
  "MIDDAY_AI_ENABLED",
  "MIDDAY_BANKING_ENABLED",
  "MIDDAY_BILLING_ENABLED",
  "MIDDAY_BOTS_ENABLED",
  "MIDDAY_INBOX_PROVIDERS_ENABLED",
  "MIDDAY_RECURRING_INVOICES_ENABLED",
  "MIDDAY_UPCOMING_NOTIFICATIONS_ENABLED",
] as const;

const originalRuntimeFlags = new Map(
  runtimeFeatureFlags.map((name) => [name, process.env[name]] as const),
);
const apiCoreDependencyNames = [
  "database",
  "redis_cache",
  "redis_queue",
  "supabase",
];
const workerCoreDependencyNames = ["database", "redis_queue", "supabase"];
const bankingDependencyNames = [
  "plaid",
  "gocardless",
  "enablebanking",
  "teller",
];

function setAllRuntimeFlags(value: string | undefined) {
  for (const name of runtimeFeatureFlags) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
}

async function getInvokedDependencyNames(dependencies: Dependency[]) {
  clearCache();
  const invokedNames: string[] = [];

  await checkDependencies(
    dependencies.map((dependency) => ({
      ...dependency,
      probe: async () => {
        invokedNames.push(dependency.name);
        return true;
      },
    })),
  );

  return invokedNames;
}

beforeEach(() => {
  setAllRuntimeFlags("false");
});

afterEach(() => {
  providerConstructor.mockClear();
  clearCache();

  for (const [name, value] of originalRuntimeFlags) {
    if (value === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = value;
    }
  }
});

describe("fail-closed health dependency registries", () => {
  test("lists and invokes only core dependencies when optional flags are off", async () => {
    for (const value of [undefined, "false", "TRUE"]) {
      setAllRuntimeFlags(value);

      const apiDependenciesForRuntime = apiDependencies();
      const workerDependenciesForRuntime = workerDependencies();

      expect(apiDependenciesForRuntime.map(({ name }) => name)).toEqual(
        apiCoreDependencyNames,
      );
      expect(workerDependenciesForRuntime.map(({ name }) => name)).toEqual(
        workerCoreDependencyNames,
      );
      expect(
        await getInvokedDependencyNames(apiDependenciesForRuntime),
      ).toEqual(apiCoreDependencyNames);
      expect(
        await getInvokedDependencyNames(workerDependenciesForRuntime),
      ).toEqual(workerCoreDependencyNames);
    }

    expect(providerConstructor).not.toHaveBeenCalled();
  });

  test("registers each optional provider family only after its exact opt-in", () => {
    const cases = [
      {
        flag: "MIDDAY_BANKING_ENABLED",
        names: [...bankingDependencyNames, "trigger_dev"],
      },
      {
        flag: "MIDDAY_INBOX_PROVIDERS_ENABLED",
        names: ["trigger_dev"],
      },
      {
        flag: "MIDDAY_AI_ENABLED",
        names: ["openai", "google_ai", "mistral", "exa"],
      },
      {
        flag: "MIDDAY_ACCOUNTING_ENABLED",
        names: ["xero", "quickbooks", "fortnox"],
      },
      { flag: "MIDDAY_BOTS_ENABLED", names: ["slack"] },
      { flag: "MIDDAY_RECURRING_INVOICES_ENABLED", names: ["resend"] },
      {
        flag: "MIDDAY_UPCOMING_NOTIFICATIONS_ENABLED",
        names: ["resend"],
      },
    ] as const;

    for (const { flag, names } of cases) {
      setAllRuntimeFlags("false");
      process.env[flag] = "true";

      expect(
        apiDependencies()
          .map(({ name }) => name)
          .filter((name) => !apiCoreDependencyNames.includes(name)),
      ).toEqual([...names]);
      expect(
        workerDependencies()
          .map(({ name }) => name)
          .filter((name) => !workerCoreDependencyNames.includes(name)),
      ).toEqual([...names]);
    }
  });

  test("deduplicates shared probes and keeps billing and support probes absent", () => {
    process.env.MIDDAY_BANKING_ENABLED = "true";
    process.env.MIDDAY_INBOX_PROVIDERS_ENABLED = "true";
    process.env.MIDDAY_RECURRING_INVOICES_ENABLED = "true";
    process.env.MIDDAY_UPCOMING_NOTIFICATIONS_ENABLED = "true";
    process.env.MIDDAY_BILLING_ENABLED = "true";

    for (const dependencies of [apiDependencies(), workerDependencies()]) {
      const names = dependencies.map(({ name }) => name);

      expect(names.filter((name) => name === "trigger_dev")).toHaveLength(1);
      expect(names.filter((name) => name === "resend")).toHaveLength(1);
      expect(names).not.toContain("stripe");
      expect(names).not.toContain("polar");
      expect(names).not.toContain("plain");
    }
  });
});

describe("optional banking health dependencies", () => {
  test("omits every banking probe by default and when explicitly disabled", () => {
    for (const value of [undefined, "false", "TRUE"]) {
      if (value === undefined) {
        delete process.env.MIDDAY_BANKING_ENABLED;
      } else {
        process.env.MIDDAY_BANKING_ENABLED = value;
      }

      const apiNames = apiDependencies().map(({ name }) => name);
      const workerNames = workerDependencies().map(({ name }) => name);

      for (const name of bankingDependencyNames) {
        expect(apiNames).not.toContain(name);
        expect(workerNames).not.toContain(name);
      }
    }
  });

  test("registers banking probes only after the exact opt-in", () => {
    process.env.MIDDAY_BANKING_ENABLED = "true";

    const apiNames = apiDependencies().map(({ name }) => name);
    const workerNames = workerDependencies().map(({ name }) => name);

    for (const name of bankingDependencyNames) {
      expect(apiNames).toContain(name);
      expect(workerNames).toContain(name);
    }
  });

  test("short-circuits direct banking probes without contacting providers", async () => {
    process.env.MIDDAY_BANKING_ENABLED = "false";

    const results = await Promise.all([
      plaidProbe().probe(),
      gocardlessProbe().probe(),
      enableBankingProbe().probe(),
      tellerProbe().probe(),
    ]);

    expect(results).toEqual([false, false, false, false]);
    expect(providerConstructor).not.toHaveBeenCalled();
  });
});
