import { DISCORD_GUILD_ID } from "../config/economy.ts";
import { fail } from "../core/errors.ts";

/** Asks Discord whether the user joined the game's server (the bot must be a member of it). */
export async function isGuildMember(discordId: string): Promise<boolean> {
  const botToken = Deno.env.get("DISCORD_BOT_TOKEN");
  if (!botToken) fail("error", "Bonus indisponible (configuration serveur).");
  // The player row stays locked while we wait: do not let a slow Discord hold it for long
  const res = await fetch(`https://discord.com/api/v10/guilds/${DISCORD_GUILD_ID}/members/${discordId}`, {
    headers: { Authorization: `Bot ${botToken}`, "User-Agent": "TCGIsekazBot (https://lazynk.github.io/tcgisekaz, 1.0)" },
    signal: AbortSignal.timeout(5000),
  }).catch((e) => { console.error("Discord API", e); return null; });
  if (res?.status === 404) return false;
  if (!res?.ok) {
    console.error("Discord API", res?.status, await res?.text());
    fail("error", "Vérification Discord impossible pour le moment.");
  }
  return true;
}
