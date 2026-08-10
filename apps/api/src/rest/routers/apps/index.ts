import { withRuntimeFeature } from "@api/rest/middleware";
import type { Context } from "@api/rest/types";
import { isRuntimeFeatureEnabled } from "@api/utils/runtime-features";
import { OpenAPIHono } from "@hono/zod-openapi";

const app = new OpenAPIHono<Context>();

app.use("/slack/*", withRuntimeFeature("bots"));
app.use("/gmail/*", withRuntimeFeature("inboxProviders"));
app.use("/outlook/*", withRuntimeFeature("inboxProviders"));
app.use("/xero/*", withRuntimeFeature("accounting"));
app.use("/quickbooks/*", withRuntimeFeature("accounting"));
app.use("/fortnox/*", withRuntimeFeature("accounting"));

if (isRuntimeFeatureEnabled("bots")) {
  const { slackRouter } = await import("./slack");
  app.route("/slack", slackRouter);
}

if (isRuntimeFeatureEnabled("inboxProviders")) {
  const [{ gmailRouter }, { outlookRouter }] = await Promise.all([
    import("./gmail"),
    import("./outlook"),
  ]);
  app.route("/gmail", gmailRouter);
  app.route("/outlook", outlookRouter);
}

if (isRuntimeFeatureEnabled("accounting")) {
  const [{ fortnoxRouter }, { quickbooksRouter }, { xeroRouter }] =
    await Promise.all([
      import("./fortnox"),
      import("./quickbooks"),
      import("./xero"),
    ]);
  app.route("/xero", xeroRouter);
  app.route("/quickbooks", quickbooksRouter);
  app.route("/fortnox", fortnoxRouter);
}

export { app as appsRouter };
