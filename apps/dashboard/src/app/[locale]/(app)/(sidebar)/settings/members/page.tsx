import type { Metadata } from "next";
import { TeamMembers } from "@/components/team-members";
import { HydrateClient, prefetch, trpc } from "@/trpc/server";

export const metadata: Metadata = {
  title: "Members | Midday",
};

export default function Members() {
  prefetch(trpc.team.members.queryOptions());

  return (
    <HydrateClient>
      <TeamMembers />
    </HydrateClient>
  );
}
