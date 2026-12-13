import {
  type ColumnDef,
  columnFilteringFeature,
  columnOrderingFeature,
  columnResizingFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createFilteredRowModel,
  createSortedRowModel,
  filterFn_includesString,
  globalFilteringFeature,
  type Header,
  type Row,
  type RowData,
  rowSelectionFeature,
  rowSortingFeature,
  type Table,
  tableFeatures,
} from "@tanstack/react-table";

/** Core-only tables without optional feature slices */
export const coreTableFeatures = tableFeatures({});
export type CoreTableFeatures = typeof coreTableFeatures;

/** Tables with client-side column filtering */
export const filterableTableFeatures = tableFeatures({
  columnFilteringFeature,
  filteredRowModel: createFilteredRowModel(),
});
export type FilterableTableFeatures = typeof filterableTableFeatures;

/** Tables with column filtering, global search, and client-side sorting */
export const searchableSortableTableFeatures = tableFeatures({
  columnFilteringFeature,
  globalFilteringFeature,
  rowSortingFeature,
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  filterFns: {
    includesString: filterFn_includesString,
  },
});
export type SearchableSortableTableFeatures =
  typeof searchableSortableTableFeatures;

/** Virtualized data tables with column visibility, sizing, resizing, and ordering */
export const dataTableFeatures = tableFeatures({
  columnVisibilityFeature,
  columnSizingFeature,
  columnResizingFeature,
  columnOrderingFeature,
});
export type DataTableFeatures = typeof dataTableFeatures;

/** Virtualized data tables with visibility, sizing, resizing, ordering, and row selection */
export const selectableDataTableFeatures = tableFeatures({
  columnVisibilityFeature,
  columnSizingFeature,
  columnResizingFeature,
  columnOrderingFeature,
  rowSelectionFeature,
});
export type SelectableDataTableFeatures = typeof selectableDataTableFeatures;

export type DataTableInstance<TData extends RowData> =
  Table<DataTableFeatures, TData> | Table<SelectableDataTableFeatures, TData>;

export type DataTableRow<TData extends RowData> =
  Row<DataTableFeatures, TData> | Row<SelectableDataTableFeatures, TData>;

export type DataTableHeaderCell<TData extends RowData> =
  | Header<DataTableFeatures, TData, unknown>
  | Header<SelectableDataTableFeatures, TData, unknown>;

export type DataTableColumnDef<TData extends RowData> =
  | ColumnDef<DataTableFeatures, TData, unknown>
  | ColumnDef<SelectableDataTableFeatures, TData, unknown>;
