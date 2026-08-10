import { z } from "zod";

const inboxSchedulerPayloadSchema = z.object({
  teamId: z.string().uuid(),
  id: z.string().uuid(),
});

export function encodeInboxSchedulerExternalId(payload: {
  teamId: string;
  id: string;
}): string {
  const parsed = inboxSchedulerPayloadSchema.parse(payload);
  return `${parsed.teamId}:${parsed.id}`;
}

export function decodeInboxSchedulerExternalId(externalId: string): {
  teamId: string;
  id: string;
} {
  const parts = externalId.split(":");

  if (parts.length !== 2) {
    throw new Error("Invalid inbox scheduler identity");
  }

  return inboxSchedulerPayloadSchema.parse({
    teamId: parts[0],
    id: parts[1],
  });
}
