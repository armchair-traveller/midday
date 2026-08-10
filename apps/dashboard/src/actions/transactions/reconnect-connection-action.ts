"use server";

import { LogEvents } from "@midday/events/events";
import type { ReconnectConnectionPayload } from "@midday/jobs/schema";
import { tasks } from "@trigger.dev/sdk";
import { z } from "zod";
import { authActionClient } from "@/actions/safe-action";
import { getQueryClient, trpc } from "@/trpc/server";

export const reconnectConnectionAction = authActionClient
  .schema(
    z.object({
      connectionId: z.string().uuid(),
      provider: z.enum(["plaid", "teller", "gocardless", "enablebanking"]),
    }),
  )
  .metadata({
    name: "reconnect-connection",
    track: {
      event: LogEvents.ReconnectConnection.name,
      channel: LogEvents.ReconnectConnection.channel,
    },
  })
  .action(
    async ({ parsedInput: { connectionId, provider }, ctx: { teamId } }) => {
      const queryClient = getQueryClient();
      const connections = await queryClient.fetchQuery(
        trpc.bankConnections.get.queryOptions(),
      );
      const ownsConnection = connections?.some(
        (connection) =>
          connection.id === connectionId && connection.provider === provider,
      );

      if (!ownsConnection) {
        throw new Error("Connection not found");
      }

      const event = await tasks.trigger("reconnect-connection", {
        teamId: teamId!,
        connectionId,
        provider,
      } satisfies ReconnectConnectionPayload);

      return event;
    },
  );
