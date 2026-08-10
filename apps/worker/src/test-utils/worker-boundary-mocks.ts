import { mock } from "bun:test";
import * as dbQueries from "@midday/db/queries";

export const boundaryDb = {};

export const getTeamById = mock(
  (): Promise<{ id: string } | null> => Promise.resolve(null),
);

export const getInvoiceById = mock(
  (_db: unknown, _input: { id: string; teamId?: string }) =>
    Promise.resolve<Record<string, unknown> | null>(null),
);

export const updateInvoice = mock(() =>
  Promise.resolve<Record<string, unknown> | null>(null),
);

export const getDb = mock(() => boundaryDb);

// Bun's module mocks share a registry across test files in one invocation.
// Retain every unrelated real query export, while sharing the boundary mocks,
// so direct and randomized full-suite runs cannot contaminate other tests.
mock.module("@midday/db/queries", () => ({
  ...dbQueries,
  getTeamById,
  getInvoiceById,
  updateInvoice,
}));

// Importing the real worker DB module eagerly validates production database
// environment variables, so this test-only replacement intentionally exposes
// just the function used by these processors.
mock.module("../utils/db", () => ({ getDb }));
