"use client";

import { Button } from "@midday/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@midday/ui/card";
import { useToast } from "@midday/ui/use-toast";
import { useMutation } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import { extractInlineJobPayload } from "@/hooks/use-job-status";
import { useExportStore } from "@/store/export";
import { useTRPC } from "@/trpc/client";

export function ExportAllData() {
  const trpc = useTRPC();
  const { toast } = useToast();
  const { exportData, setExportData } = useExportStore();

  const mutation = useMutation(
    trpc.team.exportAllData.mutationOptions({
      onSuccess: (data) => {
        const inline = extractInlineJobPayload(data);
        const result =
          inline.result ??
          (data.fullPath && data.fileName
            ? {
                filePath: data.fullPath,
                fullPath: data.fullPath,
                fileName: data.fileName,
                totalItems: data.totalItems ?? 0,
              }
            : undefined);

        setExportData({
          runId: inline.id ?? data.id,
          exportType: "team-data",
          status: inline.status ?? data.status,
          result,
        });
      },
      onError: (error) => {
        setExportData(undefined);
        toast({
          duration: 4000,
          variant: "error",
          title: "Export failed",
          description:
            error.message ||
            "Could not export workspace data. Please try again.",
        });
      },
    }),
  );

  const busy = mutation.isPending || !!exportData?.runId;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Export all data</CardTitle>
        <CardDescription>
          Download a ZIP containing every transaction, invoice, customer,
          document, and tracker entry for your team. The file will appear in
          your vault under Exports when it&apos;s ready.
        </CardDescription>
      </CardHeader>
      <CardFooter>
        <Button onClick={() => mutation.mutate()} disabled={busy}>
          {busy ? (
            <>
              <LoaderCircle className="size-4 animate-spin mr-2" />
              Exporting…
            </>
          ) : (
            "Export"
          )}
        </Button>
      </CardFooter>
    </Card>
  );
}
