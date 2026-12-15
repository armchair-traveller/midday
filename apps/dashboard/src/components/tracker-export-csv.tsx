import { Button } from "@midday/ui/button";
import { Calendar } from "@midday/ui/calendar";
import {
  DropdownMenuGroup,
  DropdownMenuPortal,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@midday/ui/dropdown-menu";
import { useQueryClient } from "@tanstack/react-query";
import { endOfMonth, format, parseISO, startOfMonth } from "date-fns";
import Papa from "papaparse";
import { useState } from "react";
import type { DateRange } from "react-day-picker";
import { useUserQuery } from "@/hooks/use-user";
import { useTRPC } from "@/trpc/client";
import { secondsToHoursAndMinutes } from "@/utils/format";

type Props = {
  name: string;
  projectId: string;
};

export function TrackerExportCSV({ name, projectId }: Props) {
  const trpc = useTRPC();
  const { data: user } = useUserQuery();
  const queryClient = useQueryClient();
  const [date, setDate] = useState<DateRange | undefined>({
    from: startOfMonth(new Date()),
    to: endOfMonth(new Date()),
  });

  async function downloadCSV() {
    if (!date?.from || !date?.to) return;

    const queryOptions = trpc.trackerEntries.byRange.queryOptions({
      from: format(date.from, "yyyy-MM-dd"),
      to: format(date.to, "yyyy-MM-dd"),
      projectId,
    });

    const data = await queryClient.fetchQuery(queryOptions);

    const entries = Object.values(data?.result ?? {}).flat();

    const formattedData = entries.map((item) => {
      const formattedItem: Record<string, string | null> = {
        Date: item.date
          ? format(parseISO(item.date), user?.dateFormat ?? "P")
          : "",
        Description: item.description ?? null,
        Time: secondsToHoursAndMinutes(item.duration ?? 0),
        Assigned: item.user?.fullName ?? null,
      };

      return formattedItem;
    });

    const totalTimeInSeconds = data?.meta?.totalDuration ?? 0;

    const dataWithFooter = [
      ...(formattedData ?? []),
      {
        Date: "Total Time",
        Assigned: null,
        Description: null,
        Time: secondsToHoursAndMinutes(totalTimeInSeconds),
      },
    ];

    const csv = Papa.unparse(dataWithFooter);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.href = url;

    link.setAttribute("download", `${name}.csv`);

    document.body.appendChild(link);
    link.click();

    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  return (
    <DropdownMenuGroup>
      <DropdownMenuSub>
        <DropdownMenuSubTrigger>Export</DropdownMenuSubTrigger>
        <DropdownMenuPortal>
          <DropdownMenuSubContent>
            <Calendar
              mode="range"
              selected={date}
              onSelect={setDate}
              disabled={(date) => date > new Date()}
              defaultMonth={date?.from}
              weekStartsOn={user?.weekStartsOnMonday ? 1 : 0}
            />

            <div className="p-4 space-y-4">
              <Button
                onClick={downloadCSV}
                className="w-full"
                disabled={!date?.from || !date?.to}
                data-track="Tracker Exported"
              >
                Export
              </Button>
            </div>
          </DropdownMenuSubContent>
        </DropdownMenuPortal>
      </DropdownMenuSub>
    </DropdownMenuGroup>
  );
}
