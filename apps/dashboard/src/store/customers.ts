import type { Column } from "@tanstack/react-table";
import { create } from "zustand";
import type { DataTableFeatures } from "@/components/tables/core";
import type { Customer } from "@/components/tables/customers/columns";

interface CustomersState {
  columns: Column<DataTableFeatures, Customer, unknown>[];
  setColumns: (
    columns?: Column<DataTableFeatures, Customer, unknown>[],
  ) => void;
}

export const useCustomersStore = create<CustomersState>()((set) => ({
  columns: [],
  setColumns: (columns) => set({ columns: columns || [] }),
}));
