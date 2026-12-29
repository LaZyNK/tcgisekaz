import { assertEquals, assertRejects } from "@std/assert";
import { adminActions } from "../actions/admin.ts";
import type { ActionContext } from "../core/context.ts";
import { GameError } from "../core/errors.ts";

console.info = () => {};
console.error = () => {};

const ctx = (content: unknown, role = "admin") => ({ player: { id: "p", role }, body: { content } }) as unknown as ActionContext;
const send = (content: unknown, role?: string) => adminActions.admin_patch_note(ctx(content, role));

/** Runs `work` with Discord replaced by a fixed answer, and returns the requests it received. */
async function withDiscord(answer: () => Response, work: () => Promise<unknown>) {
  const calls: { url: string; auth: string | null; body: Record<string, unknown> }[] = [];
  const realFetch = globalThis.fetch;
  const realGet = Deno.env.get;
  Deno.env.get = (key) => key === "DISCORD_BOT_TOKEN" ? "test-token" : realGet.call(Deno.env, key);
  globalThis.fetch = (url, init) => {
    calls.push({ url: String(url), auth: new Headers(init?.headers).get("Authorization"), body: JSON.parse(String(init?.body)) });
    try { return Promise.resolve(answer()); } catch (e) { return Promise.reject(e); }
  };
  try { await work(); } finally { globalThis.fetch = realFetch; Deno.env.get = realGet; }
  return calls;
}

Deno.test("a patch note is posted once in its channel, pings nobody and carries the same nonce when repeated", async () => {
  const calls = await withDiscord(() => new Response("{}"), async () => {
    assertEquals(await send("  Bonjour @everyone  "), { sent: true });
    await send("Bonjour @everyone");
    await send("Autre texte");
  });
  assertEquals(calls[0].url, "https://discord.com/api/v10/channels/1587292399959285931/messages");
  assertEquals(calls[0].auth, "Bot test-token");
  assertEquals(calls[0].body.content, "Bonjour @everyone");
  assertEquals(calls[0].body.allowed_mentions, { parse: [] });
  assertEquals(calls[0].body.enforce_nonce, true);
  assertEquals(String(calls[0].body.nonce).length <= 25, true);
  assertEquals(calls[0].body.nonce, calls[1].body.nonce);
  assertEquals(calls[0].body.nonce === calls[2].body.nonce, false);
});

Deno.test("nothing reaches Discord for a player, an empty text or one that is too long", async () => {
  const calls = await withDiscord(() => new Response("{}"), async () => {
    for (const [content, role] of [["Bonjour", "user"], ["   ", "admin"], [undefined, "admin"], ["a".repeat(2001), "admin"]]) {
      await assertRejects(() => send(content, role), GameError);
    }
  });
  assertEquals(calls.length, 0);
});

Deno.test("a refusal of Discord is explained to the admin", async () => {
  const refused = (answer: () => Response, message: string) =>
    withDiscord(answer, () => assertRejects(() => send("Bonjour"), GameError, message));
  await refused(() => new Response("{}", { status: 403 }), "pas le droit");
  await refused(() => new Response("{}", { status: 404 }), "ne trouve pas");
  await refused(() => new Response("{}", { status: 500 }), "refusé");
  await refused(() => { throw new Error("timeout"); }, "pas répondu");
});
