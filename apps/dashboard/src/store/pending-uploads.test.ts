import { beforeEach, describe, expect, test } from "bun:test";
import { usePendingUploadsStore } from "./pending-uploads";

describe("pending upload tracking", () => {
  beforeEach(() => {
    usePendingUploadsStore.getState().reset();
  });

  test("removes only uploads whose processing failed to start", () => {
    const store = usePendingUploadsStore.getState();
    store.addPending(["existing-upload", "failed-upload"]);

    store.removePending(["failed-upload", "unknown-upload"]);

    expect(usePendingUploadsStore.getState().pendingIds).toEqual({
      "existing-upload": { pending: true, isMatch: false },
    });
    expect(usePendingUploadsStore.getState().getState()).toEqual({
      isAllComplete: false,
      hasPending: true,
      matchCount: 0,
      totalCount: 1,
    });
  });
});
