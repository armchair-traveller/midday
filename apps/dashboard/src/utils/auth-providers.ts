export type OAuthProvider = "google" | "github" | "apple" | "azure";

export type SignInOption = OAuthProvider | "otp";

export type EnabledAuthProviders = {
  email: boolean;
  oauth: OAuthProvider[];
};

export type LoginLayout = {
  primary: SignInOption[];
  secondary: SignInOption[];
  lastUsedProvider: OAuthProvider | null;
  useAccordion: boolean;
};

export const SUPPORTED_OAUTH_PROVIDERS: readonly OAuthProvider[] = [
  "google",
  "github",
  "apple",
  "azure",
] as const;

const DEFAULT_TIMEOUT_MS = 2500;
const SETTINGS_REVALIDATE_SECONDS = 60;

function createFallbackProviders(): EnabledAuthProviders {
  return { email: true, oauth: [] };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Pure parser for Supabase Auth `GET /auth/v1/settings` payloads.
 * Fails safe to `{ email: true, oauth: [] }` when payload shape is missing or invalid.
 */
export function parseEnabledAuthProviders(
  payload: unknown,
): EnabledAuthProviders {
  if (!isRecord(payload) || !isRecord(payload.external)) {
    return createFallbackProviders();
  }

  const external = payload.external;
  const oauth = SUPPORTED_OAUTH_PROVIDERS.filter(
    (provider) => external[provider] === true,
  );
  const email = typeof external.email === "boolean" ? external.email : true;

  return { email, oauth };
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export type GetEnabledAuthProvidersOptions = {
  env?: Record<string, string | undefined>;
  fetchFn?: FetchLike;
  timeoutMs?: number;
};

type NextFetchInit = RequestInit & {
  next?: {
    revalidate?: number;
  };
};

/**
 * Queries Supabase Auth `/auth/v1/settings` to discover which auth providers
 * are enabled. Fails safe to `{ email: true, oauth: [] }` on missing env,
 * non-2xx responses, timeouts, or network/parse errors so `/login` never crashes
 * or renders broken OAuth buttons.
 */
export async function getEnabledAuthProviders(
  options: GetEnabledAuthProvidersOptions = {},
): Promise<EnabledAuthProviders> {
  const fetchFn = options.fetchFn ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const rawUrl = (
    options.env !== undefined
      ? options.env.NEXT_PUBLIC_SUPABASE_URL
      : process.env.NEXT_PUBLIC_SUPABASE_URL
  )?.trim();
  const apiKey =
    options.env !== undefined
      ? options.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
        options.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()
      : process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() ||
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();

  if (!rawUrl || !apiKey) {
    return createFallbackProviders();
  }

  let settingsUrl: string;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return createFallbackProviders();
    }
    settingsUrl = `${rawUrl.replace(/\/+$/, "")}/auth/v1/settings`;
  } catch {
    return createFallbackProviders();
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const init: NextFetchInit = {
      method: "GET",
      headers: {
        apikey: apiKey,
        Accept: "application/json",
      },
      signal: controller.signal,
      next: { revalidate: SETTINGS_REVALIDATE_SECONDS },
    };

    const response = await fetchFn(settingsUrl, init);

    if (!response.ok) {
      return createFallbackProviders();
    }

    const payload: unknown = await response.json();
    return parseEnabledAuthProviders(payload);
  } catch {
    return createFallbackProviders();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Resolves which sign-in options appear primarily vs. in secondary/overflow
 * slots based on enabled Supabase providers, user preference cookie, and device.
 */
export function resolveLoginLayout(params: {
  enabled: EnabledAuthProviders;
  preferred?: string | null;
  isAppleDevice?: boolean;
}): LoginLayout {
  const { enabled, preferred, isAppleDevice = false } = params;

  const deviceOrder: readonly OAuthProvider[] = isAppleDevice
    ? ["google", "apple", "azure", "github"]
    : ["google", "azure", "apple", "github"];

  const enabledSet = new Set<OAuthProvider>(enabled.oauth);
  const orderedOAuth = deviceOrder.filter((provider) =>
    enabledSet.has(provider),
  );

  // When no OAuth providers are enabled, show Email OTP directly front-and-center.
  if (orderedOAuth.length === 0) {
    return {
      primary: ["otp"],
      secondary: [],
      lastUsedProvider: null,
      useAccordion: false,
    };
  }

  // Respect "otp" preference when email sign-in is enabled.
  if (preferred === "otp" && enabled.email) {
    return {
      primary: ["otp"],
      secondary: orderedOAuth,
      lastUsedProvider: null,
      useAccordion: orderedOAuth.length > 1,
    };
  }

  // Respect preferred OAuth provider only if it is currently enabled.
  const preferredOAuth = orderedOAuth.find(
    (provider) => provider === preferred,
  );
  if (preferredOAuth) {
    const remainingOAuth = orderedOAuth.filter(
      (provider) => provider !== preferredOAuth,
    );
    const secondary: SignInOption[] = [
      ...remainingOAuth,
      ...(enabled.email ? (["otp"] as const) : []),
    ];

    return {
      primary: [preferredOAuth],
      secondary,
      lastUsedProvider: preferredOAuth,
      useAccordion: secondary.length > 1,
    };
  }

  // Default: up to 2 top enabled OAuth providers primarily; overflow + email in secondary.
  const primary = orderedOAuth.slice(0, 2);
  const overflowOAuth = orderedOAuth.slice(2);
  const secondary: SignInOption[] = [
    ...overflowOAuth,
    ...(enabled.email ? (["otp"] as const) : []),
  ];

  return {
    primary,
    secondary,
    lastUsedProvider: null,
    useAccordion: secondary.length > 1,
  };
}
