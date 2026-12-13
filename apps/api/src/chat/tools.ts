import type { Database } from "@midday/db/client";
import {
  getBankAccounts,
  getBurnRate,
  getCategories,
  getCustomers,
  getDocuments,
  getInvoiceSummary,
  getInvoices,
  getReports,
  getRunway,
  getSpending,
  getTrackerProjects,
  getTrackerRecordsByRange,
  getTransactions,
  globalSearchQuery,
} from "@midday/db/queries";
import { type ToolSet, tool } from "ai";
import { z } from "zod";

export interface ChatToolContext {
  db: Database;
  teamId: string;
  userId: string;
  userEmail: string | null;
  scopes: string[];
  apiUrl: string;
  timezone: string;
  locale: string;
  countryCode: string | null;
  dateFormat: string | null;
  timeFormat: number | null;
}

export function createChatTools(ctx: ChatToolContext) {
  const { db, teamId } = ctx;

  return {
    invoices_list: tool({
      description:
        "List invoices for the workspace with optional status, search query, and date filters.",
      inputSchema: z.object({
        q: z
          .string()
          .optional()
          .describe("Search query for invoice number or customer"),
        statuses: z
          .array(
            z.enum([
              "draft",
              "overdue",
              "paid",
              "unpaid",
              "canceled",
              "scheduled",
              "refunded",
            ]),
          )
          .optional(),
        start: z.string().optional().describe("Start date (ISO 8601)"),
        end: z.string().optional().describe("End date (ISO 8601)"),
        pageSize: z.number().int().min(1).max(50).optional(),
      }),
      execute: async (input) => {
        return getInvoices(db, {
          teamId,
          q: input.q,
          statuses: input.statuses,
          start: input.start,
          end: input.end,
          pageSize: input.pageSize ?? 20,
          sort: null,
        });
      },
    }),

    invoices_summary: tool({
      description:
        "Get invoice totals and counts grouped by status (unpaid, overdue, paid, draft).",
      deferLoading: true,
      inputSchema: z.object({
        statuses: z
          .array(
            z.enum([
              "draft",
              "overdue",
              "paid",
              "unpaid",
              "canceled",
              "scheduled",
            ]),
          )
          .optional(),
      }),
      execute: async (input) => {
        return getInvoiceSummary(db, {
          teamId,
          statuses: input.statuses,
        });
      },
    }),

    customers_list: tool({
      description: "List or search customers by name or email.",
      deferLoading: true,
      inputSchema: z.object({
        q: z.string().optional().describe("Customer search query"),
        pageSize: z.number().int().min(1).max(50).optional(),
      }),
      execute: async (input) => {
        return getCustomers(db, {
          teamId,
          q: input.q,
          pageSize: input.pageSize ?? 25,
        });
      },
    }),

    transactions_list: tool({
      description:
        "List transactions with optional search, date range, type, or amount filters.",
      inputSchema: z.object({
        q: z
          .string()
          .optional()
          .describe("Search query for transaction name or description"),
        start: z.string().optional().describe("Start date (YYYY-MM-DD)"),
        end: z.string().optional().describe("End date (YYYY-MM-DD)"),
        type: z.enum(["income", "expense"]).optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
      }),
      execute: async (input) => {
        return getTransactions(db, {
          teamId,
          q: input.q,
          start: input.start,
          end: input.end,
          type: input.type,
          pageSize: input.pageSize ?? 25,
        });
      },
    }),

    bank_accounts_list: tool({
      description:
        "List bank accounts and their current balances and currencies.",
      inputSchema: z.object({
        enabled: z.boolean().optional(),
      }),
      execute: async (input) => {
        return getBankAccounts(db, {
          teamId,
          enabled: input.enabled,
        });
      },
    }),

    reports_revenue: tool({
      description: "Get revenue report over a date range.",
      deferLoading: true,
      inputSchema: z.object({
        from: z.string().describe("Start date (YYYY-MM-DD)"),
        to: z.string().describe("End date (YYYY-MM-DD)"),
        currency: z.string().optional(),
      }),
      execute: async (input) => {
        return getReports(db, {
          teamId,
          from: input.from,
          to: input.to,
          currency: input.currency,
          type: "revenue",
        });
      },
    }),

    reports_profit: tool({
      description: "Get profit and loss report over a date range.",
      deferLoading: true,
      inputSchema: z.object({
        from: z.string().describe("Start date (YYYY-MM-DD)"),
        to: z.string().describe("End date (YYYY-MM-DD)"),
        currency: z.string().optional(),
      }),
      execute: async (input) => {
        return getReports(db, {
          teamId,
          from: input.from,
          to: input.to,
          currency: input.currency,
          type: "profit",
        });
      },
    }),

    reports_burn_rate: tool({
      description: "Get monthly burn rate over a date range.",
      deferLoading: true,
      inputSchema: z.object({
        from: z.string().describe("Start date (YYYY-MM-DD)"),
        to: z.string().describe("End date (YYYY-MM-DD)"),
        currency: z.string().optional(),
      }),
      execute: async (input) => {
        return getBurnRate(db, {
          teamId,
          from: input.from,
          to: input.to,
          currency: input.currency,
        });
      },
    }),

    reports_runway: tool({
      description:
        "Get cash runway in months based on current balance and burn rate.",
      deferLoading: true,
      inputSchema: z.object({
        currency: z.string().optional(),
      }),
      execute: async (input) => {
        return getRunway(db, {
          teamId,
          currency: input.currency,
        });
      },
    }),

    reports_spending: tool({
      description: "Get spending breakdown by category over a date range.",
      deferLoading: true,
      inputSchema: z.object({
        from: z.string().describe("Start date (YYYY-MM-DD)"),
        to: z.string().describe("End date (YYYY-MM-DD)"),
        currency: z.string().optional(),
      }),
      execute: async (input) => {
        return getSpending(db, {
          teamId,
          from: input.from,
          to: input.to,
          currency: input.currency,
        });
      },
    }),

    tracker_projects_list: tool({
      description: "List time-tracking projects and their rates.",
      deferLoading: true,
      inputSchema: z.object({
        q: z.string().optional(),
        status: z.enum(["in_progress", "completed"]).optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
      }),
      execute: async (input) => {
        return getTrackerProjects(db, {
          teamId,
          q: input.q,
          status: input.status,
          pageSize: input.pageSize ?? 25,
        });
      },
    }),

    tracker_entries_list: tool({
      description: "List time tracker entries within a date range.",
      deferLoading: true,
      inputSchema: z.object({
        from: z.string().describe("Start date (YYYY-MM-DD)"),
        to: z.string().describe("End date (YYYY-MM-DD)"),
        projectId: z.string().uuid().optional(),
      }),
      execute: async (input) => {
        return getTrackerRecordsByRange(db, {
          teamId,
          from: input.from,
          to: input.to,
          projectId: input.projectId,
        });
      },
    }),

    documents_list: tool({
      description: "List or search documents stored in the vault.",
      deferLoading: true,
      inputSchema: z.object({
        q: z.string().optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
      }),
      execute: async (input) => {
        return getDocuments(db, {
          teamId,
          q: input.q,
          pageSize: input.pageSize ?? 20,
        });
      },
    }),

    categories_list: tool({
      description: "List available transaction categories.",
      deferLoading: true,
      inputSchema: z.object({
        limit: z.number().int().min(1).max(100).optional(),
      }),
      execute: async (input) => {
        return getCategories(db, {
          teamId,
          limit: input.limit ?? 50,
        });
      },
    }),

    search_global: tool({
      description:
        "Search across transactions, invoices, customers, documents, and tracker projects.",
      inputSchema: z.object({
        searchTerm: z.string().min(1).describe("Search term"),
        limit: z.number().int().min(1).max(30).optional(),
      }),
      execute: async (input) => {
        return globalSearchQuery(db, {
          teamId,
          searchTerm: input.searchTerm,
          limit: input.limit ?? 15,
        });
      },
    }),
  } satisfies ToolSet;
}

export type ChatTools = ReturnType<typeof createChatTools>;
