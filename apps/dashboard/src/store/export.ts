import { create } from "zustand";
import type { InlineJobStatus } from "@/hooks/use-job-status";

export type ExportType = "file" | "team-data";

export interface ExportData {
  runId?: string;
  accessToken?: string;
  /** Type of export: "file" for vault storage, "team-data" for full workspace export */
  exportType?: ExportType;
  /** Immediate status when export executed inline without a background queue */
  status?: InlineJobStatus;
  /** Immediate export result metadata when executed inline */
  result?: unknown;
}

interface ExportState {
  exportData?: ExportData;
  isExporting: boolean;
  exportingTransactionIds: string[];
  setExportData: (exportData?: ExportData) => void;
  setIsExporting: (isExporting: boolean) => void;
  setExportingTransactionIds: (ids: string[]) => void;
}

export const useExportStore = create<ExportState>()((set) => ({
  exportData: undefined,
  isExporting: false,
  exportingTransactionIds: [],
  setExportData: (exportData) => set({ exportData }),
  setIsExporting: (isExporting) => set({ isExporting }),
  setExportingTransactionIds: (exportingTransactionIds) =>
    set({ exportingTransactionIds }),
}));
