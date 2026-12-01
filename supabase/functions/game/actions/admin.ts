import {
  ADMIN_MAX_BALANCE, ADMIN_MAX_CARD_QUANTITY, ADMIN_PLAYER_SEARCH_MAX_LENGTH, ADMIN_PLAYERS_PAGE_SIZE,
} from "../config/admin.ts";
import { CARD_ID_PATTERN } from "../config/catalog.ts";
import { GEM_MINT_GRADE, GRADES } from "../config/grading.ts";
import { BIO_MAX_LENGTH, USERNAME_PATTERN } from "../config/social.ts";
import { type ActionContext, type ActionHandler, readOnly } from "../core/context.ts";
import type { Db } from "../core/db.ts";
import { fail } from "../core/errors.ts";
import { type CardFields, parseCard } from "../domain/catalog.ts";
import { plainSlab } from "../domain/grading.ts";
import type { Card } from "../domain/types.ts";
import { type AdminPlayerPatch, findPlayerForAdmin, searchPlayers, updatePlayer } from "../repositories/admin.ts";
import { replaceImage } from "../repositories/card-images.ts";
import {
  cardExists, cosmeticsNamedAfter, deleteCard, insertCard, invalidateCatalog, listCatalog, renumberCard, updateCard,
} from "../repositories/cards.ts";
import { addCards, removeCards } from "../repositories/collection.ts";
import { findCosmetic, grantCosmetic, revokeCosmetic } from "../repositories/cosmetics.ts";
import { lockPlayers } from "../repositories/players.ts";
import { createSlabs, findOwnedByUids, retire } from "../repositories/slabs.ts";
import { playerSheet } from "../services/admin.ts";
import { checkStored, parseUploaded, planUpload } from "../services/card-image-upload.ts";
import { clampInt, isUuid, text, toInt } from "../utils/validation.ts";

// ---- Inputs -----------------------------------------------------------------------------------------------------

const BALANCE_LABELS = { coins: "pièces", gems: "diamants", packs: "boosters" } as const;

/** A JSON number only: an empty input must not quietly become 0. */
function balance(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > ADMIN_MAX_BALANCE) {
    fail("bad_request", `Valeur invalide pour les ${label} (entier de 0 à ${ADMIN_MAX_BALANCE}).`);
  }
  return value;
}

/** Only the fields an admin may change are read from the body: this is what keeps `role` out of reach. */
function playerPatch(body: ActionContext["body"]): AdminPlayerPatch {
  const patch: AdminPlayerPatch = {};
  if (body.username !== undefined) {
    const username = text(body.username).trim();
    if (!USERNAME_PATTERN.test(username)) fail("bad_name", "Pseudo invalide : 3 à 24 caractères (lettres, chiffres, . _ -).");
    patch.username = username;
  }
  if (body.bio !== undefined) patch.bio = text(body.bio).slice(0, BIO_MAX_LENGTH);
  if (body.isPublic !== undefined) patch.isPublic = !!body.isPublic;
  if (body.leaderboardHidden !== undefined) patch.leaderboardHidden = !!body.leaderboardHidden;
  for (const key of ["coins", "gems", "packs"] as const) {
    if (body[key] !== undefined) patch[key] = balance(body[key], BALANCE_LABELS[key]);
  }
  return patch;
}

function cardOf({ cards, body }: ActionContext): Card {
  const card = cards.byId.get(text(body.cardId));
  if (!card) fail("bad_card", "Carte inconnue.");
  return card;
}

function quantityOf(body: ActionContext["body"]): number {
  const quantity = toInt(body.quantity);
  if (quantity < 1 || quantity > ADMIN_MAX_CARD_QUANTITY) fail("bad_request", `Quantité invalide (de 1 à ${ADMIN_MAX_CARD_QUANTITY}).`);
  return quantity;
}

async function cosmeticOf({ db, body }: ActionContext) {
  const cosmetic = await findCosmetic(db, text(body.cosmeticId));
  if (!cosmetic) fail("bad_request", "Cosmétique inconnu.");
  return cosmetic;
}

function targetIdOf({ body }: ActionContext): string {
  const id = text(body.playerId).toLowerCase();   // a uuid is accepted in any case, and compared as text with the admin's own
  if (!isUuid(id)) fail("bad_request", "Identifiant de joueur invalide.");
  return id;
}

/** Locks the player an admin acts on together with the admin (in id order, like a trade) and checks they exist. */
async function lockTarget(ctx: ActionContext): Promise<string> {
  const id = targetIdOf(ctx);
  await lockPlayers(ctx.db, [ctx.player.id, id]);
  if (!(await findPlayerForAdmin(ctx.db, id))) fail("not_found", "Joueur introuvable.");
  return id;
}

async function sheetOf(db: Db, id: string) {
  const sheet = await playerSheet(db, id);
  if (!sheet) fail("not_found", "Joueur introuvable.");
  return sheet;
}

// ---- Reads ------------------------------------------------------------------------------------------------------

const listPlayers: ActionHandler = async ({ db, body }) => {
  const query = text(body.query).trim().slice(0, ADMIN_PLAYER_SEARCH_MAX_LENGTH);
  const offset = clampInt(body.offset, 0, 1_000_000);
  const { players, total } = await searchPlayers(db, query, offset, ADMIN_PLAYERS_PAGE_SIZE);
  return { players, total, offset, pageSize: ADMIN_PLAYERS_PAGE_SIZE };
};

const getPlayer: ActionHandler = async (ctx) => sheetOf(ctx.db, targetIdOf(ctx));

// ---- Writes. Each returns the player's sheet as it is afterwards ------------------------------------------------

const editPlayer: ActionHandler = async (ctx) => {
  const patch = playerPatch(ctx.body);
  if (!Object.keys(patch).length) fail("bad_request", "Rien à modifier.");
  const id = await lockTarget(ctx);
  try {
    const updated = await updatePlayer(ctx.db, id, patch);
    // The pipeline answers with the caller's in-memory player and saves its wallet at the end: an admin editing their
    // own account must change that copy too, or the response (and the next save) would bring the old values back
    if (id === ctx.player.id) Object.assign(ctx.player, updated);
  } catch (e) {
    if ((e as { code?: string }).code === "23505") fail("name_taken", "Ce pseudo est déjà pris.");
    throw e;
  }
  return sheetOf(ctx.db, id);
};

const giveCard: ActionHandler = async (ctx) => {
  const card = cardOf(ctx);
  const quantity = quantityOf(ctx.body);
  const id = await lockTarget(ctx);
  await addCards(ctx.db, id, { [card.id]: quantity });
  return sheetOf(ctx.db, id);
};

const removeCard: ActionHandler = async (ctx) => {
  const card = cardOf(ctx);
  const quantity = quantityOf(ctx.body);
  const id = await lockTarget(ctx);
  if (!(await removeCards(ctx.db, id, { [card.id]: quantity }))) fail("missing", "Le joueur n'a pas autant d'exemplaires de cette carte.");
  return sheetOf(ctx.db, id);
};

const giveSlab: ActionHandler = async (ctx) => {
  const card = cardOf(ctx);
  const grade = Number(ctx.body.grade);
  if (!GRADES.includes(grade)) fail("bad_request", "Note invalide.");
  const isBlackLabel = !!ctx.body.isBlackLabel;
  if (isBlackLabel && grade !== GEM_MINT_GRADE) fail("bad_request", "Un Black Label est forcément un 10.");
  const id = await lockTarget(ctx);
  await createSlabs(ctx.db, id, [plainSlab(card.id, grade, isBlackLabel)]);
  return sheetOf(ctx.db, id);
};

/** The slab is kept as recycled (no owner), like when the player recycles it: listings and trade history stay valid. */
const removeSlab: ActionHandler = async (ctx) => {
  const uid = text(ctx.body.uid);
  const id = await lockTarget(ctx);
  const [slab] = await findOwnedByUids(ctx.db, id, [uid]);
  if (!slab) fail("not_found", "Cette carte gradée n'appartient pas à ce joueur.");
  await retire(ctx.db, [slab.id]);
  return sheetOf(ctx.db, id);
};

const giveCosmetic: ActionHandler = async (ctx) => {
  const cosmetic = await cosmeticOf(ctx);
  const id = await lockTarget(ctx);
  if (!(await grantCosmetic(ctx.db, id, cosmetic.id))) fail("already", "Le joueur possède déjà cet objet.");
  return sheetOf(ctx.db, id);
};

const removeCosmetic: ActionHandler = async (ctx) => {
  const cosmetic = await cosmeticOf(ctx);
  const id = await lockTarget(ctx);
  if (!(await revokeCosmetic(ctx.db, id, cosmetic.id))) fail("not_owned", "Le joueur ne possède pas cet objet.");
  return sheetOf(ctx.db, id);
};

// ---- Catalog. Each returns the whole catalog as it is afterwards ---------------------------------------------------

function cardFieldsOf({ body }: ActionContext): CardFields {
  const parsed = parseCard(body);
  if ("error" in parsed) fail("bad_request", parsed.error);
  return parsed.card;
}

const isForeignKeyViolation = (e: unknown) => (e as { code?: string }).code === "23503";

// The admin sees the art of every card (a player only sees what they hold or what a feature shows them)
const catalogList: ActionHandler = async ({ db, reveal }) => {
  const cards = await listCatalog(db);
  reveal(cards.map((c) => c.id));
  return { cards };
};

const catalogCreateCard: ActionHandler = async (ctx) => {
  const card = cardFieldsOf(ctx);
  try {
    await insertCard(ctx.db, card);
  } catch (e) {
    if ((e as { code?: string }).code === "23505") fail("already", "Cet identifiant de carte existe déjà.");
    throw e;
  }
  invalidateCatalog();
  return catalogList(ctx);
};

/** Saves a card whole. With `newId`, the card is renumbered first (everything that refers to it follows). */
const catalogUpdateCard: ActionHandler = async (ctx) => {
  const card = cardFieldsOf(ctx);
  const newId = ctx.body.newId === undefined ? card.id : text(ctx.body.newId).trim();
  if (newId !== card.id) {
    if (!CARD_ID_PATTERN.test(newId)) fail("bad_request", "Nouveau numéro invalide : 3 chiffres (par exemple 106).");
    if ((await cosmeticsNamedAfter(ctx.db, card.id)).length) {
      fail("unavailable", "Une bannière de la boutique montre cette carte par son numéro : elle ne peut pas être renumérotée.");
    }
    try {
      if (!(await renumberCard(ctx.db, card.id, newId))) fail("not_found", "Carte introuvable.");
    } catch (e) {
      if ((e as { code?: string }).code === "23505") fail("already", "Ce numéro est déjà pris par une autre carte.");
      throw e;
    }
    card.id = newId;
  }
  if (!(await updateCard(ctx.db, card))) fail("not_found", "Carte introuvable.");
  invalidateCatalog();
  return catalogList(ctx);
};

const catalogDeleteCard: ActionHandler = async (ctx) => {
  try {
    if (!(await deleteCard(ctx.db, text(ctx.body.id)))) fail("not_found", "Carte introuvable.");
  } catch (e) {
    if (isForeignKeyViolation(e)) fail("unavailable", "Cette carte est possédée, échangée, en vente ou en jeu : elle ne peut pas être supprimée.");
    throw e;
  }
  invalidateCatalog();
  return catalogList(ctx);
};

// ---- Card images ------------------------------------------------------------------------------------------------

async function existingCardId({ db, body }: ActionContext): Promise<string> {
  const id = text(body.cardId);
  if (!(await cardExists(db, id))) fail("not_found", "Carte introuvable.");
  return id;
}

/** Step 1 of an upload: the plan (which files, where, with which token). Nothing is written. */
const imagePrepare: ActionHandler = async (ctx) => ({ cardId: await existingCardId(ctx), ...(await planUpload()) });

/**
 * Step 2, once the browser has uploaded the files: they are checked in Storage, then the card points at them. All or nothing:
 * a failed check leaves the card as it was (the files already uploaded stay in Storage, named by nobody).
 */
const imageCommit: ActionHandler = async (ctx) => {
  const uploaded = parseUploaded(ctx.body);
  const id = text(ctx.body.cardId);
  await checkStored(uploaded);
  try {
    if (!(await replaceImage(ctx.db, id, uploaded.image, uploaded.crops))) fail("not_found", "Carte introuvable.");
  } catch (e) {
    if ((e as { code?: string }).code === "23505") fail("already", "Un de ces fichiers sert déjà à une autre carte.");
    throw e;
  }
  return catalogList(ctx);
};

// ---- Registration -----------------------------------------------------------------------------------------------

/**
 * Wraps every admin action: the role is checked against the database row loaded for this very request (so a demoted
 * admin is refused at once), and each change is logged with who made it.
 */
export function adminOnly(name: string, handler: ActionHandler): ActionHandler {
  const guarded: ActionHandler = async (ctx) => {
    if (ctx.player.role !== "admin") fail("forbidden", "Réservé aux administrateurs.");
    if (!handler.readOnly) console.info(JSON.stringify({ event: "admin_action", admin: ctx.player.id, action: name, body: ctx.body }));
    return handler(ctx);
  };
  return handler.readOnly ? readOnly(guarded) : guarded;
}

const handlers: Record<string, ActionHandler> = {
  admin_players: readOnly(listPlayers),
  admin_player: readOnly(getPlayer),
  admin_player_update: editPlayer,
  admin_card_give: giveCard,
  admin_card_remove: removeCard,
  admin_slab_give: giveSlab,
  admin_slab_remove: removeSlab,
  admin_cosmetic_give: giveCosmetic,
  admin_cosmetic_remove: removeCosmetic,
  admin_catalog: readOnly(catalogList),
  admin_catalog_card_create: catalogCreateCard,
  admin_catalog_card_update: catalogUpdateCard,
  admin_catalog_card_delete: catalogDeleteCard,
  admin_card_image_prepare: readOnly(imagePrepare),
  admin_card_image_commit: imageCommit,
};

/** Only registered through `adminOnly`, so no admin action can exist without the role check. */
export const adminActions: Record<string, ActionHandler> =
  Object.fromEntries(Object.entries(handlers).map(([name, handler]) => [name, adminOnly(name, handler)]));
