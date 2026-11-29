import { createClient } from "@supabase/supabase-js";

let client: ReturnType<typeof createClient> | undefined;

/**
 * The supabase-js client with the service role. The game data goes through SQL; this is only for what the Supabase APIs
 * alone offer: checking a token with Auth, and Storage.
 */
export function serviceClient() {
  client ??= createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
  return client;
}
