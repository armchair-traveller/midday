export type FatalProcessEvent = "uncaughtException" | "unhandledRejection";

type ProcessEventListener = (...args: unknown[]) => void;

export type ProcessEventTarget = {
  on(event: string, listener: ProcessEventListener): unknown;
  off(event: string, listener: ProcessEventListener): unknown;
};

type LifecycleRegistration = {
  dispose(): void;
};

type LifecycleRegistry = Record<symbol, LifecycleRegistration | undefined>;

type CleanupTask = {
  name: string;
  run(): Promise<unknown>;
};

type FatalShutdownOptions = {
  cleanupTasks: readonly CleanupTask[];
  exit(code: number): void;
  markExitCode(code: number): void;
  reportFatal(event: FatalProcessEvent, error: Error): void;
  reportCleanupError?(taskName: string, error: unknown): void;
  timeoutMs?: number;
  waitForTimeout?: (timeoutMs: number) => Promise<void>;
};

type RegisterProcessLifecycleOptions = {
  onFatal(event: FatalProcessEvent, reason: unknown): void | Promise<void>;
  onSignal(signal: "SIGINT" | "SIGTERM"): void | Promise<void>;
  processTarget: ProcessEventTarget;
  registry?: LifecycleRegistry;
};

const FATAL_SHUTDOWN_TIMEOUT_MS = 5_000;
const PROCESS_LIFECYCLE_REGISTRATION = Symbol.for(
  "@midday/worker/process-lifecycle-registration",
);

function waitForTimeout(timeoutMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, timeoutMs));
}

function toError(reason: unknown): Error {
  if (reason instanceof Error) {
    return reason;
  }

  if (typeof reason === "string") {
    return new Error(reason);
  }

  try {
    return new Error(JSON.stringify(reason));
  } catch {
    return new Error(String(reason));
  }
}

/**
 * Create a fail-stop handler for errors that escaped the active job promise.
 * Cleanup is best-effort and bounded because an in-flight processor may already
 * be hung or the process may be in an unsafe state.
 */
export function createFatalShutdownHandler({
  cleanupTasks,
  exit,
  markExitCode,
  reportFatal,
  reportCleanupError,
  timeoutMs = FATAL_SHUTDOWN_TIMEOUT_MS,
  waitForTimeout: wait = waitForTimeout,
}: FatalShutdownOptions): (
  event: FatalProcessEvent,
  reason: unknown,
) => Promise<void> {
  let shutdownStarted = false;

  return (event, reason) => {
    if (shutdownStarted) {
      exit(1);
      return Promise.resolve();
    }

    shutdownStarted = true;
    const error = toError(reason);

    try {
      markExitCode(1);
    } catch {
      // Continue to the explicit non-zero exit below.
    }

    try {
      reportFatal(event, error);
    } catch {
      // Fatal reporting must never prevent process termination.
    }

    const cleanupPromise = Promise.allSettled(
      cleanupTasks.map(async (task) => {
        try {
          await task.run();
        } catch (cleanupError) {
          try {
            reportCleanupError?.(task.name, cleanupError);
          } catch {
            // Cleanup reporting is also best-effort during fatal shutdown.
          }
        }
      }),
    );

    const deadlinePromise = Promise.resolve()
      .then(() => wait(timeoutMs))
      .catch(() => undefined);

    return Promise.race([cleanupPromise, deadlinePromise]).then(
      () => exit(1),
      () => exit(1),
    );
  };
}

/**
 * Register exactly one set of process lifecycle handlers. The registration is
 * stored on globalThis so Bun hot reloads can dispose handlers from the prior
 * module instance before installing replacements.
 */
export function registerProcessLifecycleHandlers({
  onFatal,
  onSignal,
  processTarget,
  registry = globalThis as unknown as LifecycleRegistry,
}: RegisterProcessLifecycleOptions): LifecycleRegistration {
  registry[PROCESS_LIFECYCLE_REGISTRATION]?.dispose();

  const handlers: Array<{
    event: string;
    listener: ProcessEventListener;
  }> = [
    {
      event: "SIGTERM",
      listener: () => {
        void onSignal("SIGTERM");
      },
    },
    {
      event: "SIGINT",
      listener: () => {
        void onSignal("SIGINT");
      },
    },
    {
      event: "uncaughtException",
      listener: (reason) => {
        void onFatal("uncaughtException", reason);
      },
    },
    {
      event: "unhandledRejection",
      listener: (reason) => {
        void onFatal("unhandledRejection", reason);
      },
    },
  ];

  for (const { event, listener } of handlers) {
    processTarget.on(event, listener);
  }

  const registration: LifecycleRegistration = {
    dispose() {
      for (const { event, listener } of handlers) {
        processTarget.off(event, listener);
      }

      if (registry[PROCESS_LIFECYCLE_REGISTRATION] === registration) {
        delete registry[PROCESS_LIFECYCLE_REGISTRATION];
      }
    },
  };

  registry[PROCESS_LIFECYCLE_REGISTRATION] = registration;
  return registration;
}
