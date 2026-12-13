"use client";

import { Button } from "@midday/ui/button";
import { Icons } from "@midday/ui/icons";
import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useState } from "react";
import { ExportTransactionsModal } from "@/components/modals/export-transactions-modal";
import { Portal } from "@/components/portal";
import { useTransactionTab } from "@/hooks/use-transaction-tab";
import { useTransactionsStore } from "@/store/transactions";

export function ExportBar() {
  const { tab } = useTransactionTab();
  const { rowSelectionByTab, setRowSelection } = useTransactionsStore();
  // ExportBar is only shown on review tab, so use review tab selection
  const rowSelection = rowSelectionByTab.review;
  const [isOpen, setOpen] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);

  const isReviewTab = tab === "review";
  const selectedCount = Object.keys(rowSelection).length;
  const hasManualSelection = selectedCount > 0;

  useEffect(() => {
    setOpen(isReviewTab);
    if (!isReviewTab) {
      setIsModalOpen(false);
    }
  }, [isReviewTab]);

  return (
    <>
      <Portal>
        <AnimatePresence>
          <motion.div
            className="h-12 fixed left-[50%] bottom-6 w-[400px] -ml-[200px] z-50"
            animate={{ y: isOpen ? 0 : 100 }}
            initial={{ y: 100 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
          >
            {/* Blur layer fades in separately to avoid backdrop-filter animation issues */}
            <motion.div
              className="absolute inset-0 mx-2 md:mx-0 backdrop-filter backdrop-blur-lg bg-[rgba(247,247,247,0.85)] dark:bg-[rgba(19,19,19,0.7)]"
              initial={{ opacity: 0 }}
              animate={{ opacity: isOpen ? 1 : 0 }}
              transition={{ duration: 0.15 }}
            />
            <div className="relative mx-2 md:mx-0 h-12 justify-between items-center flex pl-4 pr-2">
              <span className="text-sm">
                {selectedCount > 0
                  ? `${selectedCount} selected`
                  : "Select transactions to export"}
              </span>

              <div className="flex items-center space-x-2">
                {hasManualSelection && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground"
                    onClick={() => setRowSelection("review", {})}
                  >
                    Deselect
                  </Button>
                )}

                <Button
                  onClick={() => setIsModalOpen(true)}
                  disabled={selectedCount === 0}
                  className="gap-2"
                >
                  <Icons.FolderZip className="size-4" />
                  <span>Export</span>
                </Button>
              </div>
            </div>
          </motion.div>
        </AnimatePresence>
      </Portal>

      <ExportTransactionsModal
        isOpen={isModalOpen}
        onOpenChange={setIsModalOpen}
      />
    </>
  );
}
