import { BANNER_DRAW_COST_COINS } from "../config/economy.ts";
import { BANNER_RARITY_WEIGHTS } from "../config/rarity.ts";
import type { ActionHandler } from "../core/context.ts";
import { fail } from "../core/errors.ts";
import { bannerCardId } from "../domain/banners.ts";
import { COSMETIC_SLOTS, type CosmeticSlot } from "../domain/enums.ts";
import { drawableBanners, equipCosmetic, findCosmetic, grantCosmetic, ownsCosmetic, unequipSlot } from "../repositories/cosmetics.ts";
import { pick, pickWeighted } from "../utils/random.ts";
import { text } from "../utils/validation.ts";

export const buyCosmetic: ActionHandler = async ({ db, player, body }) => {
  const id = text(body.id);
  const item = await findCosmetic(db, id);
  if (!item || item.price === null) fail("bad_request", "Objet indisponible à l'achat.");
  if (await ownsCosmetic(db, player.id, id)) fail("already", "Tu possèdes déjà cet objet.");
  if (player.gems < item.price) fail("no_gems", `Il faut 💎 ${item.price} pour cet objet.`);
  player.gems -= item.price;
  await grantCosmetic(db, player.id, id);
  return { id };
};

/**
 * Opens a banner booster: one banner the player does not have yet, so never a duplicate. A rarity whose banners are all
 * owned leaves the draw, and the others share its chances.
 */
export const drawBanner: ActionHandler = async ({ db, player, reveal }) => {
  const missing = await drawableBanners(db, player.id);
  if (!missing.length) fail("already", "Tu as déjà toutes les bannières des boosters !");
  if (player.coins < BANNER_DRAW_COST_COINS) fail("no_coins", `Il faut 🪙 ${BANNER_DRAW_COST_COINS} pour un booster de bannières.`);
  const rarity = pickWeighted([...new Set(missing.map((b) => b.rarity))], (r) => BANNER_RARITY_WEIGHTS[r]);
  const { id } = pick(missing.filter((b) => b.rarity === rarity));
  player.coins -= BANNER_DRAW_COST_COINS;
  await grantCosmetic(db, player.id, id);
  const card = bannerCardId(id.split(":")[1]);
  if (card) reveal([card]);
  return { id, left: missing.length - 1 };
};

/** Equips an owned cosmetic in its slot, or empties the slot when no id is given. */
export const equip: ActionHandler = async ({ db, player, body }) => {
  const slot = text(body.slot) as CosmeticSlot;
  if (!COSMETIC_SLOTS.includes(slot)) fail("bad_request", "Emplacement inconnu.");
  const id = body.id ? text(body.id) : null;
  if (id) {
    const item = await findCosmetic(db, id);
    if (item?.slot !== slot || !(await ownsCosmetic(db, player.id, id))) fail("not_owned", "Tu ne possèdes pas cet objet.");
    await equipCosmetic(db, player.id, slot, id);
  } else {
    await unequipSlot(db, player.id, slot);
  }
  return { slot, id };
};
