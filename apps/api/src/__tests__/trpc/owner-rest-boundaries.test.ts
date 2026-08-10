import { describe, expect, test } from "bun:test";
import { ownerAuthorizationMiddleware } from "@api/rest/middleware";
import type { Context } from "@api/rest/types";
import type { Scope } from "@api/utils/scopes";
import { OpenAPIHono } from "@hono/zod-openapi";

function createOwnerRoute(scopes: Scope[]) {
  const app = new OpenAPIHono<Context>();
  app.use("*", async (c, next) => {
    c.set("teamRole", "owner");
    c.set("scopes", scopes);
    await next();
  });
  for (const middleware of ownerAuthorizationMiddleware) {
    app.use("*", middleware);
  }
  app.get("/", (c) => c.json({ ok: true }));
  return app;
}

describe("REST owner write boundary", () => {
  test("rejects a read-only token even when its user is an owner", async () => {
    const response = await createOwnerRoute(["teams.read"]).request("/");

    expect(response.status).toBe(403);
  });

  test("allows an owner token with teams.write", async () => {
    const response = await createOwnerRoute(["teams.write"]).request("/");

    expect(response.status).toBe(200);
  });

  const ownerRouteContracts = [
    ["Fortnox install", "../../rest/routers/apps/fortnox/install-url.ts"],
    ["Gmail install", "../../rest/routers/apps/gmail/install-url.ts"],
    ["Outlook install", "../../rest/routers/apps/outlook/install-url.ts"],
    ["QuickBooks install", "../../rest/routers/apps/quickbooks/install-url.ts"],
    ["Slack install", "../../rest/routers/apps/slack/install-url.ts"],
    ["Xero install", "../../rest/routers/apps/xero/install-url.ts"],
  ] as const;

  for (const [name, path] of ownerRouteContracts) {
    test(`${name} is wired to the owner write middleware`, async () => {
      const source = await Bun.file(new URL(path, import.meta.url)).text();

      expect(source).toContain('app.use("*", ...ownerMiddleware)');
    });
  }

  test("Stripe connect and disconnect are wired to the owner write middleware", async () => {
    const source = await Bun.file(
      new URL("../../rest/routers/invoice-payments.ts", import.meta.url),
    ).text();

    expect(source).toContain('app.use("/connect-stripe", ...ownerMiddleware)');
    expect(source).toContain(
      'app.use("/disconnect-stripe", ...ownerMiddleware)',
    );
  });
});
