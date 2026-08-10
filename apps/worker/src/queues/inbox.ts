import { Queue } from "bullmq";
import { inboxQueueConfig } from "./inbox.config";

/**
 * Inbox queue instance
 * Used for enqueueing jobs from other parts of the codebase
 * Configuration is defined in inbox.config.ts
 */
export const inboxQueue = new Queue("inbox", inboxQueueConfig.queueOptions);
