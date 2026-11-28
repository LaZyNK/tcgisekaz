import { createClient } from "@supabase/supabase-js";

export interface AuthUser {
  id: string;
  discordId: string | null;
  displayName: string;
  avatarUrl: string | null;
}

// The auth API is the only thing still served by supabase-js; all game data goes through SQL
let authClient: ReturnType<typeof createClient> | undefined;

/** Resolves the caller from the bearer token, or null when it is missing / invalid. */
export async function authenticate(req: Request): Promise<AuthUser | null> {
  authClient ??= createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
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
}
