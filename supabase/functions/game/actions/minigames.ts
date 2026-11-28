import {
  BET_MULTIPLIER, BET_OPTIONS, BET_SLOTS, GAME_DAILY_PLAYS, GEM_DROP_CHANCE, PIXEL_LEVELS, ROUND_OPTIONS, ZOOM_LEVELS,
} from "../config/minigames.ts";
import type { ActionHandler } from "../core/context.ts";
import { fail } from "../core/errors.ts";
import { GAME_MODES, type GameMode } from "../domain/enums.ts";
import { getPlaysOn, recordPlay, saveRound, takeRound } from "../repositories/games.ts";
import { incrementStats } from "../repositories/stats.ts";
import { trackQuest } from "../services/quests.ts";
import { parisDay } from "../utils/dates.ts";
import { pick, rint, rnd, shuffle } from "../utils/random.ts";
import { text } from "../utils/validation.ts";

const parseMode = (value: unknown): GameMode => {
  const mode = text(value);
  if (!(GAME_MODES as readonly string[]).includes(mode)) fail("bad_request", "Mode inconnu.");
  return mode as GameMode;
};

/** Starts a Pixel / Zoom round. The target card (the answer) never leaves the server until the round is answered. */
export const gameStart: ActionHandler = async ({ db, player, cards, body }) => {
  const mode = parseMode(body.mode);
  const day = parisDay();
  if ((await getPlaysOn(db, player.id, day))[mode] >= GAME_DAILY_PLAYS) {
    fail("no_plays", "Plus de parties aujourd'hui pour ce jeu, reviens demain !");
  }
  if (cards.list.length < ROUND_OPTIONS) fail("bad_request", "Pas assez de cartes pour jouer.");

  const target = pick(cards.list);
  const decoys = shuffle(cards.list.filter((c) => c.id !== target.id)).slice(0, ROUND_OPTIONS - 1);
  const options = shuffle([target, ...decoys]);
  let params: Record<string, number>;
  let reward: number;
  if (mode === "pixel") {
    const level = pick(PIXEL_LEVELS);
    params = { cells: level.cells };
    reward = level.reward;
  } else {
    const level = pick(ZOOM_LEVELS);
    params = { frac: level.fraction, x: rnd(), y: rnd() };
    reward = level.reward;
  }

  await recordPlay(db, player.id, mode, day);   // a round counts as soon as it starts
  const roundId = crypto.randomUUID();
  await saveRound(db, player.id, { id: roundId, mode, cardId: target.id, reward });
  return { roundId, mode, target: target.id, options: options.map((c) => ({ id: c.id, name: c.name })), params, reward };
};

export const gameAnswer: ActionHandler = async ({ db, player, cards, body }) => {
  const mode = parseMode(body.mode);
  const round = await takeRound(db, player.id, mode, text(body.roundId));
  if (!round) fail("no_round", "Cette manche n'existe plus.");

  const won = text(body.cardId) === round.cardId;
  let gems = 0;
  if (won) {
    player.coins += round.reward;
    if (rnd() < GEM_DROP_CHANCE) {
      gems = 1 + rint(3);
      player.gems += gems;
    }
    await incrementStats(db, player.id, { gamesWon: 1 });
    await trackQuest(db, player.id, "wins");
  }
  return { ok: won, correctId: round.cardId, name: cards.byId.get(round.cardId)?.name ?? "", reward: won ? round.reward : 0, gems };
};

/** Shell game: pick one of three slots, win the bet times the multiplier if it hides the prize. */
export const bet: ActionHandler = ({ player, body }) => {
  const stake = Number(body.bet);
  const picked = Number(body.pick);
  if (!BET_OPTIONS.includes(stake) || !Number.isInteger(picked) || picked < 0 || picked >= BET_SLOTS) fail("bad_request", "Mise invalide.");
  if (player.coins < stake) fail("no_coins", "Pas assez de pièces pour cette mise.");
  const win = rint(BET_SLOTS);
  const gain = picked === win ? Math.round(stake * BET_MULTIPLIER) : 0;
  player.coins += gain - stake;
  return Promise.resolve({ win, picked, bet: stake, gain });
};
