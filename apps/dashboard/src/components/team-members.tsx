import { Suspense } from "react";
import { DataTable as MembersTable } from "./tables/members";
import { PendingInvitesSkeleton } from "./tables/pending-invites/skeleton";

export function TeamMembers() {
  return (
    <div className="space-y-4">
      <div className="border-b-[1px] pb-4">
        <h2 className="text-sm font-medium">Team Members</h2>
      </div>

      <Suspense fallback={<PendingInvitesSkeleton />}>
        <MembersTable />
      </Suspense>
    </div>
  );
}
