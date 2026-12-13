import type { Column, RowSelectionState, Updater } from "@tanstack/react-table";
import { create } from "zustand";
import type { SelectableDataTableFeatures } from "@/components/tables/core";
import type { Invoice } from "@/components/tables/invoices/columns";

interface InvoiceState {
  columns: Column<SelectableDataTableFeatures, Invoice, unknown>[];
  setColumns: (
    columns?: Column<SelectableDataTableFeatures, Invoice, unknown>[],
  ) => void;
  setRowSelection: (updater: Updater<RowSelectionState>) => void;
  rowSelection: RowSelectionState;
}

export const useInvoiceStore = create<InvoiceState>()((set) => ({
  columns: [],
  rowSelection: {},
  setColumns: (columns) => set({ columns: columns || [] }),
  setRowSelection: (updater: Updater<RowSelectionState>) =>
    set((state) => {
      return {
        rowSelection:
          typeof updater === "function" ? updater(state.rowSelection) : updater,
      };
    }),
}));
