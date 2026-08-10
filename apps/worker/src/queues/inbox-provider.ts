import { Queue } from "bullmq";
import { inboxProviderQueueConfig } from "./inbox.config";

/**
 * Inbox provider queue instance. It lives in a separate module so a local
 * worker with provider ingestion disabled never initializes its Redis queue.
 */
export const inboxProviderQueue = new Queue(
  "inbox-provider",
  inboxProviderQueueConfig.queueOptions,
);
