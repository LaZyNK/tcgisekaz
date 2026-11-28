// TCG Isekaz — Edge Function "game" : toute la logique de jeu côté serveur.
// Le navigateur n'écrit plus jamais sa sauvegarde : il demande une action, le serveur applique les règles
// et renvoie le nouvel état. Secret requis pour les bonus Discord : DISCORD_BOT_TOKEN.
import { createClient } from "npm:@supabase/supabase-js@2";

const GUILD_ID = "984180525407273030";
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

/* ---------------- Règles du jeu (identiques à l'ancien code navigateur) ---------------- */
const RARITY: Record<string, { weight: number; recycle: number }> = {
  C: { weight: 55, recycle: 5 }, UC: { weight: 28, recycle: 12 }, R: { weight: 12, recycle: 35 },
  UR: { weight: 4, recycle: 90 }, SEC: { weight: 1, recycle: 200 },
};
const FREE_PACK_INTERVAL_MS = 30 * 60 * 1000;
const PACK_COST = 150, SKIP_COST = 25, ISEKAZ_COST = 50, ISEKAZ_CARDS = 10, ISEKAZ_HANDMADE_CHANCE = 0.03;
const DAILY_BASE = 100, DAILY_STREAK_STEP = 25, DAILY_STREAK_MAX = 6, DAILY_GEMS = 10;
const DISCOVERY_BONUS: Record<string, number> = { C: 5, UC: 10, R: 25, UR: 60, SEC: 150 };
const DISCOVERY_GEMS: Record<string, number> = { UR: 5, SEC: 15 };   // diamants à la 1re découverte (UR / secrète)
const ISEKAZ_DISCOVERY_GEMS = 5;                                      // en plus, pour toute carte de la série Isekaz
const GRADES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 9.5, 10];
const GRADE_WEIGHTS: Record<string, number> = { "1": 4, "2": 5, "3": 7, "4": 9, "5": 12, "6": 14, "7": 14, "8": 12, "9": 10, "9.5": 8, "10": 5 };
const GRADE_COSTS: Record<string, number> = { C: 20, UC: 35, R: 60, UR: 120, SEC: 250 };
const GRADE_RECYCLE_FACTOR: Record<string, number> = { "1": 0.15, "2": 0.2, "3": 0.25, "4": 0.3, "5": 0.35, "6": 0.4, "7": 0.45, "8": 0.5, "9": 0.6, "9.5": 0.7, "10": 0.9 };
const DISCORD_BONUS = 300, DISCORD_GEMS = 50, SERVER_BONUS = 400, SERVER_GEMS = 100, COMPLETE_GEMS = 25;
const GAME_DAILY_PLAYS = 3, GEM_DROP_CHANCE = 0.25;
const BET_OPTIONS = [10, 25, 50, 100, 250], BET_MULT = 2.7;
const PIXEL_CELLS = [6, 8, 10, 12, 16];
const PIXEL_REWARD: Record<string, number> = { "6": 30, "8": 25, "10": 22, "12": 20, "16": 15 };
const ZOOM_FRACS = [0.18, 0.22, 0.28, 0.34];
const ZOOM_REWARD: Record<string, number> = { "0.18": 30, "0.22": 25, "0.28": 20, "0.34": 15 };

/* ---------------- Utilitaires ---------------- */
const json = (body: Record<string, unknown>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

// Aléatoire cryptographique (non prévisible depuis le navigateur)
const rnd = () => crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296;
const rint = (n: number) => Math.floor(rnd() * n);
const pick = <T>(a: T[]): T => a[rint(a.length)];
function shuffle<T>(arr: T[]): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = rint(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const parisDay = (offsetDays = 0) =>
  new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(Date.now() + offsetDays * 86400000));

class GameError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
const fail = (code: string, message: string): never => { throw new GameError(code, message); };

/* ---------------- Cartes (table cards_ref, mise en cache 60 s) ---------------- */
type Card = { id: string; name: string; rarity: string; edition: string; series: string | null; handmade: boolean };
let cardCache: { at: number; list: Card[]; byId: Map<string, Card> } | null = null;
async function cards() {
  if (cardCache && Date.now() - cardCache.at < 60_000) return cardCache;
  const { data, error } = await db.from("cards_ref").select("id, name, rarity, edition, series, handmade");
  if (error || !data?.length) throw new Error("cards_ref illisible : " + (error?.message ?? "vide"));
  const list = data.map((c: any) => ({ ...c, handmade: !!c.handmade })) as Card[];
  cardCache = { at: Date.now(), list, byId: new Map(list.map((c) => [c.id, c])) };
  return cardCache;
}
function rollFrom(pool: Card[]): Card {
  const total = pool.reduce((n, c) => n + RARITY[c.rarity].weight, 0);
  let r = rnd() * total;
  for (const c of pool) { if (r < RARITY[c.rarity].weight) return c; r -= RARITY[c.rarity].weight; }
  return pool[0];
}


/* ---------------- Statistiques, quêtes, succès, cosmétiques (phase 3) ---------------- */
const emptyStats = () => ({ packs: 0, grades: 0, wins: 0, recycled: 0, discoveries: 0, trades: 0, sales: 0, purchases: 0 });

type Quest = { id: string; label: string; metric: string; target: number; coins?: number; gems?: number };
const DAILY_QUESTS: Quest[] = [
  { id: "d_packs2", label: "Ouvre 2 boosters", metric: "packs", target: 2, coins: 80, gems: 5 },
  { id: "d_packs4", label: "Ouvre 4 boosters", metric: "packs", target: 4, coins: 140, gems: 10 },
  { id: "d_grade1", label: "Gradue 1 carte", metric: "grades", target: 1, coins: 100, gems: 5 },
  { id: "d_grade2", label: "Gradue 2 cartes", metric: "grades", target: 2, coins: 160, gems: 10 },
  { id: "d_wins2", label: "Gagne 2 mini-jeux", metric: "wins", target: 2, coins: 90, gems: 5 },
  { id: "d_recycle", label: "Recycle 6 cartes", metric: "recycled", target: 6, coins: 70, gems: 3 },
  { id: "d_discover", label: "Découvre 2 nouvelles cartes", metric: "discoveries", target: 2, coins: 100, gems: 8 },
  { id: "d_daily", label: "Récupère le bonus quotidien", metric: "daily", target: 1, coins: 50, gems: 3 },
  { id: "d_deal", label: "Fais 1 échange ou 1 achat/vente au marché", metric: "deals", target: 1, coins: 120, gems: 10 },
];
const WEEKLY_QUESTS: Quest[] = [
  { id: "w_packs", label: "Ouvre 15 boosters", metric: "packs", target: 15, coins: 200, gems: 40 },
  { id: "w_grade", label: "Gradue 6 cartes", metric: "grades", target: 6, coins: 150, gems: 40 },
  { id: "w_wins", label: "Gagne 12 mini-jeux", metric: "wins", target: 12, coins: 150, gems: 30 },
  { id: "w_discover", label: "Découvre 10 nouvelles cartes", metric: "discoveries", target: 10, coins: 200, gems: 35 },
  { id: "w_deal", label: "Fais 3 échanges ou achats/ventes au marché", metric: "deals", target: 3, coins: 150, gems: 50 },
  { id: "w_daily", label: "Récupère 5 bonus quotidiens", metric: "daily", target: 5, coins: 100, gems: 35 },
];
function seeded(seed: string) {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) { h = Math.imul(h ^ seed.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); h ^= h >>> 16; return (h >>> 0) / 4294967296; };
}
function pickQuests(pool: Quest[], seed: string, n: number): Quest[] {
  const r = seeded(seed), a = pool.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}
const weekKey = () => {
  const d = new Date(parisDay() + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
const monthKey = (back = 0) => {
  const [y, m] = parisDay().split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 - back, 1));
  return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0");
};
function track(s: any, metric: string, n = 1) {
  if (n <= 0) return;
  s.quests.d[metric] = (s.quests.d[metric] || 0) + n;
  s.quests.w[metric] = (s.quests.w[metric] || 0) + n;
}

// Cosmétiques : clé "slot:id". Sans prix = récompense uniquement.
type Cosm = { slot: "frame" | "cardback" | "banner" | "title"; price?: number; label?: string };
const COSMETICS: Record<string, Cosm> = {
  "frame:gold": { slot: "frame", price: 60 }, "frame:neon": { slot: "frame", price: 80 }, "frame:sakura": { slot: "frame", price: 80 },
  "frame:flame": { slot: "frame", price: 120 }, "frame:frost": { slot: "frame", price: 120 },
  "back:azure": { slot: "cardback", price: 40 }, "back:emerald": { slot: "cardback", price: 40 },
  "back:crimson": { slot: "cardback", price: 40 }, "back:gold": { slot: "cardback", price: 80 },
  "banner:dusk": { slot: "banner", price: 30 }, "banner:sakura": { slot: "banner", price: 30 }, "banner:abyss": { slot: "banner", price: 40 },
  "banner:a091": { slot: "banner", price: 60 }, "banner:a092": { slot: "banner", price: 60 }, "banner:a100": { slot: "banner", price: 80 },
  "banner:a101": { slot: "banner", price: 150 }, "banner:a102": { slot: "banner", price: 150 }, "banner:a103": { slot: "banner", price: 150 },
  "banner:a104": { slot: "banner", price: 200 }, "banner:a105": { slot: "banner", price: 200 },
  "title:apprenti": { slot: "title", price: 20, label: "Apprenti collectionneur" },
  "title:chasseur": { slot: "title", price: 30, label: "Chasseur de secrètes" },
  "title:gardien": { slot: "title", price: 40, label: "Gardien des Abysses" },
  "title:voyageur": { slot: "title", price: 40, label: "Voyageur d'un autre monde" },
  "title:r_packs": { slot: "title", label: "Ouvreur compulsif" },
  "title:r_cards": { slot: "title", label: "Collectionneur complet" },
  "title:r_isekaz": { slot: "title", label: "Maître Isekaz" },
  "title:r_black": { slot: "title", label: "Black Label" },
  "title:r_complete": { slot: "title", label: "Perfectionniste" },
  "title:r_trader": { slot: "title", label: "Négociateur" },
  "title:r_merchant": { slot: "title", label: "Marchand" },
  "title:r_streak": { slot: "title", label: "Fidèle au poste" },
};
const titleLabel = (s: any, key: string) => COSMETICS[key]?.label ?? s.cosmetics.labels[key] ?? "";

type Ach = { id: string; label: string; desc: string; reward: { coins?: number; gems?: number; title?: string }; prog: (s: any, c: Ctx) => [number, number] };
const uniqueOwned = (s: any) => new Set<string>([...Object.keys(s.collection).filter((id) => s.collection[id] > 0), ...s.gradedCards.map((g: any) => g.cardId)]);
const cnt = (cur: number, max: number): [number, number] => [Math.min(cur, max), max];
const ACHIEVEMENTS: Ach[] = [
  { id: "pk1", label: "Premier booster", desc: "Ouvre 1 booster", reward: { coins: 50, gems: 5 }, prog: (s) => cnt(s.stats.packs, 1) },
  { id: "pk25", label: "Habitué", desc: "Ouvre 25 boosters", reward: { gems: 25 }, prog: (s) => cnt(s.stats.packs, 25) },
  { id: "pk100", label: "Accro aux boosters", desc: "Ouvre 100 boosters", reward: { gems: 75 }, prog: (s) => cnt(s.stats.packs, 100) },
  { id: "pk500", label: "Ouvreur compulsif", desc: "Ouvre 500 boosters", reward: { gems: 250, title: "title:r_packs" }, prog: (s) => cnt(s.stats.packs, 500) },
  { id: "uc25", label: "Collectionneur", desc: "Possède 25 cartes différentes", reward: { coins: 100, gems: 10 }, prog: (s) => cnt(uniqueOwned(s).size, 25) },
  { id: "uc60", label: "Grand collectionneur", desc: "Possède 60 cartes différentes", reward: { gems: 50 }, prog: (s) => cnt(uniqueOwned(s).size, 60) },
  { id: "ucall", label: "Collection complète", desc: "Possède toutes les cartes", reward: { gems: 300, title: "title:r_cards" }, prog: (s, c) => cnt(uniqueOwned(s).size, c.list.length) },
  { id: "sec1", label: "Chasseur de secrètes", desc: "Obtiens une carte secrète", reward: { gems: 40 }, prog: (s, c) => cnt([...uniqueOwned(s)].filter((id) => c.byId.get(id)?.rarity === "SEC").length, 1) },
  { id: "isk5", label: "Voyageur d'un autre monde", desc: "Possède 5 cartes Isekaz différentes", reward: { gems: 60 }, prog: (s, c) => cnt([...uniqueOwned(s)].filter((id) => c.byId.get(id)?.edition === "E4").length, 5) },
  { id: "iskall", label: "Maître Isekaz", desc: "Possède toutes les cartes Isekaz", reward: { gems: 200, title: "title:r_isekaz" }, prog: (s, c) => cnt([...uniqueOwned(s)].filter((id) => c.byId.get(id)?.edition === "E4").length, c.list.filter((x) => x.edition === "E4").length) },
  { id: "gr1", label: "Premier grading", desc: "Gradue 1 carte", reward: { coins: 80, gems: 5 }, prog: (s) => cnt(s.stats.grades, 1) },
  { id: "gr10", label: "Expert", desc: "Gradue 10 cartes", reward: { gems: 30 }, prog: (s) => cnt(s.stats.grades, 10) },
  { id: "gr50", label: "Maître gradeur", desc: "Gradue 50 cartes", reward: { gems: 100 }, prog: (s) => cnt(s.stats.grades, 50) },
  { id: "gem10", label: "Gem Mint", desc: "Obtiens une carte notée 10", reward: { gems: 40 }, prog: (s) => cnt(s.gradedCards.some((g: any) => g.grade === 10) ? 1 : 0, 1) },
  { id: "black", label: "Black Label", desc: "Obtiens une carte Black Label", reward: { gems: 100, title: "title:r_black" }, prog: (s) => cnt(s.gradedCards.some((g: any) => g.isBlackLabel) ? 1 : 0, 1) },
  { id: "cmp1", label: "Carte complète", desc: "Complète 1 carte (12 versions)", reward: { gems: 60 }, prog: (s) => cnt(Object.keys(s.completeGems).length, 1) },
  { id: "cmp5", label: "Perfectionniste", desc: "Complète 5 cartes", reward: { gems: 250, title: "title:r_complete" }, prog: (s) => cnt(Object.keys(s.completeGems).length, 5) },
  { id: "win10", label: "Bon joueur", desc: "Gagne 10 mini-jeux", reward: { coins: 150, gems: 10 }, prog: (s) => cnt(s.stats.wins, 10) },
  { id: "win50", label: "Œil de lynx", desc: "Gagne 50 mini-jeux", reward: { gems: 60 }, prog: (s) => cnt(s.stats.wins, 50) },
  { id: "tr1", label: "Premier échange", desc: "Termine 1 échange", reward: { gems: 25 }, prog: (s) => cnt(s.stats.trades, 1) },
  { id: "tr10", label: "Négociateur", desc: "Termine 10 échanges", reward: { gems: 75, title: "title:r_trader" }, prog: (s) => cnt(s.stats.trades, 10) },
  { id: "sl1", label: "Première vente", desc: "Vends 1 carte au marché", reward: { coins: 100, gems: 10 }, prog: (s) => cnt(s.stats.sales, 1) },
  { id: "sl10", label: "Marchand", desc: "Vends 10 cartes au marché", reward: { gems: 60, title: "title:r_merchant" }, prog: (s) => cnt(s.stats.sales, 10) },
  { id: "st7", label: "Une semaine !", desc: "Bonus quotidien 7 jours d'affilée", reward: { gems: 40 }, prog: (s) => cnt(s.dailyStreak || 0, 7) },
  { id: "st30", label: "Fidèle au poste", desc: "Bonus quotidien 30 jours d'affilée", reward: { gems: 150, title: "title:r_streak" }, prog: (s) => cnt(s.dailyStreak || 0, 30) },
  { id: "disc", label: "Membre de la communauté", desc: "Récupère les deux bonus Discord", reward: { gems: 25 }, prog: (s) => cnt((s.discordBonus ? 1 : 0) + (s.serverBonus ? 1 : 0), 2) },
];

// Marché : prix fixes pour les cartes normales (anti-abus) ; les cartes gradées sont à prix libre
const MARKET_PRICE: Record<string, number> = { C: 10, UC: 25, R: 70, UR: 180, SEC: 400 };
const MARKET_HANDMADE_PRICE = 1000, MARKET_TAX = 0.1, MARKET_MAX_LISTINGS = 20, SLAB_MIN_PRICE = 20, SLAB_MAX_PRICE = 100000;
const TRADE_EXPIRY_MS = 7 * 86400000, TRADE_MAX_PENDING = 10, TRADE_MAX_ITEMS = 30;
const MONTHLY_REWARDS = [
  { max: 1, coins: 500, gems: 150, champ: true }, { max: 2, coins: 300, gems: 100 }, { max: 3, coins: 200, gems: 60 }, { max: 10, coins: 100, gems: 25 },
];
const NAME_RE = /^[A-Za-z0-9._-]{3,24}$/, NAME_COOLDOWN_MS = 7 * 86400000;

/* ---------------- État de jeu ---------------- */
function freshState(): any {
  return {
    coins: 600, gems: 100, packs: 2, edition: "E1",
    nextFreePackAt: Date.now() + FREE_PACK_INTERVAL_MS,
    collection: {}, gradedCards: [],
  };
}

// Remet un état dans la forme attendue ; rattrape aussi les anciens bonus (diamants Discord)
function normalize(s: any): any {
  s = s && typeof s === "object" ? s : freshState();
  const num = (v: unknown, d: number) => (Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : d);
  s.coins = num(s.coins, 0); s.gems = num(s.gems, 0); s.packs = num(s.packs, 0);
  s.nextFreePackAt = Number.isFinite(Number(s.nextFreePackAt)) ? Number(s.nextFreePackAt) : Date.now() + FREE_PACK_INTERVAL_MS;
  s.collection = s.collection && typeof s.collection === "object" ? s.collection : {};
  s.gradedCards = Array.isArray(s.gradedCards) ? s.gradedCards : [];
  s.gradedCards.forEach((g: any) => { if (!GRADES.includes(g.grade)) g.grade = Math.max(1, Math.floor(g.grade)); });
  if (!s.completeGems || typeof s.completeGems !== "object") s.completeGems = {};
  if (s.discordBonus && !s.discordGems) { s.discordGems = true; s.gems += DISCORD_GEMS; }
  if (s.serverBonus && !s.serverGems) { s.serverGems = true; s.gems += SERVER_GEMS; }
  if (!s.games || s.games.day !== parisDay()) s.games = { day: parisDay(), pixel: 0, zoom: 0 };
  s.stats = { ...emptyStats(), ...(s.stats && typeof s.stats === "object" ? s.stats : {}) };
  const q = s.quests && typeof s.quests === "object" ? s.quests : {};
  if (q.day !== parisDay()) { q.day = parisDay(); q.d = {}; }
  if (q.week !== weekKey()) { q.week = weekKey(); q.w = {}; }
  q.d = q.d || {}; q.w = q.w || {};
  q.claimed = Object.fromEntries(Object.entries(q.claimed || {}).filter(([k]) => k.endsWith("@" + q.day) || k.endsWith("@" + q.week)));
  s.quests = q;
  const cs = s.cosmetics && typeof s.cosmetics === "object" ? s.cosmetics : {};
  cs.owned = cs.owned || {}; cs.equipped = cs.equipped || {}; cs.labels = cs.labels || {};
  s.cosmetics = cs;
  if (!s.achieved || typeof s.achieved !== "object") s.achieved = {};
  if (!s.monthlyClaimed || typeof s.monthlyClaimed !== "object") s.monthlyClaimed = {};
  return s;
}

function gradeMap(s: any): Map<string, Set<number>> {
  const m = new Map<string, Set<number>>();
  for (const g of s.gradedCards) {
    if (!m.has(g.cardId)) m.set(g.cardId, new Set());
    m.get(g.cardId)!.add(g.grade);
  }
  return m;
}
// 25 diamants la première fois qu'une carte devient complète (normale + 11 notes)
function awardComplete(s: any, byId: Map<string, Card>): number {
  const gm = gradeMap(s);
  let n = 0;
  for (const [id, grades] of gm) {
    if (!byId.has(id) || s.completeGems[id]) continue;
    if (grades.size === GRADES.length && (s.collection[id] || 0) > 0) { s.completeGems[id] = true; n++; }
  }
  s.gems += n * COMPLETE_GEMS;
  return n * COMPLETE_GEMS;
}

const slabQuality = (g: any) => {
  const sg = g.subgrades || {};
  return (g.isBlackLabel ? 100 : 0) + (sg.centering || 0) + (sg.corners || 0) + (sg.edges || 0) + (sg.surface || 0);
};
const slabValue = (g: any, byId: Map<string, Card>) => {
  const c = byId.get(g.cardId);
  return c ? Math.max(1, Math.round(GRADE_COSTS[c.rarity] * (GRADE_RECYCLE_FACTOR[String(g.grade)] ?? 0.2))) : 0;
};
// Doublons gradés = tout sauf la meilleure carte de chaque combinaison carte + note
function duplicateSlabs(s: any): any[] {
  const groups = new Map<string, any[]>();
  for (const g of s.gradedCards) {
    const k = `${g.cardId}|${g.grade}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(g);
  }
  const dups: any[] = [];
  for (const list of groups.values()) { list.sort((a, b) => slabQuality(b) - slabQuality(a)); dups.push(...list.slice(1)); }
  return dups;
}
const removeSlabs = (s: any, list: any[]) => { const set = new Set(list); s.gradedCards = s.gradedCards.filter((g: any) => !set.has(g)); };

// État renvoyé au navigateur : sans les données privées du serveur
const publicState = (s: any) => { const { _pending, _extras, ...rest } = s; return rest; };

/* ---------------- Import de la progression d'un invité (une seule fois, plafonné) ---------------- */
function sanitizeImport(g: any, byId: Map<string, Card>): any {
  const s = freshState();
  if (!g || typeof g !== "object") return s;
  const cap = (v: unknown, max: number, d: number) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(max, Math.floor(Number(v)))) : d);
  s.coins = cap(g.coins, 3000, s.coins); s.gems = cap(g.gems, 300, s.gems); s.packs = cap(g.packs, 20, s.packs);
  let total = 0;
  if (g.collection && typeof g.collection === "object") {
    for (const [id, q] of Object.entries(g.collection)) {
      if (!byId.has(id) || total >= 400) continue;
      const qty = Math.min(cap(q, 30, 0), 400 - total);
      if (qty > 0) { s.collection[id] = qty; total += qty; }
    }
  }
  if (Array.isArray(g.gradedCards)) {
    for (const x of g.gradedCards.slice(0, 120)) {
      if (!x || !byId.has(x.cardId) || !GRADES.includes(Number(x.grade))) continue;
      const sg = x.subgrades || {};
      const sub = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? Math.min(10, Math.max(1, n)) : Number(x.grade); };
      s.gradedCards.push({
        uid: newUid(s), cardId: x.cardId, grade: Number(x.grade), isBlackLabel: !!x.isBlackLabel && Number(x.grade) === 10,
        subgrades: { centering: sub(sg.centering), corners: sub(sg.corners), edges: sub(sg.edges), surface: sub(sg.surface) },
      });
    }
  }
  if (g.edition) s.edition = String(g.edition).slice(0, 4);
  return s;
}
function newUid(s: any): string {
  const A = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const used = new Set(s.gradedCards.map((x: any) => x.uid));
  for (;;) {
    const uid = "SLAB-" + Array.from({ length: 6 }, () => A[rint(A.length)]).join("");
    if (!used.has(uid)) return uid;
  }
}

/* ---------------- Actions ---------------- */
type Ctx = { user: any; byId: Map<string, Card>; list: Card[]; body: any };
type Out = { result?: Record<string, unknown>; ops?: Record<string, unknown>[] };


/* ---------------- Aides phase 3 ---------------- */
function giveReward(s: any, r: { coins?: number; gems?: number; title?: string }) {
  if (r.coins) s.coins += r.coins;
  if (r.gems) s.gems += r.gems;
  if (r.title) s.cosmetics.owned[r.title] = true;
}
function achievementsView(s: any, c: Ctx) {
  return ACHIEVEMENTS.map((a) => { const [cur, max] = a.prog(s, c); return { id: a.id, label: a.label, desc: a.desc, reward: a.reward, cur, max, done: !!s.achieved[a.id], ready: cur >= max && !s.achieved[a.id], rewardTitle: a.reward.title ? COSMETICS[a.reward.title]?.label : undefined }; });
}
function questsView(s: any) {
  const mk = (list: Quest[], period: string) => list.map((q) => ({ ...q, progress: Math.min(q.target, (period === s.quests.day ? s.quests.d : s.quests.w)[q.metric] || 0), claimed: !!s.quests.claimed[q.id + "@" + period] }));
  return {
    daily: mk(pickQuests(DAILY_QUESTS, "d:" + s.quests.day, 3), s.quests.day),
    weekly: mk(pickQuests(WEEKLY_QUESTS, "w:" + s.quests.week, 3), s.quests.week),
    day: s.quests.day, week: s.quests.week,
  };
}

async function myProfile(userId: string) {
  const { data } = await db.from("profiles").select("*").eq("user_id", userId).maybeSingle();
  return data as any;
}
async function findProfile(name: string) {
  if (!name) return null;
  const { data } = await db.from("profiles").select("*").ilike("username", name.replace(/[%\\]/g, ""));
  return ((data ?? []) as any[]).find((r) => r.username.toLowerCase() === name.toLowerCase()) ?? null;
}
async function profileNames(ids: string[]) {
  const m = new Map<string, any>();
  if (!ids.length) return m;
  const { data } = await db.from("profiles").select("user_id, username, title, frame, avatar_url, is_public").in("user_id", ids);
  for (const r of (data ?? []) as any[]) if (r.is_public) m.set(r.user_id, { username: r.username, title: r.title, frame: r.frame, avatar_url: r.avatar_url });
  return m;
}
async function publicProfile(row: any, withExtras = false, withTrade = false) {
  if (!row) return null;
  const out: any = {
    username: row.username, level: row.level, score: row.score, unique_cards: row.unique_cards, total_cards: row.total_cards,
    graded_count: row.graded_count, best_grade: row.best_grade, graded_pairs: row.graded_pairs, complete_cards: row.complete_cards,
    title: row.title, banner: row.banner, frame: row.frame, bio: row.bio, avatar_url: row.avatar_url, showcase: row.showcase, is_public: row.is_public,
  };
  if (withExtras) out.name_changed_at = row.name_changed_at;
  if (withTrade) {
    const sv = await loadSave(row.user_id);
    if (sv) {
      const d = normalize(structuredClone(sv.data));
      out.collection = d.collection;
      out.slabs = d.gradedCards.slice(0, 300).map((g: any) => ({ uid: g.uid, cardId: g.cardId, grade: g.grade, isBlackLabel: !!g.isBlackLabel }));
    }
  }
  return out;
}
async function monthRows(month: string) {
  const { data } = await db.from("monthly_stats").select("user_id, graded, updated_at").eq("month", month);
  return ((data ?? []) as any[]).filter((r) => r.graded > 0).sort((a, b) => b.graded - a.graded || Date.parse(a.updated_at) - Date.parse(b.updated_at));
}
function claimInfo(s: any, month: string, rows: any[], userId: string) {
  const idx = rows.findIndex((r) => r.user_id === userId);
  if (idx < 0 || idx >= 10 || s.monthlyClaimed[month]) return null;
  const rank = idx + 1, tier = MONTHLY_REWARDS.find((t) => rank <= t.max)!;
  return { month, rank, graded: rows[idx].graded, coins: tier.coins, gems: tier.gems, champ: !!(tier as any).champ };
}

// Échanges : { cards: {id: qty}, slabs: [uid] }
function normItems(x: any): { cards: Record<string, number>; slabs: string[] } {
  const cards: Record<string, number> = {};
  for (const [id, q] of Object.entries((x && x.cards) || {})) { const n = Math.floor(Number(q)); if (n > 0 && n <= 30) cards[id] = n; }
  const slabs = Array.isArray(x?.slabs) ? [...new Set(x.slabs.map(String))].slice(0, 30) as string[] : [];
  return { cards, slabs };
}
const itemCount = (i: { cards: Record<string, number>; slabs: string[] }) => Object.values(i.cards).reduce((n, q) => n + q, 0) + i.slabs.length;
// Retire de l'état les cartes et slabs demandés (erreur s'il en manque) ; renvoie ce qui a été retiré (slabs complets)
function takeItems(s: any, items: { cards: Record<string, number>; slabs: string[] }, c: Ctx) {
  const cards: Record<string, number> = {}, slabs: any[] = [];
  for (const [id, q] of Object.entries(items.cards)) {
    if (!c.byId.has(id)) fail("bad_card", "Carte inconnue.");
    if ((s.collection[id] || 0) < q) fail("missing", `Il te manque des exemplaires de « ${c.byId.get(id)!.name} ».`);
  }
  for (const uid of items.slabs) {
    const g = s.gradedCards.find((x: any) => x.uid === uid);
    if (!g) fail("missing", "Une carte gradée de l'échange n'est plus disponible.");
  }
  for (const [id, q] of Object.entries(items.cards)) { s.collection[id] -= q; if (s.collection[id] <= 0) delete s.collection[id]; cards[id] = q; }
  for (const uid of items.slabs) { const g = s.gradedCards.find((x: any) => x.uid === uid); slabs.push(g); }
  s.gradedCards = s.gradedCards.filter((g: any) => !slabs.includes(g));
  return { cards, slabs };
}
function giveItems(s: any, it: { cards?: Record<string, number>; slabs?: any[] }) {
  for (const [id, q] of Object.entries(it.cards || {})) s.collection[id] = (s.collection[id] || 0) + Number(q);
  const used = new Set(s.gradedCards.map((g: any) => g.uid));
  for (const slab of it.slabs || []) {
    const g = structuredClone(slab);
    if (used.has(g.uid)) g.uid = newUid(s);
    used.add(g.uid); s.gradedCards.unshift(g);
  }
}
// Ce qu'on demande à l'autre joueur : vérifié maintenant (et re-vérifié à l'acceptation)
function describeWanted(theirs: any, want: { cards: Record<string, number>; slabs: string[] }, c: Ctx) {
  const slabs: any[] = [];
  for (const [id, q] of Object.entries(want.cards)) {
    if (!c.byId.has(id)) fail("bad_card", "Carte inconnue.");
    if (!theirs || (theirs.collection[id] || 0) < q) fail("missing", `Ce joueur n'a pas assez d'exemplaires de « ${c.byId.get(id)!.name} ».`);
  }
  for (const uid of want.slabs) {
    const g = theirs?.gradedCards.find((x: any) => x.uid === uid);
    if (!g) fail("missing", "Une carte gradée demandée n'est plus disponible chez ce joueur.");
    slabs.push({ uid: g.uid, cardId: g.cardId, grade: g.grade, isBlackLabel: !!g.isBlackLabel });
  }
  return { cards: want.cards, slabs };
}
async function getTrade(id: string) {
  const { data } = await db.from("trades").select("*").eq("id", id).maybeSingle();
  return data as any;
}
async function getListing(id: string) {
  const { data } = await db.from("market_listings").select("*").eq("id", id).maybeSingle();
  return data as any;
}
const listingItems = (l: any) => l.kind === "slab" ? { slabs: [l.item.slab] } : { cards: { [l.item.cardId]: 1 } };
const listingView = (l: any) => ({ id: l.id, seller: l.seller_name, kind: l.kind, cardId: l.card_id, price: l.price, slab: l.kind === "slab" ? { grade: l.item.slab.grade, isBlackLabel: !!l.item.slab.isBlackLabel, subgrades: l.item.slab.subgrades } : undefined, created_at: l.created_at });

// Livraisons reçues (ventes, échanges acceptés…) : appliquées à ta sauvegarde puis supprimées dans la même transaction
async function pendingDeliveries(userId: string) {
  const { data } = await db.from("deliveries").select("id, payload, created_at").eq("user_id", userId);
  return ((data ?? []) as any[]).sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)).slice(0, 50);
}
function applyDelivery(s: any, p: any) {
  if (p.coins) s.coins += Number(p.coins);
  if (p.gems) s.gems += Number(p.gems);
  giveItems(s, { cards: p.cards, slabs: p.slabs });
  for (const [k, v] of Object.entries(p.stats || {})) s.stats[k] = (s.stats[k] || 0) + Number(v);
  if (p.deals) track(s, "deals", Number(p.deals));
}
// Profil public : cosmétiques équipés + vitrine (mis à jour seulement quand ça change)
function profileExtras(s: any) {
  const eq = s.cosmetics.equipped, strip = (k: string | null) => (k ? k.split(":")[1] : null);
  const slabs = s.gradedCards.slice().sort((a: any, b: any) => b.grade - a.grade || slabQuality(b) - slabQuality(a)).slice(0, 8)
    .map((g: any) => ({ cardId: g.cardId, grade: g.grade, bl: !!g.isBlackLabel }));
  return { title: eq.title ? titleLabel(s, eq.title) || null : null, banner: strip(eq.banner), frame: strip(eq.frame), cardback: strip(eq.cardback), showcase: slabs };
}

const handlers: Record<string, (s: any, c: Ctx) => Promise<Out> | Out> = {
  sync: async (_s, c) => {
    const { data } = await db.from("trades").select("id").eq("to_user", c.user.id).eq("status", "pending");
    return { result: { pendingTrades: data?.length ?? 0 } };
  },

  buy_pack: (s) => {
    if (s.coins < PACK_COST) fail("no_coins", "Pas assez de pièces !");
    s.coins -= PACK_COST; s.packs += 1;
    return {};
  },

  free_pack: (s) => {
    const now = Date.now();
    if (now < s.nextFreePackAt) return { result: { granted: false } };
    s.packs += 1; s.nextFreePackAt = now + FREE_PACK_INTERVAL_MS;
    return { result: { granted: true } };
  },

  skip_timer: (s) => {
    if (s.gems < SKIP_COST) fail("no_gems", "Pas assez de gemmes !");
    s.gems -= SKIP_COST; s.packs += 1; s.nextFreePackAt = Date.now() + FREE_PACK_INTERVAL_MS;
    return {};
  },

  claim_daily: (s) => {
    if (s.lastDaily === parisDay()) fail("daily_taken", "Bonus déjà récupéré aujourd'hui, reviens demain !");
    const streak = s.lastDaily === parisDay(-1) ? (s.dailyStreak || 0) + 1 : 1;
    const gain = DAILY_BASE + DAILY_STREAK_STEP * Math.min(streak - 1, DAILY_STREAK_MAX);
    s.coins += gain; s.gems += DAILY_GEMS; s.lastDaily = parisDay(); s.dailyStreak = streak; track(s, "daily");
    return { result: { gain, gems: DAILY_GEMS, streak } };
  },

  open_pack: (s, c) => {
    const edition = String(c.body.edition || "E1");
    const count = Math.min(10, Math.max(1, Math.floor(Number(c.body.count) || 1)));
    const autoBuy = !!c.body.autoBuy;   // achète les boosters manquants avec des pièces
    const classic = c.list.filter((x) => x.edition !== "E4");
    const pulled: Card[] = [];
    let bought = 0;
    if (edition === "E4") {
      if (s.gems < ISEKAZ_COST * count) fail("no_gems", `Il faut 💎 ${ISEKAZ_COST * count} pour ouvrir ${count > 1 ? count + " boosters Isekaz" : "un booster Isekaz"}.`);
      s.gems -= ISEKAZ_COST * count;
      const series = c.list.filter((x) => x.edition === "E4");
      const handmade = series.filter((x) => x.handmade), regular = series.filter((x) => !x.handmade);
      for (let n = 0; n < count; n++) {
        for (let i = 0; i < ISEKAZ_CARDS - 1; i++) pulled.push(rollFrom(classic));
        pulled.push(pick(rnd() < ISEKAZ_HANDMADE_CHANCE && handmade.length ? handmade : regular));
      }
    } else {
      const pool = c.list.filter((x) => x.edition === edition);
      if (!pool.length) fail("bad_request", "Édition inconnue.");
      const missing = Math.max(0, count - s.packs);
      if (missing > 0) {
        if (!autoBuy) fail("no_pack", "Aucun booster disponible ! Achètes-en un ou attends le timer.");
        if (s.coins < missing * PACK_COST) fail("no_coins", "Pas assez de pièces pour acheter les boosters manquants.");
        s.coins -= missing * PACK_COST; s.packs += missing; bought = missing;
      }
      s.packs -= count;
      const rare = pool.filter((x) => ["R", "UR", "SEC"].includes(x.rarity));
      for (let n = 0; n < count; n++) {
        for (let i = 0; i < 4; i++) pulled.push(rollFrom(pool));
        pulled.push(rollFrom(rare));
      }
    }
    let discovery = 0, discoveryGems = 0;
    const bonuses: { id: string; coins: number; gems: number }[] = [];
    const gradedIds = new Set(s.gradedCards.map((g: any) => g.cardId));
    for (const card of pulled) {
      if (!s.collection[card.id] && !gradedIds.has(card.id)) {
        const coins = DISCOVERY_BONUS[card.rarity] || 0;
        const gems = (DISCOVERY_GEMS[card.rarity] || 0) + (card.edition === "E4" ? ISEKAZ_DISCOVERY_GEMS : 0);
        discovery += coins; discoveryGems += gems; bonuses.push({ id: card.id, coins, gems });
      }
      s.collection[card.id] = (s.collection[card.id] || 0) + 1;
    }
    s.coins += discovery; s.gems += discoveryGems;
    s.stats.packs += count; track(s, "packs", count); s.stats.discoveries += bonuses.length; track(s, "discoveries", bonuses.length);
    return { result: { cards: pulled.map((x) => x.id), discovery, discoveryGems, bonuses, count, bought } };
  },

  grade: (s, c) => {
    const cardId = String(c.body.cardId || "");
    const card = c.byId.get(cardId);
    if (!card || !s.collection[cardId]) fail("bad_card", "Sélectionne une carte valide.");
    const cost = GRADE_COSTS[card!.rarity];
    if (s.coins < cost) fail("no_coins", `Il faut ${cost} pièces pour grader cette carte.`);
    const alreadyHad = new Set(s.gradedCards.filter((g: any) => g.cardId === cardId).map((g: any) => g.grade));
    s.coins -= cost;
    s.collection[cardId] -= 1;
    if (s.collection[cardId] <= 0) delete s.collection[cardId];

    let r = rnd() * 100, grade = 10;
    for (const g of GRADES) { r -= GRADE_WEIGHTS[String(g)]; if (r < 0) { grade = g; break; } }
    const isBlackLabel = grade === 10 && rnd() > 0.7;
    const bump = (chance: number) => Math.min(10, grade + (rnd() < chance ? 0.5 : 0));
    const slab = {
      uid: newUid(s), cardId, grade, isBlackLabel,
      subgrades: {
        centering: isBlackLabel ? 10 : bump(0.5), corners: isBlackLabel ? 10 : grade,
        edges: isBlackLabel ? 10 : bump(0.4), surface: isBlackLabel ? 10 : grade,
      },
    };
    s.gradedCards.unshift(slab);
    s.stats.grades += 1; track(s, "grades");
    const allGrades = new Set([...alreadyHad, grade]).size === GRADES.length;
    return { result: { slab, isNew: !alreadyHad.has(grade), allGrades, hasNormal: (s.collection[cardId] || 0) > 0 },
      ops: [{ t: "monthly_inc", month: monthKey(), n: 1 }] };
  },

  // kind: "normal" (doublons d'une carte, ou "count" exemplaires) | "all_normal" | "slabs" (cardId?, grade?) | "card_all" (cardId)
  recycle: (s, c) => {
    const kind = String(c.body.kind || "");
    let gain = 0, count = 0;
    const normalDups = (id: string, max = Infinity) => {
      const card = c.byId.get(id);
      const qty = s.collection[id] || 0;
      if (!card || qty < 1) return;
      const n = Math.min(qty - 1, max);          // un exemplaire est toujours conservé
      if (n <= 0) return;
      s.collection[id] -= n; gain += n * RARITY[card.rarity].recycle; count += n;
    };
    if (kind === "normal") {
      const id = String(c.body.cardId || "");
      const card = c.byId.get(id);
      if (!card) fail("bad_card", "Carte inconnue.");
      const have = s.collection[id] || 0;
      let n = Math.max(1, Math.floor(Number(c.body.count) || 1));
      if (c.body.dupsOnly) n = Math.min(n, have - 1);   // depuis la fiche carte : on garde toujours un exemplaire
      if (n <= 0) fail("no_dup", "Aucun doublon à recycler !");
      if (n > have) fail("bad_card", "Tu n'as pas assez d'exemplaires.");
      s.collection[id] = have - n; if (s.collection[id] <= 0) delete s.collection[id];
      gain = n * RARITY[card!.rarity].recycle; count = n;
    } else if (kind === "all_normal") {
      for (const id of Object.keys(s.collection)) normalDups(id);
      for (const id of Object.keys(s.collection)) if (s.collection[id] <= 0) delete s.collection[id];
      if (!count) fail("no_dup", "Aucun doublon à recycler !");
    } else if (kind === "slabs") {
      let dups = duplicateSlabs(s);
      if (c.body.cardId) dups = dups.filter((g) => g.cardId === c.body.cardId);
      if (c.body.grade !== undefined && c.body.grade !== null) dups = dups.filter((g) => g.grade === Number(c.body.grade));
      if (!dups.length) fail("no_dup", "Aucun doublon gradé à recycler !");
      gain = dups.reduce((n, g) => n + slabValue(g, c.byId), 0); count = dups.length;
      removeSlabs(s, dups);
    } else if (kind === "card_all") {
      const id = String(c.body.cardId || "");
      if (!c.byId.has(id)) fail("bad_card", "Carte inconnue.");
      normalDups(id);
      const dups = duplicateSlabs(s).filter((g) => g.cardId === id);
      gain += dups.reduce((n, g) => n + slabValue(g, c.byId), 0); count += dups.length;
      removeSlabs(s, dups);
      if (!count) fail("no_dup", "Aucun doublon à recycler !");
    } else fail("bad_request", "Type de recyclage inconnu.");
    s.coins += gain; s.stats.recycled += count; track(s, "recycled", count);
    return { result: { gain, count } };
  },

  /* ----- Mini-jeux Pixel / Zoom : la manche (et sa réponse) reste côté serveur ----- */
  game_start: (s, c) => {
    const mode = String(c.body.mode);
    if (mode !== "pixel" && mode !== "zoom") fail("bad_request", "Mode inconnu.");
    if (s.games[mode] >= GAME_DAILY_PLAYS) fail("no_plays", "Plus de parties aujourd'hui pour ce jeu, reviens demain !");
    if (c.list.length < 4) fail("bad_request", "Pas assez de cartes pour jouer.");
    const target = pick(c.list);
    const options = shuffle([target, ...shuffle(c.list.filter((x) => x.id !== target.id)).slice(0, 3)]);
    let params: any, reward: number;
    if (mode === "pixel") { const cells = pick(PIXEL_CELLS); params = { cells }; reward = PIXEL_REWARD[String(cells)]; }
    else { const frac = pick(ZOOM_FRACS); params = { frac, x: rnd(), y: rnd() }; reward = ZOOM_REWARD[String(frac)]; }
    s.games[mode] += 1;                       // la partie est comptée dès le début
    const roundId = crypto.randomUUID();
    s._pending = { ...(s._pending || {}), [mode]: { roundId, cardId: target.id, reward } };
    return { result: { roundId, mode, target: target.id, options: options.map((o) => ({ id: o.id, name: o.name })), params, reward } };
  },

  game_answer: (s, c) => {
    const mode = String(c.body.mode);
    const p = s._pending?.[mode];
    if (!p || p.roundId !== c.body.roundId) fail("no_round", "Cette manche n'existe plus.");
    delete s._pending[mode];
    const ok = String(c.body.cardId) === p.cardId;
    let gems = 0;
    if (ok) {
      s.stats.wins += 1; track(s, "wins");
      s.coins += p.reward;
      if (rnd() < GEM_DROP_CHANCE) { gems = 1 + rint(3); s.gems += gems; }
    }
    const name = c.byId.get(p.cardId)?.name ?? "";
    return { result: { ok, correctId: p.cardId, name, reward: ok ? p.reward : 0, gems } };
  },

  bet: (s, c) => {
    const bet = Number(c.body.bet), index = Number(c.body.pick);
    if (!BET_OPTIONS.includes(bet) || ![0, 1, 2].includes(index)) fail("bad_request", "Mise invalide.");
    if (s.coins < bet) fail("no_coins", "Pas assez de pièces pour cette mise.");
    s.coins -= bet;
    const win = rint(3);
    const gain = index === win ? Math.round(bet * BET_MULT) : 0;
    s.coins += gain;
    return { result: { win, picked: index, bet, gain } };
  },


  /* ----- Succès, quêtes ----- */
  achievements_get: (s, c) => ({ result: { achievements: achievementsView(s, c) } }),
  claim_achievement: (s, c) => {
    const a = ACHIEVEMENTS.find((x) => x.id === String(c.body.id));
    if (!a) fail("bad_request", "Succès inconnu.");
    if (s.achieved[a!.id]) fail("already", "Récompense déjà récupérée.");
    const [cur, max] = a!.prog(s, c);
    if (cur < max) fail("not_ready", "Succès pas encore accompli.");
    s.achieved[a!.id] = true;
    giveReward(s, a!.reward);
    return { result: { reward: a!.reward, title: a!.reward.title ? titleLabel(s, a!.reward.title) : null, achievements: achievementsView(s, c) } };
  },
  quests_get: (s) => ({ result: { quests: questsView(s) } }),
  claim_quest: (s, c) => {
    const id = String(c.body.id);
    const view = questsView(s);
    const all = [...view.daily.map((q) => ({ ...q, key: q.id + "@" + s.quests.day })), ...view.weekly.map((q) => ({ ...q, key: q.id + "@" + s.quests.week }))];
    const q = all.find((x) => x.id === id);
    if (!q) fail("bad_request", "Quête inconnue.");
    if (s.quests.claimed[q!.key]) fail("already", "Récompense déjà récupérée.");
    if (q!.progress < q!.target) fail("not_ready", "Quête pas encore terminée.");
    s.quests.claimed[q!.key] = true;
    giveReward(s, { coins: q!.coins, gems: q!.gems });
    return { result: { reward: { coins: q!.coins || 0, gems: q!.gems || 0 }, quests: questsView(s) } };
  },

  /* ----- Cosmétiques ----- */
  buy_cosmetic: (s, c) => {
    const id = String(c.body.id), item = COSMETICS[id];
    if (!item || !item.price) fail("bad_request", "Objet indisponible à l'achat.");
    if (s.cosmetics.owned[id]) fail("already", "Tu possèdes déjà cet objet.");
    if (s.gems < item!.price!) fail("no_gems", `Il faut 💎 ${item!.price} pour cet objet.`);
    s.gems -= item!.price!; s.cosmetics.owned[id] = true;
    return { result: { id } };
  },
  equip: (s, c) => {
    const slot = String(c.body.slot), id = c.body.id ? String(c.body.id) : null;
    if (!["frame", "cardback", "banner", "title"].includes(slot)) fail("bad_request", "Emplacement inconnu.");
    if (id) {
      const isDyn = slot === "title" && !!s.cosmetics.labels[id];
      if (!(COSMETICS[id]?.slot === slot || isDyn) || !s.cosmetics.owned[id]) fail("not_owned", "Tu ne possèdes pas cet objet.");
    }
    s.cosmetics.equipped[slot] = id;
    return { result: { slot, id } };
  },

  /* ----- Profil ----- */
  set_profile: async (s, c) => {
    const patch: Record<string, unknown> = {};
    if (c.body.username !== undefined) {
      const name = String(c.body.username).trim();
      if (!NAME_RE.test(name)) fail("bad_name", "Pseudo invalide : 3 à 24 caractères (lettres, chiffres, . _ -).");
      const cur = await myProfile(c.user.id);
      if (cur && cur.username !== name) {
        if (cur.name_changed_at && Date.now() - Date.parse(cur.name_changed_at) < NAME_COOLDOWN_MS) {
          const days = Math.ceil((NAME_COOLDOWN_MS - (Date.now() - Date.parse(cur.name_changed_at))) / 86400000);
          fail("name_cooldown", `Tu pourras changer de pseudo dans ${days} jour${days > 1 ? "s" : ""}.`);
        }
        patch.username = name; patch.name_locked = true; patch.name_changed_at = new Date().toISOString();
      }
    }
    if (c.body.bio !== undefined) patch.bio = String(c.body.bio).slice(0, 200);
    if (c.body.is_public !== undefined) patch.is_public = !!c.body.is_public;
    if (Object.keys(patch).length) {
      const { error } = await db.from("profiles").update(patch).eq("user_id", c.user.id);
      if (error) {
        if (error.code === "23505") fail("name_taken", "Ce pseudo est déjà pris.");
        throw new Error("profil : " + error.message);
      }
    }
    return { result: { profile: await publicProfile(await myProfile(c.user.id), true) } };
  },
  profile_get: async (s, c) => {
    const name = String(c.body.username || "").trim();
    const row = name ? await findProfile(name) : await myProfile(c.user.id);
    if (!row || (!row.is_public && row.user_id !== c.user.id)) fail("not_found", "Joueur introuvable.");
    return { result: { profile: await publicProfile(row, true, true) } };
  },

  /* ----- Classement mensuel (cartes gradées dans le mois) ----- */
  monthly_board: async (s, c) => {
    const month = monthKey();
    const rows = await monthRows(month);
    const names = await profileNames(rows.map((r) => r.user_id));
    const top = rows.slice(0, 20).map((r, i) => ({ rank: i + 1, ...names.get(r.user_id), graded: r.graded })).filter((r) => r.username);
    const prev = monthKey(1), prevRows = await monthRows(prev);
    return { result: { month, top, claim: claimInfo(s, prev, prevRows, c.user.id) } };
  },
  claim_monthly: async (s, c) => {
    const prev = monthKey(1);
    if (s.monthlyClaimed[prev]) fail("already", "Récompense du mois déjà récupérée.");
    const rows = await monthRows(prev);
    const info = claimInfo(s, prev, rows, c.user.id);
    if (!info) fail("no_reward", "Pas de récompense pour le mois dernier.");
    s.monthlyClaimed[prev] = true;
    giveReward(s, { coins: info!.coins, gems: info!.gems });
    if (info!.champ) { const key = "title:champ-" + prev; s.cosmetics.owned[key] = true; s.cosmetics.labels[key] = "Maître gradeur " + prev; }
    return { result: { month: prev, rank: info!.rank, coins: info!.coins, gems: info!.gems, champ: !!info!.champ } };
  },

  /* ----- Échanges entre joueurs ----- */
  trade_propose: async (s, c) => {
    const target = await findProfile(String(c.body.to || "").trim());
    if (!target) fail("not_found", "Joueur introuvable.");
    if (target!.user_id === c.user.id) fail("bad_request", "Tu ne peux pas t'échanger des cartes avec toi-même.");
    const mine = await myProfile(c.user.id);
    const { data: pending } = await db.from("trades").select("id").eq("from_user", c.user.id).eq("status", "pending");
    if ((pending?.length ?? 0) >= TRADE_MAX_PENDING) fail("too_many", `Tu as déjà ${TRADE_MAX_PENDING} propositions en attente.`);
    const offerIn = normItems(c.body.offer), wantIn = normItems(c.body.want);
    if (!itemCount(offerIn) && !itemCount(wantIn)) fail("bad_request", "Choisis au moins une carte.");
    if (itemCount(offerIn) > TRADE_MAX_ITEMS || itemCount(wantIn) > TRADE_MAX_ITEMS) fail("bad_request", "Trop de cartes dans cet échange.");
    const offer = takeItems(s, offerIn, c);                       // mises sous séquestre
    const tSave = await loadSave(target!.user_id);
    const want = describeWanted(tSave ? normalize(structuredClone(tSave.data)) : null, wantIn, c);
    return { result: { sent: true }, ops: [{ t: "trade_new", from: c.user.id, to: target!.user_id, from_name: mine?.username ?? "Joueur", to_name: target!.username, offer, want }] };
  },
  trades_list: async (s, c) => {
    const { data: out } = await db.from("trades").select("*").eq("from_user", c.user.id);
    const { data: inc } = await db.from("trades").select("*").eq("to_user", c.user.id);
    const ops: Record<string, unknown>[] = [];
    const now = Date.now();
    for (const t of out ?? []) {                                  // expiration paresseuse de mes propositions
      if (t.status === "pending" && now - Date.parse(t.created_at) > TRADE_EXPIRY_MS) {
        giveItems(s, t.offer); ops.push({ t: "trade_set", id: t.id, from: "pending", to: "expired" }); t.status = "expired";
      }
    }
    const view = (t: any) => ({ id: t.id, from: t.from_name, to: t.to_name, offer: t.offer, want: t.want, status: t.status, created_at: t.created_at });
    const byDate = (a: any, b: any) => Date.parse(b.created_at) - Date.parse(a.created_at);
    const incoming = (inc ?? []).filter((t: any) => t.status === "pending" && now - Date.parse(t.created_at) <= TRADE_EXPIRY_MS).sort(byDate).map(view);
    const outgoing = (out ?? []).filter((t: any) => t.status === "pending").sort(byDate).map(view);
    const history = [...(out ?? []), ...(inc ?? [])].filter((t: any) => t.status !== "pending").sort(byDate).slice(0, 20).map(view);
    return { result: { incoming, outgoing, history }, ops };
  },
  trade_cancel: async (s, c) => {
    const t = await getTrade(String(c.body.id));
    if (!t || t.from_user !== c.user.id || t.status !== "pending") fail("not_found", "Proposition introuvable.");
    giveItems(s, t!.offer);
    return { result: { ok: true }, ops: [{ t: "trade_set", id: t!.id, from: "pending", to: "cancelled" }] };
  },
  trade_decline: async (s, c) => {
    const t = await getTrade(String(c.body.id));
    if (!t || t.to_user !== c.user.id || t.status !== "pending") fail("not_found", "Proposition introuvable.");
    return { result: { ok: true }, ops: [
      { t: "trade_set", id: t!.id, from: "pending", to: "declined" },
      { t: "deliver", user: t!.from_user, payload: { cards: t!.offer.cards, slabs: t!.offer.slabs, note: `${t!.to_name} a refusé ton échange (tes cartes te sont rendues).` } },
    ] };
  },
  trade_accept: async (s, c) => {
    const t = await getTrade(String(c.body.id));
    if (!t || t.to_user !== c.user.id || t.status !== "pending") fail("not_found", "Proposition introuvable ou déjà traitée.");
    if (Date.now() - Date.parse(t!.created_at) > TRADE_EXPIRY_MS) fail("expired", "Cette proposition a expiré.");
    const give = takeItems(s, { cards: t!.want.cards || {}, slabs: (t!.want.slabs || []).map((x: any) => x.uid) }, c);   // ce que tu donnes
    giveItems(s, t!.offer);                                                                                         // ce que tu reçois
    s.stats.trades += 1; track(s, "deals");
    return { result: { received: { cards: t!.offer.cards, slabs: t!.offer.slabs } }, ops: [
      { t: "trade_set", id: t!.id, from: "pending", to: "accepted" },
      { t: "deliver", user: t!.from_user, payload: { cards: give.cards, slabs: give.slabs, stats: { trades: 1 }, deals: 1, note: `${t!.to_name} a accepté ton échange !` } },
    ] };
  },

  /* ----- Marché public ----- */
  market_browse: async (s, c) => {
    const { data } = await db.from("market_listings").select("id, seller, seller_name, kind, card_id, item, price, created_at").eq("status", "active");
    let rows = (data ?? []) as any[];
    if (c.body.kind === "card" || c.body.kind === "slab") rows = rows.filter((r) => r.kind === c.body.kind);
    if (c.body.cardId) rows = rows.filter((r) => r.card_id === String(c.body.cardId));
    rows.sort((a, b) => a.price - b.price || Date.parse(a.created_at) - Date.parse(b.created_at));
    const mine = rows.filter((r) => r.seller === c.user.id).map(listingView);
    const others = rows.filter((r) => r.seller !== c.user.id).slice(0, 120).map(listingView);
    const { data: myAll } = await db.from("market_listings").select("id, seller, seller_name, kind, card_id, item, price, created_at").eq("seller", c.user.id).eq("status", "active");
    return { result: { listings: others, mine: (myAll ?? []).map(listingView), taxPct: MARKET_TAX * 100, mineCount: mine.length } };
  },
  market_list: async (s, c) => {
    const { data: active } = await db.from("market_listings").select("id").eq("seller", c.user.id).eq("status", "active");
    const have = active?.length ?? 0;
    const me = await myProfile(c.user.id);
    const ops: Record<string, unknown>[] = [];
    const kind = String(c.body.kind);
    if (kind === "card") {
      const id = String(c.body.cardId || ""), card = c.byId.get(id);
      const qty = Math.min(10, Math.max(1, Math.floor(Number(c.body.qty) || 1)));
      if (!card || (s.collection[id] || 0) < qty) fail("bad_card", "Tu n'as pas assez d'exemplaires.");
      if (have + qty > MARKET_MAX_LISTINGS) fail("too_many", `Maximum ${MARKET_MAX_LISTINGS} annonces en même temps.`);
      const price = card!.handmade ? MARKET_HANDMADE_PRICE : MARKET_PRICE[card!.rarity];
      s.collection[id] -= qty; if (s.collection[id] <= 0) delete s.collection[id];
      for (let i = 0; i < qty; i++) ops.push({ t: "listing_new", seller_name: me?.username ?? "Joueur", kind: "card", card_id: id, item: { cardId: id }, price });
      return { result: { listed: qty, price }, ops };
    }
    if (kind === "slab") {
      const slab = s.gradedCards.find((g: any) => g.uid === String(c.body.uid));
      const price = Math.floor(Number(c.body.price));
      if (!slab) fail("bad_card", "Carte gradée introuvable.");
      if (!(price >= SLAB_MIN_PRICE && price <= SLAB_MAX_PRICE)) fail("bad_price", `Le prix doit être entre ${SLAB_MIN_PRICE} et ${SLAB_MAX_PRICE} pièces.`);
      if (have + 1 > MARKET_MAX_LISTINGS) fail("too_many", `Maximum ${MARKET_MAX_LISTINGS} annonces en même temps.`);
      s.gradedCards = s.gradedCards.filter((g: any) => g !== slab);
      ops.push({ t: "listing_new", seller_name: me?.username ?? "Joueur", kind: "slab", card_id: slab.cardId, item: { slab }, price });
      return { result: { listed: 1, price }, ops };
    }
    fail("bad_request", "Type d'annonce inconnu.");
    return {};
  },
  market_cancel: async (s, c) => {
    const l = await getListing(String(c.body.id));
    if (!l || l.seller !== c.user.id || l.status !== "active") fail("not_found", "Annonce introuvable.");
    giveItems(s, listingItems(l!));
    return { result: { ok: true }, ops: [{ t: "listing_set", id: l!.id, from: "active", to: "cancelled" }] };
  },
  market_buy: async (s, c) => {
    const l = await getListing(String(c.body.id));
    if (!l || l.status !== "active") fail("not_found", "Cette annonce n'est plus disponible.");
    if (l!.seller === c.user.id) fail("bad_request", "C'est ta propre annonce.");
    if (s.coins < l!.price) fail("no_coins", `Il te faut 🪙 ${l!.price}.`);
    s.coins -= l!.price; giveItems(s, listingItems(l!));
    s.stats.purchases += 1; track(s, "deals");
    const proceeds = Math.floor(l!.price * (1 - MARKET_TAX));
    const me = await myProfile(c.user.id);
    return { result: { price: l!.price, kind: l!.kind, cardId: l!.card_id }, ops: [
      { t: "listing_set", id: l!.id, from: "active", to: "sold", buyer: c.user.id },
      { t: "deliver", user: l!.seller, payload: { coins: proceeds, stats: { sales: 1 }, deals: 1, note: `${me?.username ?? "Un joueur"} t'a acheté « ${c.byId.get(l!.card_id)?.name ?? "une carte"} » : +🪙 ${proceeds} (taxe ${MARKET_TAX * 100} % déduite).` } },
    ] };
  },

  /* ----- Bonus Discord ----- */
  claim_discord_bonus: async (s, c) => {
    const discordId = c.user.user_metadata?.provider_id;
    if (!discordId) fail("error", "Compte non lié à Discord.");
    if (s.discordBonus) return { result: { status: "already" } };
    // La ligne bonus_claims garde une trace par compte Discord ; un doublon n'empêche pas le versement si la sauvegarde n'a pas le bonus
    const { error } = await db.from("bonus_claims").insert({ discord_id: String(discordId), bonus: "discord_login" });
    if (error && error.code !== "23505") { console.error(error); fail("error", "Erreur d'enregistrement du bonus."); }
    s.discordBonus = true; s.discordGems = true; s.coins += DISCORD_BONUS; s.gems += DISCORD_GEMS;
    return { result: { status: "ok", coins: DISCORD_BONUS, gems: DISCORD_GEMS } };
  },

  claim_server_bonus: async (s, c) => {
    const discordId = c.user.user_metadata?.provider_id;
    if (!discordId) fail("error", "Compte non lié à Discord.");
    if (s.serverBonus) return { result: { status: "already" } };
    const botToken = Deno.env.get("DISCORD_BOT_TOKEN");
    if (!botToken) fail("error", "Bonus indisponible (configuration serveur).");
    const r = await fetch(`https://discord.com/api/v10/guilds/${GUILD_ID}/members/${discordId}`, {
      headers: { Authorization: `Bot ${botToken}`, "User-Agent": "TCGIsekazBot (https://lazynk.github.io/tcgisekaz, 1.0)" },
    });
    if (r.status === 404) return { result: { status: "not_member" } };
    if (!r.ok) { console.error("Discord API", r.status, await r.text()); fail("error", "Vérification Discord impossible pour le moment."); }
    const { data: existing } = await db.from("bonus_claims").select("discord_id")
      .eq("discord_id", String(discordId)).eq("bonus", "server_join").maybeSingle();
    if (!existing) {
      const { error } = await db.from("bonus_claims").insert({ discord_id: String(discordId), bonus: "server_join" });
      if (error && error.code !== "23505") { console.error(error); fail("error", "Erreur d'enregistrement du bonus."); }
    }
    s.serverBonus = true; s.serverGems = true; s.coins += SERVER_BONUS; s.gems += SERVER_GEMS;
    return { result: { status: "ok", coins: SERVER_BONUS, gems: SERVER_GEMS } };
  },
};

/* ---------------- Lecture / écriture de la sauvegarde (verrou optimiste par version) ---------------- */
async function loadSave(userId: string) {
  const { data, error } = await db.from("saves").select("data, version").eq("user_id", userId).maybeSingle();
  if (error) throw new Error("lecture sauvegarde : " + error.message);
  return data as { data: any; version: number } | null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  try {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const { data: { user } } = await db.auth.getUser(jwt);
    if (!user) return json({ ok: false, error: "unauthorized" }, 401);

    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");
    const handler = handlers[action];
    if (!handler) return json({ ok: false, error: "bad_request", message: "Action inconnue." });

    const { list, byId } = await cards();
    const ctx: Ctx = { user, byId, list, body };

    for (let attempt = 0; attempt < 5; attempt++) {
      let row = await loadSave(user.id);
      let s: any;
      let created = false, imported = false;
      if (!row) {
        // Premier passage : on crée la sauvegarde (progression d'invité importée, plafonnée)
        imported = action === "sync" && !!body.guest;
        s = imported ? sanitizeImport(body.guest, byId) : freshState();
        created = true;
        const { error } = await db.from("saves").insert({ user_id: user.id, data: s, version: 1 });
        if (error && error.code !== "23505") throw new Error("création sauvegarde : " + error.message);
        row = await loadSave(user.id);
        if (!row) continue;
      }
      s = normalize(structuredClone(row.data));
      // Livraisons en attente (ventes, échanges acceptés…) : appliquées avant l'action
      const deliveries = await pendingDeliveries(user.id);
      const received: string[] = [];
      for (const d of deliveries) { applyDelivery(s, d.payload); if (d.payload?.note) received.push(String(d.payload.note)); }
      const claim = deliveries.map((d) => d.id);
      let out: Out;
      try {
        out = await handler(s, ctx);
      } catch (e) {
        if (e instanceof GameError) return json({ ok: false, error: e.code, message: e.message, state: publicState(s), now: Date.now(), day: parisDay() });
        throw e;
      }
      const completeGems = awardComplete(s, byId);
      const extras = profileExtras(s), extrasKey = JSON.stringify(extras);
      const extrasChanged = s._extras !== extrasKey;
      s._extras = extrasKey;
      const { data: res, error } = await db.rpc("commit_save", { p_user: user.id, p_version: row.version, p_data: s, p_claim: claim, p_ops: out.ops ?? [] });
      if (error) throw new Error("écriture sauvegarde : " + error.message);
      if (res !== "ok") {
        if (String(res).includes("conflict")) continue;      // sauvegarde modifiée entre-temps, ou état d'échange/annonce changé : on relit et on réessaie
        throw new Error("commit_save : " + res);
      }
      if (extrasChanged) await db.from("profiles").update(extras).eq("user_id", user.id);
      return json({ ok: true, state: publicState(s), now: Date.now(), day: parisDay(), result: out.result ?? {}, completeGems, created, imported, received });
    }
    return json({ ok: false, error: "busy", message: "Serveur occupé, réessaie dans un instant." });
  } catch (e) {
    console.error(e);
    return json({ ok: false, error: "server", message: "Erreur serveur, réessaie dans un instant." });
  }
});
