"use client";

import { Button } from "@midday/ui/button";
import { Icons } from "@midday/ui/icons";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { revalidateInbox } from "@/actions/revalidate-action";
import { useInboxParams } from "@/hooks/use-inbox-params";
import { useRealtime } from "@/hooks/use-realtime";
import { useUserQuery } from "@/hooks/use-user";
import { useTRPC } from "@/trpc/client";
import { UploadZone } from "./inbox-upload-zone";

export function InboxGetStarted() {
  const { data: user } = useUserQuery();
  const { setParams } = useInboxParams();
  const queryClient = useQueryClient();
  const trpc = useTRPC();
  const router = useRouter();

  const handleUpload = async (inboxId?: string) => {
    await queryClient.invalidateQueries({
      queryKey: trpc.inbox.get.infiniteQueryKey(),
    });

    await revalidateInbox();
    router.refresh();

    if (inboxId) {
      setParams({ inboxId });
    }
  };

  useRealtime({
    channelName: "realtime_inbox_get_started",
    events: ["INSERT"],
    table: "inbox",
    filter: user?.teamId ? `team_id=eq.${user.teamId}` : undefined,
    onEvent: async (payload) => {
      if (payload.eventType === "INSERT") {
        await queryClient.invalidateQueries({
          queryKey: trpc.inbox.get.infiniteQueryKey(),
        });

        await revalidateInbox();
        router.refresh();

        const newItem = payload.new as { id?: string };
        if (newItem?.id) {
          setParams({ inboxId: newItem.id });
        }
      }
    },
  });

  return (
    <UploadZone onUploadComplete={handleUpload}>
      <div className="h-[calc(100vh-150px)] flex items-center justify-center">
        <div className="relative z-20 m-auto flex w-full max-w-[380px] flex-col">
          <div className="flex w-full flex-col relative items-center text-center">
            <Icons.Inbox2 className="mb-4 size-8 text-muted-foreground" />
            <div className="pb-4">
              <h2 className="font-medium text-lg">
                Upload receipts &amp; bills
              </h2>
              <p className="pt-2 pb-4 text-sm text-muted-foreground">
                Drag and drop PDFs or images anywhere here, or select files from
                your device to store and match them to your transactions.
              </p>
            </div>

            <Button
              type="button"
              onClick={() => document.getElementById("upload-files")?.click()}
            >
              Upload files
            </Button>
          </div>
        </div>
      </div>
    </UploadZone>
  );
}
