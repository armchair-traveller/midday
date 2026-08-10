import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createCallerFactory } from "../../trpc/init";
import { accountingRouter } from "../../trpc/routers/accounting";
import { apiKeysRouter } from "../../trpc/routers/api-keys";
import { appsRouter } from "../../trpc/routers/apps";
import { bankConnectionsRouter } from "../../trpc/routers/bank-connections";
import { bankingRouter } from "../../trpc/routers/banking";
import { inboxAccountsRouter } from "../../trpc/routers/inbox-accounts";
import { invoicePaymentsRouter } from "../../trpc/routers/invoice-payments";
import { oauthApplicationsRouter } from "../../trpc/routers/oauth-applications";
import { teamRouter } from "../../trpc/routers/team";
import { createTestContext } from "../helpers/test-context";
import { type MockFn, mockDb, mocks } from "../setup";

const TEST_UUID = "a1b2c3d4-e5f6-4789-a012-345678901234";

const callers = {
  accounting: createCallerFactory(accountingRouter)(createTestContext()),
  apiKeys: createCallerFactory(apiKeysRouter)(createTestContext()),
  apps: createCallerFactory(appsRouter)(createTestContext()),
  bankConnections: createCallerFactory(bankConnectionsRouter)(
    createTestContext(),
  ),
  banking: createCallerFactory(bankingRouter)(createTestContext()),
  inboxAccounts: createCallerFactory(inboxAccountsRouter)(createTestContext()),
  invoicePayments: createCallerFactory(invoicePaymentsRouter)(
    createTestContext(),
  ),
  oauthApplications: createCallerFactory(oauthApplicationsRouter)(
    createTestContext(),
  ),
  team: createCallerFactory(teamRouter)(createTestContext()),
};

const privilegedResolverEffects: MockFn[] = [
  mocks.deleteApp,
  mocks.disconnectApp,
  mocks.updateAppSettings,
  mocks.updateAppSettingsBulk,
  mocks.removeWhatsAppConnection,
  mocks.createPlatformLinkToken,
  mocks.getApiKeysByTeam,
  mocks.upsertApiKey,
  mocks.deleteApiKey,
  mocks.getBankConnections,
  mocks.createBankConnection,
  mocks.deleteBankConnection,
  mocks.addProviderAccounts,
  mocks.reconnectBankConnection,
  mocks.plaidLinkTokenCreate,
  mocks.plaidItemPublicTokenExchange,
  mocks.gocardlessBuildLink,
  mocks.gocardlessCreateEndUserAgreement,
  mocks.getInstitutionById,
  mocks.enableBankingAuthenticate,
  mocks.enableBankingExchangeCode,
  mocks.providerGetAccounts,
  mocks.inboxConnectorConnect,
  mocks.inboxConnectorExchangeCodeForAccount,
  mocks.deleteInboxAccount,
  mocks.getOAuthApplicationsByTeam,
  mocks.createOAuthApplication,
  mocks.getOAuthApplicationById,
  mocks.updateOAuthApplication,
  mocks.deleteOAuthApplication,
  mocks.regenerateClientSecret,
  mocks.updateOAuthApplicationStatus,
  mocks.claimDCRApplication,
  mocks.createAuthorizationCode,
  mocks.getInvoiceById,
  mocks.getTeamById,
  mocks.updateInvoice,
  mocks.updateTeam,
  mocks.hasTeamAccess,
  mocks.deleteTeam,
  mocks.getTeamMemberRole,
  mocks.getTeamMembersByTeamId,
  mocks.deleteTeamMember,
  mocks.updateTeamMember,
  mocks.getTeamInvites,
  mocks.createTeamInvites,
  mocks.deleteTeamInvite,
  mocks.triggerJob,
  mocks.triggerTask,
  mocks.deleteSchedule,
  mocks.resendEmailsSend,
];

type MemberDenialCase = {
  name: string;
  call: () => Promise<unknown>;
};

const memberDenialCases: MemberDenialCase[] = [
  // Integration app mutations
  {
    name: "disconnect an integration app",
    call: () => callers.apps.disconnect({ appId: "slack" }),
  },
  {
    name: "update an integration app option",
    call: () =>
      callers.apps.update({
        appId: "slack",
        option: { id: "notifications", value: true },
      }),
  },
  {
    name: "bulk update integration app settings",
    call: () =>
      callers.apps.updateSettings({
        appId: "slack",
        settings: [{ id: "notifications", value: true }],
      }),
  },
  {
    name: "remove a WhatsApp connection",
    call: () =>
      callers.apps.removeWhatsAppConnection({ phoneNumber: "+15551234567" }),
  },
  {
    name: "create a platform link token",
    call: () => callers.apps.createPlatformLinkToken({ provider: "slack" }),
  },

  // API key lifecycle
  {
    name: "list API keys",
    call: () => callers.apiKeys.get(),
  },
  {
    name: "create or update an API key",
    call: () => callers.apiKeys.upsert({ name: "Restricted key", scopes: [] }),
  },
  {
    name: "delete an API key",
    call: () => callers.apiKeys.delete({ id: "api-key-id" }),
  },

  // Stored bank connection lifecycle
  {
    name: "list raw bank connections",
    call: () => callers.bankConnections.get({}),
  },
  {
    name: "create a bank connection",
    call: () =>
      callers.bankConnections.create({ provider: "plaid", accounts: [] }),
  },
  {
    name: "delete a bank connection",
    call: () => callers.bankConnections.delete({ id: "connection-id" }),
  },
  {
    name: "add accounts to a bank connection",
    call: () =>
      callers.bankConnections.addAccounts({
        connectionId: TEST_UUID,
        accounts: [],
      }),
  },
  {
    name: "reconnect a bank connection",
    call: () =>
      callers.bankConnections.reconnect({
        referenceId: "old-reference",
        newReferenceId: "new-reference",
        expiresAt: "2027-01-01T00:00:00.000Z",
      }),
  },

  // External banking provider lifecycle, including ownerOrInternalProcedure
  {
    name: "create a Plaid link token",
    call: () => callers.banking.plaidLink({}),
  },
  {
    name: "exchange a Plaid public token",
    call: () => callers.banking.plaidExchange({ token: "public-token" }),
  },
  {
    name: "create a GoCardless link",
    call: () =>
      callers.banking.gocardlessLink({
        institutionId: "institution-id",
        agreement: "agreement-id",
        redirect: "https://example.com/callback",
      }),
  },
  {
    name: "create a GoCardless end-user agreement",
    call: () =>
      callers.banking.gocardlessAgreement({
        institutionId: "institution-id",
        transactionTotalDays: 90,
      }),
  },
  {
    name: "create an Enable Banking link",
    call: () =>
      callers.banking.enablebankingLink({
        institutionId: "institution-id",
        state: "state",
      }),
  },
  {
    name: "exchange an Enable Banking code",
    call: () =>
      callers.banking.enablebankingExchange({ code: "authorization-code" }),
  },
  {
    name: "read provider accounts through the owner-or-internal boundary",
    call: () => callers.banking.getProviderAccounts({ provider: "plaid" }),
  },

  // Accounting and inbox connection lifecycle
  {
    name: "disconnect an accounting provider",
    call: () => callers.accounting.disconnect({ providerId: "xero" }),
  },
  {
    name: "connect an inbox account",
    call: () => callers.inboxAccounts.connect({ provider: "gmail" }),
  },
  {
    name: "exchange an inbox provider code",
    call: () =>
      callers.inboxAccounts.exchangeCodeForAccount({
        provider: "gmail",
        code: "authorization-code",
      }),
  },
  {
    name: "delete an inbox account",
    call: () => callers.inboxAccounts.delete({ id: "inbox-account-id" }),
  },

  // OAuth application lifecycle
  {
    name: "list OAuth applications",
    call: () => callers.oauthApplications.list(),
  },
  {
    name: "create an OAuth application",
    call: () =>
      callers.oauthApplications.create({
        name: "Restricted application",
        redirectUris: ["https://example.com/callback"],
        scopes: [],
        isPublic: false,
      }),
  },
  {
    name: "get an OAuth application",
    call: () => callers.oauthApplications.get({ id: TEST_UUID }),
  },
  {
    name: "update an OAuth application",
    call: () =>
      callers.oauthApplications.update({ id: TEST_UUID, name: "Updated" }),
  },
  {
    name: "delete an OAuth application",
    call: () => callers.oauthApplications.delete({ id: TEST_UUID }),
  },
  {
    name: "regenerate an OAuth client secret",
    call: () => callers.oauthApplications.regenerateSecret({ id: TEST_UUID }),
  },
  {
    name: "change an OAuth application approval status",
    call: () =>
      callers.oauthApplications.updateApprovalStatus({
        id: TEST_UUID,
        status: "pending",
      }),
  },
  {
    name: "authorize OAuth access for a team",
    call: () => {
      mockDb.query.users.findFirst.mockImplementation(() =>
        Promise.resolve({
          id: "test-user-id",
          teamId: TEST_UUID,
          email: "test@example.com",
          usersOnTeams: [
            { id: "membership-1", teamId: TEST_UUID, role: "member" },
          ],
        }),
      );
      mocks.getOAuthApplicationByClientId.mockReset();
      mocks.getOAuthApplicationByClientId.mockImplementation(() =>
        Promise.resolve({
          id: TEST_UUID,
          active: true,
          teamId: null,
          isPublic: false,
          redirectUris: ["https://example.com/callback"],
          scopes: ["transactions.read"],
        }),
      );

      const caller = createCallerFactory(oauthApplicationsRouter)(
        createTestContext({ teamId: TEST_UUID }),
      );

      return caller.authorize({
        clientId: "restricted-client",
        decision: "allow",
        scopes: ["transactions.read"],
        redirectUri: "https://example.com/callback",
        teamId: TEST_UUID,
      });
    },
  },

  // Invoice payment and Stripe lifecycle
  {
    name: "request a Stripe Connect URL",
    call: () => callers.invoicePayments.getConnectUrl(),
  },
  {
    name: "disconnect Stripe",
    call: () => callers.invoicePayments.disconnectStripe(),
  },
  {
    name: "refund an invoice payment",
    call: () => callers.invoicePayments.refundPayment({ invoiceId: TEST_UUID }),
  },

  // Team governance, invitations, currency migration, and export
  {
    name: "update team settings",
    call: () => callers.team.update({ name: "Restricted Team" }),
  },
  {
    name: "delete the team",
    call: () => callers.team.delete({ teamId: "test-team-id" }),
  },
  {
    name: "delete a team member",
    call: () =>
      callers.team.deleteMember({
        teamId: "test-team-id",
        userId: "other-user-id",
      }),
  },
  {
    name: "change a team member role",
    call: () =>
      callers.team.updateMember({
        teamId: "test-team-id",
        userId: "other-user-id",
        role: "owner",
      }),
  },
  {
    name: "inspect team invitations",
    call: () => callers.team.teamInvites(),
  },
  {
    name: "invite a team member",
    call: () =>
      callers.team.invite([{ email: "invitee@example.com", role: "member" }]),
  },
  {
    name: "delete a team invitation",
    call: () => callers.team.deleteInvite({ id: "invite-id" }),
  },
  {
    name: "change the team's base currency",
    call: () => callers.team.updateBaseCurrency({ baseCurrency: "EUR" }),
  },
  {
    name: "export all team data",
    call: () => callers.team.exportAllData(),
  },
];

function setLiveRole(role: "owner" | "member") {
  mockDb.query.users.findFirst.mockImplementation(() =>
    Promise.resolve({
      id: "test-user-id",
      teamId: "test-team-id",
      email: "test@example.com",
      usersOnTeams: [{ id: "membership-1", teamId: "test-team-id", role }],
    }),
  );
}

describe("owner-only router boundaries", () => {
  beforeEach(() => {
    mockDb.query.users.findFirst.mockReset();
    setLiveRole("member");
    mocks.getApiKeysByTeam.mockClear();
    mocks.getBankConnections.mockClear();
    mocks.getOAuthApplicationsByTeam.mockClear();
    mocks.getTeamInvites.mockClear();
  });

  afterEach(() => {
    mockDb.query.users.findFirst.mockReset();
    setLiveRole("owner");
  });

  test("members cannot list API keys", async () => {
    const caller = createCallerFactory(apiKeysRouter)(createTestContext());

    await expect(caller.get()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.getApiKeysByTeam).not.toHaveBeenCalled();
  });

  test("members cannot read raw bank connections", async () => {
    const caller = createCallerFactory(bankConnectionsRouter)(
      createTestContext(),
    );

    await expect(caller.get({})).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.getBankConnections).not.toHaveBeenCalled();
  });

  test("members cannot list OAuth applications", async () => {
    const caller = createCallerFactory(oauthApplicationsRouter)(
      createTestContext(),
    );

    await expect(caller.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mocks.getOAuthApplicationsByTeam).not.toHaveBeenCalled();
  });

  test("members cannot inspect team invitations", async () => {
    const caller = createCallerFactory(teamRouter)(createTestContext());

    await expect(caller.teamInvites()).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect(mocks.getTeamInvites).not.toHaveBeenCalled();
  });
});

describe("live non-owner member denial matrix", () => {
  beforeEach(() => {
    mockDb.query.users.findFirst.mockReset();
    setLiveRole("member");
  });

  afterEach(() => {
    mockDb.query.users.findFirst.mockReset();
    setLiveRole("owner");
  });

  for (const denialCase of memberDenialCases) {
    test(`members cannot ${denialCase.name}`, async () => {
      for (const effect of privilegedResolverEffects) {
        effect.mockClear();
      }

      await expect(denialCase.call()).rejects.toMatchObject({
        code: "FORBIDDEN",
      });

      for (const effect of privilegedResolverEffects) {
        expect(effect).not.toHaveBeenCalled();
      }
    });
  }
});
