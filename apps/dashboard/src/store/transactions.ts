import type { Column, RowSelectionState, Updater } from "@tanstack/react-table";
import { create } from "zustand";
import type { SelectableDataTableFeatures } from "@/components/tables/core";
import type { Transaction } from "@/components/tables/transactions/columns";

export type TransactionTab = "all" | "review";

interface RowSelectionByTab {
  all: RowSelectionState;
  review: RowSelectionState;
}

interface TransactionsState {
  canDelete?: boolean;
  columns: Column<SelectableDataTableFeatures, Transaction, unknown>[];
  setColumns: (
    columns?: Column<SelectableDataTableFeatures, Transaction, unknown>[],
  ) => void;
  setCanDelete: (canDelete?: boolean) => void;
  transactionIds: string[];
  setTransactionIds: (ids: string[]) => void;
  // Per-tab row selection
  rowSelectionByTab: RowSelectionByTab;
  setRowSelection: (
    tab: TransactionTab,
    updater: Updater<RowSelectionState>,
  ) => void;
  // Helper to get row selection for a specific tab
  getRowSelection: (tab: TransactionTab) => RowSelectionState;
  // Clear selection for a specific tab
  clearRowSelection: (tab: TransactionTab) => void;
  lastClickedIndex: number | null;
  setLastClickedIndex: (index: number | null) => void;
}

export const useTransactionsStore = create<TransactionsState>()((set, get) => ({
  columns: [],
  canDelete: false,
  transactionIds: [],
  rowSelectionByTab: {
    all: {},
    review: {},
  },
  lastClickedIndex: null,
  setCanDelete: (canDelete) => set({ canDelete }),
  setColumns: (columns) => set({ columns: columns || [] }),
  setTransactionIds: (ids) => set({ transactionIds: ids }),
  setRowSelection: (tab: TransactionTab, updater: Updater<RowSelectionState>) =>
    set((state) => {
      const currentSelection = state.rowSelectionByTab[tab];
      const newSelection =
        typeof updater === "function" ? updater(currentSelection) : updater;
      return {
        rowSelectionByTab: {
          ...state.rowSelectionByTab,
          [tab]: newSelection,
        },
      };
    }),
  getRowSelection: (tab: TransactionTab) => get().rowSelectionByTab[tab],
  clearRowSelection: (tab: TransactionTab) =>
    set((state) => ({
      rowSelectionByTab: {
        ...state.rowSelectionByTab,
        [tab]: {},
      },
    })),
  setLastClickedIndex: (index) => set({ lastClickedIndex: index }),
}));
