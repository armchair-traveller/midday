import { describe, expect, mock, test } from "bun:test";
import { EventEmitter } from "node:events";
import {
  createFatalShutdownHandler,
  type FatalProcessEvent,
  type ProcessEventTarget,
  registerProcessLifecycleHandlers,
} from "./process-lifecycle";

describe("fatal process shutdown", () => {
  test("runs bounded cleanup and exits non-zero", async () => {
    const events: string[] = [];
    const neverCompletes = new Promise<void>(() => {});
    const handler = createFatalShutdownHandler({
      cleanupTasks: [
        {
          name: "workers",
          run: async () => {
            events.push("force-close-workers");
            await neverCompletes;
          },
        },
        {
          name: "database",
          run: async () => {
            events.push("close-database");
          },
        },
      ],
      markExitCode: (code) => events.push(`exit-code:${code}`),
      reportFatal: (event, error) =>
        events.push(`fatal:${event}:${error.message}`),
      waitForTimeout: async (timeoutMs) => {
        events.push(`timeout:${timeoutMs}`);
      },
      timeoutMs: 25,
      exit: (code) => events.push(`exit:${code}`),
    });

    await handler("uncaughtException", new Error("stream exploded"));

    expect(events).toContain("exit-code:1");
    expect(events).toContain("fatal:uncaughtException:stream exploded");
    expect(events).toContain("force-close-workers");
    expect(events).toContain("close-database");
    expect(events).toContain("timeout:25");
    expect(events.at(-1)).toBe("exit:1");
  });

  test("a second fatal event exits immediately", async () => {
    let releaseDeadline: (() => void) | undefined;
    const exits: number[] = [];
    const handler = createFatalShutdownHandler({
      cleanupTasks: [
        {
          name: "workers",
          run: () => new Promise<void>(() => {}),
        },
      ],
      markExitCode: mock(() => {}),
      reportFatal: mock(() => {}),
      waitForTimeout: () =>
        new Promise<void>((resolve) => {
          releaseDeadline = resolve;
        }),
      exit: (code) => exits.push(code),
    });

    const firstShutdown = handler("unhandledRejection", "first");
    await handler("uncaughtException", new Error("second"));

    expect(exits).toEqual([1]);

    releaseDeadline?.();
    await firstShutdown;
    expect(exits).toEqual([1, 1]);
  });
});

describe("process lifecycle registration", () => {
  test("replaces hot-reloaded handlers instead of accumulating listeners", () => {
    const processTarget = new EventEmitter();
    const registry = {};
    const firstSignals: string[] = [];
    const secondSignals: string[] = [];
    const firstFatals: FatalProcessEvent[] = [];
    const secondFatals: FatalProcessEvent[] = [];

    const first = registerProcessLifecycleHandlers({
      processTarget: processTarget as ProcessEventTarget,
      registry,
      onSignal: (signal) => {
        firstSignals.push(signal);
      },
      onFatal: (event) => {
        firstFatals.push(event);
      },
    });
    const second = registerProcessLifecycleHandlers({
      processTarget: processTarget as ProcessEventTarget,
      registry,
      onSignal: (signal) => {
        secondSignals.push(signal);
      },
      onFatal: (event) => {
        secondFatals.push(event);
      },
    });

    expect(processTarget.listenerCount("SIGTERM")).toBe(1);
    expect(processTarget.listenerCount("SIGINT")).toBe(1);
    expect(processTarget.listenerCount("uncaughtException")).toBe(1);
    expect(processTarget.listenerCount("unhandledRejection")).toBe(1);

    processTarget.emit("SIGTERM");
    processTarget.emit("uncaughtException", new Error("boom"));

    expect(firstSignals).toEqual([]);
    expect(firstFatals).toEqual([]);
    expect(secondSignals).toEqual(["SIGTERM"]);
    expect(secondFatals).toEqual(["uncaughtException"]);

    first.dispose();
    expect(processTarget.listenerCount("SIGTERM")).toBe(1);

    second.dispose();
    expect(processTarget.listenerCount("SIGTERM")).toBe(0);
    expect(processTarget.listenerCount("uncaughtException")).toBe(0);
  });
});
