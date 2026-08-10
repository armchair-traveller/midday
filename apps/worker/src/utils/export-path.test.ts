import { describe, expect, test } from "bun:test";
import { createExportFileIdentity } from "./export-path";

describe("export storage paths", () => {
  test("maps every retry of one BullMQ job to the same object", () => {
    const first = createExportFileIdentity({
      prefix: "export",
      jobId: "transactions:team/job-1",
    });
    const retry = createExportFileIdentity({
      prefix: "export",
      jobId: "transactions:team/job-1",
    });

    expect(retry).toEqual(first);
    expect(first.fileName).not.toContain("/");
    expect(first.fileName).not.toContain(":");
  });

  test("does not collapse distinct job identities into one object", () => {
    const slashJob = createExportFileIdentity({
      prefix: "export",
      jobId: "transactions/team/job-1",
    });
    const colonJob = createExportFileIdentity({
      prefix: "export",
      jobId: "transactions:team:job-1",
    });

    expect(slashJob.fileName).not.toBe(colonJob.fileName);
  });

  test("uses separate namespaces for transaction and team exports", () => {
    const options = {
      jobId: "42",
    } as const;

    const transactions = createExportFileIdentity({
      ...options,
      prefix: "export",
    });
    const team = createExportFileIdentity({
      ...options,
      prefix: "team-export",
    });

    expect(transactions.fileName).not.toBe(team.fileName);
  });

  test("rejects a missing BullMQ job identity", () => {
    expect(() =>
      createExportFileIdentity({ prefix: "export", jobId: undefined }),
    ).toThrow("Export job must have an id");
  });
});
