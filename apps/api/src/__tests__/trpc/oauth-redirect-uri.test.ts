import { describe, expect, test } from "bun:test";
import {
  authorizeOAuthApplicationSchema,
  createOAuthApplicationSchema,
  getApplicationInfoSchema,
  updateOAuthApplicationSchema,
} from "../../schemas/oauth-applications";
import {
  dcrRequestSchema,
  oauthAuthorizationDecisionSchema,
  oauthAuthorizationRequestSchema,
  oauthTokenRequestSchema,
} from "../../schemas/oauth-flow";
import {
  isRegisteredOAuthRedirectUri,
  isValidOAuthRedirectUri,
} from "../../utils/oauth-redirect-uri";

const TEAM_ID = "123e4567-e89b-12d3-a456-426614174000";

const validRedirectUris = [
  "https://client.example/callback",
  "http://localhost:49152/callback",
  "http://127.0.0.1:49152/callback",
  "http://[::1]:49152/callback",
  "com.example.midday:/oauth2redirect",
  "com.example.midday://oauth/callback",
];

const invalidRedirectUris = [
  "http://client.example/callback",
  "http://localhost.evil.example/callback",
  "https://user:password@client.example/callback",
  "https://client.example/callback#fragment",
  "javascript:alert(document.domain)",
  "data:text/html,<script>alert(1)</script>",
  "file:///etc/passwd",
  "chrome-extension://abcdefghijklmnop/callback",
  "myapp://callback",
];

describe("OAuth redirect URI validation", () => {
  test.each(validRedirectUris)("accepts %s", (redirectUri) => {
    expect(isValidOAuthRedirectUri(redirectUri)).toBe(true);
  });

  test.each(invalidRedirectUris)("rejects %s", (redirectUri) => {
    expect(isValidOAuthRedirectUri(redirectUri)).toBe(false);
  });

  test("revalidates registered redirect URIs from legacy rows", () => {
    expect(
      isRegisteredOAuthRedirectUri(
        ["javascript:alert(document.domain)"],
        "javascript:alert(document.domain)",
      ),
    ).toBe(false);
    expect(
      isRegisteredOAuthRedirectUri(
        ["https://client.example/callback"],
        "https://client.example/callback",
      ),
    ).toBe(true);
  });

  const schemaInputs = [
    {
      name: "owner create",
      parse: (redirectUri: string) =>
        createOAuthApplicationSchema.safeParse({
          name: "Test client",
          redirectUris: [redirectUri],
        }),
    },
    {
      name: "owner update",
      parse: (redirectUri: string) =>
        updateOAuthApplicationSchema.safeParse({
          id: TEAM_ID,
          redirectUris: [redirectUri],
        }),
    },
    {
      name: "dynamic client registration",
      parse: (redirectUri: string) =>
        dcrRequestSchema.safeParse({
          client_name: "Test client",
          redirect_uris: [redirectUri],
        }),
    },
    {
      name: "authorization request",
      parse: (redirectUri: string) =>
        oauthAuthorizationRequestSchema.safeParse({
          response_type: "code",
          client_id: "mid_client_test",
          redirect_uri: redirectUri,
          scope: "transactions.read",
          state: "csrf-state",
        }),
    },
    {
      name: "authorization decision",
      parse: (redirectUri: string) =>
        oauthAuthorizationDecisionSchema.safeParse({
          client_id: "mid_client_test",
          decision: "allow",
          scopes: ["transactions.read"],
          redirect_uri: redirectUri,
          teamId: TEAM_ID,
        }),
    },
    {
      name: "tRPC authorization decision",
      parse: (redirectUri: string) =>
        authorizeOAuthApplicationSchema.safeParse({
          clientId: "mid_client_test",
          decision: "allow",
          scopes: ["transactions.read"],
          redirectUri,
          teamId: TEAM_ID,
        }),
    },
    {
      name: "tRPC application info request",
      parse: (redirectUri: string) =>
        getApplicationInfoSchema.safeParse({
          clientId: "mid_client_test",
          redirectUri,
          scope: "transactions.read",
        }),
    },
    {
      name: "authorization-code exchange",
      parse: (redirectUri: string) =>
        oauthTokenRequestSchema.safeParse({
          grant_type: "authorization_code",
          code: "mid_authorization_code_test",
          redirect_uri: redirectUri,
          client_id: "mid_client_test",
          code_verifier: "test-verifier",
        }),
    },
  ];

  test.each(
    schemaInputs,
  )("$name schema accepts private-use callbacks and rejects unsafe schemes", ({
    parse,
  }) => {
    expect(parse("com.example.midday:/oauth2redirect").success).toBe(true);
    expect(parse("javascript:alert(document.domain)").success).toBe(false);
  });

  test("owner-managed and consent schemas reject unknown scopes", () => {
    expect(
      createOAuthApplicationSchema.safeParse({
        name: "Test client",
        redirectUris: ["https://client.example/callback"],
        scopes: ["internal.superuser"],
      }).success,
    ).toBe(false);

    expect(
      authorizeOAuthApplicationSchema.safeParse({
        clientId: "mid_client_test",
        decision: "allow",
        scopes: ["internal.superuser"],
        redirectUri: "https://client.example/callback",
        teamId: TEAM_ID,
      }).success,
    ).toBe(false);
  });
});
