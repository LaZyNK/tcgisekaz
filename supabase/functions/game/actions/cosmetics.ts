import type { ActionHandler } from "../core/context.ts";
import { fail } from "../core/errors.ts";
import { COSMETIC_SLOTS, type CosmeticSlot } from "../domain/enums.ts";
import { equipCosmetic, findCosmetic, grantCosmetic, ownsCosmetic, unequipSlot } from "../repositories/cosmetics.ts";
import { text } from "../utils/validation.ts";

export const buyCosmetic: ActionHandler = async ({ db, player, body }) => {
  const id = text(body.id);
  const item = await findCosmetic(db, id);
  if (!item || item.price === null) fail("bad_request", "Objet indisponible à l'achat.");
  if (await ownsCosmetic(db, player.id, id)) fail("already", "Tu possèdes déjà cet objet.");
  if (item.currency === "coins") {
    if (player.coins < item.price) fail("no_coins", `Il faut 🪙 ${item.price} pour cet objet.`);
    player.coins -= item.price;
  } else {
    if (player.gems < item.price) fail("no_gems", `Il faut 💎 ${item.price} pour cet objet.`);
    player.gems -= item.price;
  }
  await grantCosmetic(db, player.id, id);
  return { id };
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
