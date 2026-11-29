import { createClient } from "@supabase/supabase-js";

export interface AuthUser {
  id: string;
  discordId: string | null;
  displayName: string;
  avatarUrl: string | null;
}

/** Turns a token into the user it belongs to, or null when it is not valid. */
export type ResolveUser = (jwt: string) => Promise<AuthUser | null>;

/**
 * A session sends requests in bursts (logging in alone sends four) and checking a token is a round trip to the Auth
 * service each time, so a token that was just validated is trusted for this long. The price: a session that gets
 * revoked or banned keeps working for up to this long.
 */
export const TOKEN_TRUST_MS = 30_000;
const MAX_TRUSTED_TOKENS = 500;

/** When the token expires (ms since the epoch), or null when it cannot be read. */
function expiryOf(jwt: string): number | null {
  try {
    const payload = JSON.parse(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return typeof payload.exp === "number" ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

/** Resolves the caller from the bearer token, or null when it is missing / invalid. Only successes are remembered. */
export function createAuthenticator(resolve: ResolveUser, now: () => number = Date.now) {
  const trusted = new Map<string, { user: AuthUser; until: number }>();

  function remember(jwt: string, user: AuthUser) {
    const expiry = expiryOf(jwt);
    if (expiry === null) return;   // cannot tell when it stops being valid: ask again next time
    if (trusted.size >= MAX_TRUSTED_TOKENS) {
      for (const [token, entry] of trusted) if (entry.until <= now()) trusted.delete(token);
      if (trusted.size >= MAX_TRUSTED_TOKENS) trusted.delete(trusted.keys().next().value!);   // the oldest
    }
    trusted.set(jwt, { user, until: Math.min(now() + TOKEN_TRUST_MS, expiry) });
  }

  return async (req: Request): Promise<AuthUser | null> => {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!jwt) return null;
    const known = trusted.get(jwt);
    if (known && known.until > now()) return known.user;
    trusted.delete(jwt);
    const user = await resolve(jwt);
    if (user) remember(jwt, user);
    return user;
  };
}

// The auth API is the only thing still served by supabase-js; all game data goes through SQL
let authClient: ReturnType<typeof createClient> | undefined;

const resolveWithSupabase: ResolveUser = async (jwt) => {
  authClient ??= createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const { data: { user } } = await authClient.auth.getUser(jwt);
  if (!user) return null;
  const meta = (user.user_metadata ?? {}) as Record<string, unknown>;
  const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
  return {
    id: user.id,
    discordId: str(meta.provider_id),
    displayName: str(meta.full_name) ?? str(meta.name) ?? "Joueur",
    avatarUrl: str(meta.avatar_url),
  };
};

export const authenticate = createAuthenticator(resolveWithSupabase);
