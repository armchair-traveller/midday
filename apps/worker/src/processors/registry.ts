import { createLoggerWithContext } from "@midday/logger";
import { isDevelopment } from "../utils/env";
import {
  getEnabledProcessorNames,
  loadProcessor,
  type WorkerProcessor,
} from "./manifest";

const logger = createLoggerWithContext("worker:registry");

/**
 * Only load processor modules for enabled features. Besides preventing jobs
 * from running, this keeps provider SDKs and their environment validation out
 * of the local worker's import path.
 */
const processorEntries = await Promise.all(
  getEnabledProcessorNames().map(async (jobName) => {
    const processor = await loadProcessor(jobName);
    return [jobName, processor] as const;
  }),
);

const processors = new Map<string, WorkerProcessor>(processorEntries);

if (isDevelopment()) {
  logger.info("Registered processors", {
    processors: Array.from(processors.keys()),
  });
}

/**
 * Get processor for a job name.
 */
export function getProcessor(jobName: string) {
  const processor = processors.get(jobName);
  if (!processor) {
    logger.error(
      `Processor not found for job: ${jobName}. Available processors:`,
      {
        availableProcessors: Array.from(processors.keys()),
      },
    );
  }
  return processor;
}

/**
 * Check if a processor exists for a job name.
 */
export function hasProcessor(jobName: string): boolean {
  return processors.has(jobName);
}
