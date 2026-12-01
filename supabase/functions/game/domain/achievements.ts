import { CHIBI_EDITION, ISEKAZ_EDITION } from "../config/packs.ts";
import type { CardCatalog, PlayerStats, Reward } from "./types.ts";

/** Everything achievements are computed from, loaded once per request. */
export interface AchievementFacts {
  stats: PlayerStats;
  ownedCardIds: ReadonlySet<string>;
  hasGemMint: boolean;
  hasBlackLabel: boolean;
  completedCards: number;
  dailyStreak: number;
  bonusesClaimed: number;
}

export interface Achievement {
  id: string;
  label: string;
  desc: string;
  reward: Reward;
  progress: (facts: AchievementFacts, cards: CardCatalog) => [current: number, target: number];
}

const count = (current: number, target: number): [number, number] => [Math.min(current, target), target];
const flag = (value: boolean): number => (value ? 1 : 0);
const ownedWhere = (f: AchievementFacts, cards: CardCatalog, test: (c: { rarity: string; edition: string }) => boolean) =>
  [...f.ownedCardIds].filter((id) => { const c = cards.byId.get(id); return c !== undefined && test(c); }).length;

export const ACHIEVEMENTS: readonly Achievement[] = [
  { id: "pk1", label: "Premier booster", desc: "Ouvre 1 booster", reward: { coins: 50, gems: 5 }, progress: (f) => count(f.stats.packsOpened, 1) },
  { id: "pk25", label: "Habitué", desc: "Ouvre 25 boosters", reward: { gems: 25 }, progress: (f) => count(f.stats.packsOpened, 25) },
  { id: "pk100", label: "Accro aux boosters", desc: "Ouvre 100 boosters", reward: { gems: 75 }, progress: (f) => count(f.stats.packsOpened, 100) },
  { id: "pk500", label: "Ouvreur compulsif", desc: "Ouvre 500 boosters", reward: { gems: 250, title: "title:r_packs" }, progress: (f) => count(f.stats.packsOpened, 500) },
  { id: "uc25", label: "Collectionneur", desc: "Possède 25 cartes différentes", reward: { coins: 100, gems: 10 }, progress: (f) => count(f.ownedCardIds.size, 25) },
  { id: "uc60", label: "Grand collectionneur", desc: "Possède 60 cartes différentes", reward: { gems: 50 }, progress: (f) => count(f.ownedCardIds.size, 60) },
  { id: "ucall", label: "Collection complète", desc: "Possède toutes les cartes", reward: { gems: 300, title: "title:r_cards" }, progress: (f, c) => count(f.ownedCardIds.size, c.list.length) },
  { id: "sec1", label: "Chasseur de secrètes", desc: "Obtiens une carte secrète", reward: { gems: 40 }, progress: (f, c) => count(ownedWhere(f, c, (x) => x.rarity === "SEC"), 1) },
  { id: "isk5", label: "Voyageur d'un autre monde", desc: "Possède 5 cartes Isekaz différentes", reward: { gems: 60 }, progress: (f, c) => count(ownedWhere(f, c, (x) => x.edition === ISEKAZ_EDITION), 5) },
  { id: "iskall", label: "Maître Isekaz", desc: "Possède toutes les cartes Isekaz", reward: { gems: 200, title: "title:r_isekaz" }, progress: (f, c) => count(ownedWhere(f, c, (x) => x.edition === ISEKAZ_EDITION), c.list.filter((x) => x.edition === ISEKAZ_EDITION).length) },
  { id: "var1", label: "Chasseur de variantes", desc: "Obtiens une carte variante", reward: { gems: 75 }, progress: (f, c) => count(ownedWhere(f, c, (x) => x.rarity === "VAR"), 1) },
  { id: "chb10", label: "Petit mais costaud", desc: "Possède 10 cartes Chibi différentes", reward: { coins: 150, gems: 15 }, progress: (f, c) => count(ownedWhere(f, c, (x) => x.edition === CHIBI_EDITION), 10) },
  { id: "chb30", label: "Fan de chibis", desc: "Possède 30 cartes Chibi différentes", reward: { gems: 80 }, progress: (f, c) => count(ownedWhere(f, c, (x) => x.edition === CHIBI_EDITION), 30) },
  { id: "chball", label: "Maître Chibi", desc: "Possède toutes les cartes Chibi", reward: { gems: 300, title: "title:r_chibi" }, progress: (f, c) => count(ownedWhere(f, c, (x) => x.edition === CHIBI_EDITION), c.list.filter((x) => x.edition === CHIBI_EDITION).length) },
  { id: "gr1", label: "Premier grading", desc: "Gradue 1 carte", reward: { coins: 80, gems: 5 }, progress: (f) => count(f.stats.cardsGraded, 1) },
  { id: "gr10", label: "Expert", desc: "Gradue 10 cartes", reward: { gems: 30 }, progress: (f) => count(f.stats.cardsGraded, 10) },
  { id: "gr50", label: "Maître gradeur", desc: "Gradue 50 cartes", reward: { gems: 100 }, progress: (f) => count(f.stats.cardsGraded, 50) },
  { id: "gem10", label: "Gem Mint", desc: "Obtiens une carte notée 10", reward: { gems: 40 }, progress: (f) => count(flag(f.hasGemMint), 1) },
  { id: "black", label: "Black Label", desc: "Obtiens une carte Black Label", reward: { gems: 100, title: "title:r_black" }, progress: (f) => count(flag(f.hasBlackLabel), 1) },
  { id: "cmp1", label: "Carte complète", desc: "Complète 1 carte (12 versions)", reward: { gems: 60 }, progress: (f) => count(f.completedCards, 1) },
  { id: "cmp5", label: "Perfectionniste", desc: "Complète 5 cartes", reward: { gems: 250, title: "title:r_complete" }, progress: (f) => count(f.completedCards, 5) },
  { id: "win10", label: "Bon joueur", desc: "Gagne 10 mini-jeux", reward: { coins: 150, gems: 10 }, progress: (f) => count(f.stats.gamesWon, 10) },
  { id: "win50", label: "Œil de lynx", desc: "Gagne 50 mini-jeux", reward: { gems: 60 }, progress: (f) => count(f.stats.gamesWon, 50) },
  { id: "tr1", label: "Premier échange", desc: "Termine 1 échange", reward: { gems: 25 }, progress: (f) => count(f.stats.tradesCompleted, 1) },
  { id: "tr10", label: "Négociateur", desc: "Termine 10 échanges", reward: { gems: 75, title: "title:r_trader" }, progress: (f) => count(f.stats.tradesCompleted, 10) },
  { id: "sl1", label: "Première vente", desc: "Vends 1 carte au marché", reward: { coins: 100, gems: 10 }, progress: (f) => count(f.stats.sales, 1) },
  { id: "sl10", label: "Marchand", desc: "Vends 10 cartes au marché", reward: { gems: 60, title: "title:r_merchant" }, progress: (f) => count(f.stats.sales, 10) },
  { id: "st7", label: "Une semaine !", desc: "Bonus quotidien 7 jours d'affilée", reward: { gems: 40 }, progress: (f) => count(f.dailyStreak, 7) },
  { id: "st30", label: "Fidèle au poste", desc: "Bonus quotidien 30 jours d'affilée", reward: { gems: 150, title: "title:r_streak" }, progress: (f) => count(f.dailyStreak, 30) },
  { id: "disc", label: "Membre de la communauté", desc: "Récupère les deux bonus Discord", reward: { gems: 25 }, progress: (f) => count(f.bonusesClaimed, 2) },
];
