// Helpers for the integration tests. They need a Postgres built with tests/fixtures/test_database.sh:
//   SUPABASE_DB_URL=postgres://postgres:pw@localhost:54329/tcg_test deno task test
import { actions } from "../actions/index.ts";
import type { AuthUser } from "../core/auth.ts";
import { closeDb, connect } from "../core/db.ts";
import { runAction } from "../core/pipeline.ts";
import { allCrops, cropVariant } from "../domain/crops.ts";

// Image URLs are built from the project URL, which Supabase provides to the function
if (!Deno.env.get("SUPABASE_URL")) Deno.env.set("SUPABASE_URL", "http://localhost:54321");

export const DB_URL = Deno.env.get("SUPABASE_DB_URL");
export const sql = DB_URL ? connect(DB_URL) : undefined!;

/** A test that needs the database (skipped when SUPABASE_DB_URL is not set). */
export function dbTest(name: string, fn: () => Promise<void>) {
  Deno.test({ name, ignore: !DB_URL, sanitizeOps: false, sanitizeResources: false, fn });
}
export function finishTests() {
  Deno.test({ name: "close connections", ignore: !DB_URL, sanitizeOps: false, sanitizeResources: false, fn: async () => { await closeDb(); await sql.end(); } });
}

// Small fixed catalog: 6 classic cards (E1) and 3 Isekaz cards (E4)
const CARDS = [
  ["T001", "Alpha", "C", "E1", null, false], ["T002", "Beta", "C", "E1", null, false], ["T003", "Gamma", "UC", "E1", null, false],
  ["T004", "Delta", "R", "E1", null, false], ["T005", "Epsilon", "UR", "E1", null, false], ["T006", "Zeta", "SEC", "E1", null, false],
  ["T101", "Iso One", "C", "E4", "isekaz", false], ["T102", "Iso Two", "R", "E4", "isekaz", false], ["T103", "Iso Three", "SEC", "E4", "isekaz", true],
] as const;
export const CARD_IDS = CARDS.map((c) => c[0]);

/** Gives every test card a pre-rendered crop for each Pixel / Zoom variant (the crops themselves are not needed). */
export async function seedCrops() {
  const variants = allCrops().map(cropVariant);
  await sql`
    insert into card_crops (card_id, variant)
    select c.id, v.variant from unnest(${CARD_IDS}::text[]) as c(id) cross join unnest(${variants}::text[]) as v(variant)
    on conflict do nothing`;
}

if (DB_URL) {
  for (const [id, name, rarity, edition, series, handmade] of CARDS) {
    await sql`insert into cards (id, name, rarity, edition, series, handmade) values (${id}, ${name}, ${rarity}, ${edition}, ${series}, ${handmade}) on conflict do nothing`;
  }
  await sql`update card_images set uploaded_at = now() where card_id = any(${CARD_IDS}::text[]) and uploaded_at is null`;
  await seedCrops();
}

export interface TestPlayer {
  id: string;
  user: AuthUser;
}

// deno-lint-ignore no-explicit-any
export type Response = Record<string, any>;

export const act = (who: TestPlayer | AuthUser, action: string, body: Record<string, unknown> = {}): Promise<Response> => {
  const user = "user" in who ? who.user : who;
  return runAction(user, action, body, actions[action]) as Promise<Response>;
};

let counter = 0;
/** Signs a new player up (auth user + first sync). */
export async function newPlayer(name = "Tester"): Promise<TestPlayer> {
  const id = crypto.randomUUID();
  const displayName = `${name}${++counter}${id.slice(0, 4)}`;
  await sql`insert into auth.users (id, raw_user_meta_data) values (${id}, ${sql.json({ provider_id: "d-" + id, full_name: displayName })})`;
  const player = { id, user: { id, discordId: "d-" + id, displayName, avatarUrl: null } };
  await act(player, "sync");
  return player;
}

/** Makes a player an admin the only way it can be done: outside the function, like the Supabase dashboard does. */
export async function makeAdmin(id: string) {
  await sql`update players set role = 'admin' where id = ${id}`;
}

export async function setWallet(id: string, wallet: { coins?: number; gems?: number; packs?: number }) {
  await sql`update players set coins = coalesce(${wallet.coins ?? null}, coins), gems = coalesce(${wallet.gems ?? null}, gems),
    packs = coalesce(${wallet.packs ?? null}, packs) where id = ${id}`;
}

export async function giveCards(id: string, cards: Record<string, number>) {
  for (const [cardId, quantity] of Object.entries(cards)) {
    await sql`insert into player_cards (player_id, card_id, quantity) values (${id}, ${cardId}, ${quantity})
      on conflict (player_id, card_id) do update set quantity = player_cards.quantity + excluded.quantity`;
  }
}

let slabCounter = 0;
export async function giveSlab(id: string, cardId: string, grade: number, blackLabel = false): Promise<string> {
  const uid = `TEST-${Date.now().toString(36)}${++slabCounter}`;
  await sql`insert into slabs (uid, card_id, owner_id, grade, black_label, centering, corners, edges, surface)
    values (${uid}, ${cardId}, ${id}, ${grade}, ${blackLabel}, ${grade}, ${grade}, ${grade}, ${grade})`;
  return uid;
}

export async function wallet(id: string) {
  const [row] = await sql<{ coins: number; gems: number; packs: number }[]>`select coins, gems, packs from players where id = ${id}`;
  return row;
}
