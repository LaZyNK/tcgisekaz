import { DISCORD_GUILD_ID, DISCORD_PATCH_NOTE_CHANNEL_ID } from "../config/economy.ts";
import { fail } from "../core/errors.ts";

const API = "https://discord.com/api/v10";
const USER_AGENT = "TCGIsekazBot (https://tcg.isekaz.fr, 1.0)";

/** Asks Discord whether the user joined the game's server (the bot must be a member of it). */
export async function isGuildMember(discordId: string): Promise<boolean> {
  const botToken = Deno.env.get("DISCORD_BOT_TOKEN");
  if (!botToken) fail("error", "Bonus indisponible (configuration serveur).");
  // The player row stays locked while we wait: do not let a slow Discord hold it for long
  const res = await fetch(`${API}/guilds/${DISCORD_GUILD_ID}/members/${discordId}`, {
    headers: { Authorization: `Bot ${botToken}`, "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(5000),
  }).catch((e) => { console.error("Discord API", e); return null; });
  if (res?.status === 404) return false;
  if (!res?.ok) {
    console.error("Discord API", res?.status, await res?.text());
    fail("error", "Vérification Discord impossible pour le moment.");
  }
  return true;
}

/** The same text gives the same nonce, so Discord drops a second copy sent within a few minutes (a double click, a retry). */
async function nonceOf(content: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(content)));
  return Array.from(digest.slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Posts a patch note as the bot. It never pings anyone, whatever the text says. */
export async function postPatchNote(content: string): Promise<void> {
  const botToken = Deno.env.get("DISCORD_BOT_TOKEN");
  if (!botToken) fail("error", "Envoi indisponible (configuration serveur).");
  const res = await fetch(`${API}/channels/${DISCORD_PATCH_NOTE_CHANNEL_ID}/messages`, {
    method: "POST",
    headers: { Authorization: `Bot ${botToken}`, "User-Agent": USER_AGENT, "Content-Type": "application/json" },
    body: JSON.stringify({ content, nonce: await nonceOf(content), enforce_nonce: true, allowed_mentions: { parse: [] } }),
    signal: AbortSignal.timeout(8000),
  }).catch((e) => { console.error("Discord API", e); return null; });
  if (res?.ok) { await res.body?.cancel(); return; }
  console.error("Discord API", res?.status, await res?.text());
  if (res?.status === 403) fail("error", "Le bot n'a pas le droit d'écrire dans ce salon Discord.");
  if (res?.status === 404) fail("error", "Le bot ne trouve pas ce salon Discord.");
  // No answer does not mean no message: say so rather than invite a second one
  if (!res) fail("error", "Discord n'a pas répondu : regarde le salon avant de renvoyer.");
  fail("error", "Discord a refusé le message, réessaie dans un instant.");
}
