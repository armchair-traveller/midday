import {
  createPlatformLinkTokenSchema,
  disconnectAppSchema,
  removeWhatsAppConnectionSchema,
  updateAppSettingsSchema,
} from "@api/schemas/apps";
import {
  createTRPCRouter,
  ownerProcedure,
  protectedProcedure,
} from "@api/trpc/init";
import {
  createPlatformLinkToken,
  disconnectApp,
  getApps,
  removeWhatsAppConnection,
  updateAppSettings,
  updateAppSettingsBulk,
} from "@midday/db/queries";
import { z } from "zod";

function sanitizeAppConfig(appId: string, config: unknown) {
  if (!config || typeof config !== "object") {
    return config;
  }

  const value = config as Record<string, unknown>;

  switch (appId) {
    case "telegram":
    case "whatsapp":
    case "sendblue":
      return { connections: value.connections ?? [] };
    case "slack":
      return {
        team_id: value.team_id,
        team_name: value.team_name,
        channel: value.channel,
        channel_id: value.channel_id,
        slack_configuration_url: value.slack_configuration_url,
        bot_user_id: value.bot_user_id,
      };
    case "xero":
      return {
        provider: value.provider,
        expiresAt: value.expiresAt,
        tenantId: value.tenantId,
        tenantName: value.tenantName,
        scope: value.scope,
      };
    case "quickbooks":
      return {
        provider: value.provider,
        expiresAt: value.expiresAt,
        realmId: value.realmId,
        companyName: value.companyName,
        scope: value.scope,
      };
    case "fortnox":
      return {
        provider: value.provider,
        expiresAt: value.expiresAt,
        companyId: value.companyId,
        companyName: value.companyName,
        scope: value.scope,
      };
    default:
      return null;
  }
}

export const appsRouter = createTRPCRouter({
  get: protectedProcedure.query(async ({ ctx: { db, teamId } }) => {
    const apps = await getApps(db, teamId!);

    return apps.map((app) => ({
      ...app,
      config: sanitizeAppConfig(app.app_id, app.config),
    }));
  }),

  disconnect: ownerProcedure
    .input(disconnectAppSchema)
    .mutation(async ({ ctx: { db, teamId }, input }) => {
      const { appId } = input;

      return disconnectApp(db, { appId, teamId: teamId! });
    }),

  update: ownerProcedure
    .input(updateAppSettingsSchema)
    .mutation(async ({ ctx: { db, teamId }, input }) => {
      const { appId, option } = input;

      return updateAppSettings(db, {
        appId,
        teamId: teamId!,
        option,
      });
    }),

  updateSettings: ownerProcedure
    .input(
      z.object({
        appId: z.string(),
        settings: z.array(
          z.object({
            id: z.string(),
            label: z.string().optional(),
            description: z.string().optional(),
            type: z.string().optional(),
            required: z.boolean().optional(),
            value: z.unknown(),
          }),
        ),
      }),
    )
    .mutation(async ({ ctx: { db, teamId }, input }) => {
      const { appId, settings } = input;

      return updateAppSettingsBulk(db, {
        appId,
        teamId: teamId!,
        settings,
      });
    }),

  removeWhatsAppConnection: ownerProcedure
    .input(removeWhatsAppConnectionSchema)
    .mutation(async ({ ctx: { db, teamId }, input }) => {
      const { phoneNumber } = input;

      return removeWhatsAppConnection(db, {
        teamId: teamId!,
        phoneNumber,
      });
    }),

  createPlatformLinkToken: ownerProcedure
    .input(createPlatformLinkTokenSchema)
    .mutation(async ({ ctx: { db, teamId, session }, input }) => {
      return createPlatformLinkToken(db, {
        provider: input.provider,
        teamId: teamId!,
        userId: session.user.id,
      });
    }),
});
