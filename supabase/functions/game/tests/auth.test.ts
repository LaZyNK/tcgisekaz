import { assertEquals } from "@std/assert";
import { type AuthUser, createAuthenticator, TOKEN_TRUST_MS } from "../core/auth.ts";

const NOW = 1_800_000_000_000;

/** A token shaped like a JWT: only its expiry matters to the authenticator. */
const token = (expiresInMs: number, id = "t") => {
  const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${b64({ alg: "none" })}.${b64({ exp: Math.floor((NOW + expiresInMs) / 1000), id })}.sig`;
};
const request = (jwt?: string) => new Request("http://x", { headers: jwt === undefined ? {} : { Authorization: `Bearer ${jwt}` } });
const userOf = (id: string): AuthUser => ({ id, discordId: null, displayName: id, avatarUrl: null });

/** An authenticator on a clock we control, whose Auth service accepts the tokens in `valid` and counts its calls. */
function setup(valid: Set<string>) {
  let clock = NOW;
  const calls: string[] = [];
  const authenticate = createAuthenticator((jwt) => {
    calls.push(jwt);
    return Promise.resolve(valid.has(jwt) ? userOf("u:" + jwt.slice(-8)) : null);
  }, () => clock);
  return { authenticate, calls, advance: (ms: number) => { clock += ms; } };
}

Deno.test("a token that was just validated is not checked again until the trust window ends", async () => {
  const jwt = token(3_600_000);
  const { authenticate, calls, advance } = setup(new Set([jwt]));
  const first = await authenticate(request(jwt));
  assertEquals((await authenticate(request(jwt)))?.id, first?.id);
  advance(TOKEN_TRUST_MS - 1);
  await authenticate(request(jwt));
  assertEquals(calls.length, 1);
  advance(2);
  assertEquals((await authenticate(request(jwt)))?.id, first?.id);
  assertEquals(calls.length, 2);   // asked again once the window is over
});

Deno.test("an invalid token is never remembered, and a revoked one is dropped once the window is over", async () => {
  const bad = token(3_600_000, "bad"), good = token(3_600_000, "good");
  const valid = new Set([good]);
  const { authenticate, calls, advance } = setup(valid);
  assertEquals(await authenticate(request(bad)), null);
  assertEquals(await authenticate(request(bad)), null);
  assertEquals(calls.length, 2);   // asked each time

  await authenticate(request(good));
  valid.delete(good);   // revoked
  assertEquals((await authenticate(request(good)))?.id.startsWith("u:"), true);   // still trusted inside the window
  advance(TOKEN_TRUST_MS + 1);
  assertEquals(await authenticate(request(good)), null);
});

Deno.test("a token is not trusted past its own expiry", async () => {
  const jwt = token(5_000);
  const { authenticate, calls, advance } = setup(new Set([jwt]));
  await authenticate(request(jwt));
  advance(4_000);
  await authenticate(request(jwt));
  assertEquals(calls.length, 1);
  advance(2_000);   // 6 s: the token expired at 5 s, well inside the 30 s window
  await authenticate(request(jwt));
  assertEquals(calls.length, 2);
});

Deno.test("tokens do not share entries, and an unreadable token is always checked", async () => {
  const a = token(3_600_000, "a"), b = token(3_600_000, "b");
  const { authenticate, calls } = setup(new Set([a, b, "opaque"]));
  const [ua, ub] = [await authenticate(request(a)), await authenticate(request(b))];
  assertEquals(ua?.id === ub?.id, false);
  assertEquals(calls.length, 2);
  await authenticate(request("opaque"));
  await authenticate(request("opaque"));
  assertEquals(calls.length, 4);   // no readable expiry: never remembered
});

Deno.test("a request without a token is refused without calling the Auth service", async () => {
  const { authenticate, calls } = setup(new Set());
  assertEquals(await authenticate(request()), null);
  assertEquals(await authenticate(new Request("http://x", { headers: { Authorization: "" } })), null);
  assertEquals(calls.length, 0);
});

Deno.test("the memory of trusted tokens is bounded", async () => {
  const tokens = Array.from({ length: 600 }, (_, i) => token(3_600_000, "n" + i));
  const { authenticate, calls } = setup(new Set(tokens));
  for (const t of tokens) await authenticate(request(t));
  assertEquals(calls.length, 600);
  await authenticate(request(tokens[599]));   // the newest is still remembered
  assertEquals(calls.length, 600);
  await authenticate(request(tokens[0]));     // the oldest was evicted
  assertEquals(calls.length, 601);
});
