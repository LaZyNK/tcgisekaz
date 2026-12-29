/* =====================================================================
   TCG ISEKAZ — moteur du duel (PROTOTYPE EN TEST)
   Règles seules : aucun affichage, aucun appel au serveur, rien n'est gagné ni enregistré.
   Base : Legends of Runeterra (manches, jeton d'attaque, actions en alternance, bloqueurs).
   [image] = règle du terrain annoté, propre à TCG Isekaz ; [provisoire] = choix à confirmer.
   ===================================================================== */
const DUEL = {
  PV: 20,
  FIELD: 3,          // [image] cartes actives (attaquantes ou bloqueuses) au maximum par combat
  BENCH: 6,
  HAND: 10,
  START_HAND: 4,
  DECK: 40,
  SPELLS: 10,        // [provisoire] magies dans le deck, le reste en unités
  MANA_MAX: 10,
  SPELL_MANA: 3,     // mana non dépensé, gardé pour les magies
  PH_MAX: 3,         // [image] une carte héroïque coûte 1 à 3 Ph
  HEROES: 3,         // [provisoire] cartes héroïques emportées, à part du deck
};

// Magies de test : le catalogue ne contient aucune carte Magie
const DUEL_SPELLS = [
  { key: "bolt",  name: "Éclair rouge",      emoji: "⚡", cost: 2, target: "enemy", text: "3 dégâts à une carte ennemie" },
  { key: "rage",  name: "Souffle de guerre", emoji: "🔥", cost: 2, target: "ally",  text: "+2/+2 à une de tes cartes pour la manche" },
  { key: "heal",  name: "Eau du sanctuaire", emoji: "💧", cost: 2, target: null,    text: "Rend 4 PV" },
  { key: "draw",  name: "Parchemin oublié",  emoji: "📜", cost: 4, target: null,    text: "Pioche 2 cartes" },
];
// Héroïques de test, pour les joueurs qui n'ont pas encore découvert assez de secrètes
const DUEL_TEST_HEROES = [
  { name: "Héros d'essai I",   emoji: "🗡️", cost: 1, atk: 4, def: 4 },
  { name: "Héros d'essai II",  emoji: "🛡️", cost: 2, atk: 5, def: 5 },
  { name: "Héros d'essai III", emoji: "👑", cost: 3, atk: 6, def: 6 },
];

/* Decks de structure de l'entraînement : { carte: exemplaires }, 30 unités, sans secrète (les héros d'essai les remplacent).
   Même composition partout (12 C, 9 UC, 6 R, 3 UR) et coûts proches : seul le style change.
   Le serveur montre leurs illustrations à tous : garder la même liste dans supabase/functions/game/config/training.ts. */
const DUEL_DECKS = {
  E1: { style: "Équilibre", text: "Autant d'attaque que de défense, pour apprendre.",
    cards: { "001": 3, "004": 3, "013": 3, "015": 3, "023": 3, "022": 3, "026": 3, "008": 2, "027": 2, "009": 2, "030": 2, "010": 1 } },
  E2: { style: "Défense", text: "Des cartes solides qui tiennent la longueur.",
    cards: { "036": 3, "034": 3, "032": 3, "035": 3, "047": 3, "048": 3, "045": 3, "055": 2, "052": 2, "053": 2, "059": 2, "058": 1 } },
  E3: { style: "Attaque", text: "Des cartes qui frappent fort et vite.",
    cards: { "062": 3, "063": 3, "065": 3, "070": 3, "075": 3, "074": 3, "077": 3, "083": 2, "082": 2, "086": 2, "089": 2, "087": 1 } },
  E5: { style: "Surprise", text: "Des cartes mignonnes mais contrastées : tout en attaque ou tout en défense.",
    cards: { "107": 3, "117": 3, "110": 3, "112": 3, "144": 3, "145": 3, "142": 3, "151": 2, "150": 2, "155": 2, "161": 2, "158": 1 } },
};

/* Valeurs [provisoires] d'une carte du catalogue, calculées depuis sa rareté et son numéro (toujours les mêmes).
   Seules les secrètes sont héroïques : elles s'invoquent avec des Ph. */
function duelStats(card) {
  const h = (Number(card.id) * 37 + 11) % 97;
  const heroic = card.rarity === "SEC";
  const cost = { C: 1 + h % 2, UC: 2 + h % 2, R: 3 + h % 3, UR: 6 + h % 3, SEC: 1 + h % 3 }[card.rarity];
  const total = heroic ? 6 + cost * 2 : 1 + cost * 2;
  const atk = Math.min(total - 1, Math.max(1, Math.round(total * (0.35 + (h % 4) * 0.1))));
  return { heroic, cost, atk, def: total - atk };
}

let duelUid = 0;
const duelUnit = card => ({ uid: ++duelUid, kind: "unit", cardId: card.id, name: card.name, ...duelStats(card), dmg: 0, tAtk: 0, tDef: 0 });
const duelTestHero = h => ({ uid: ++duelUid, kind: "unit", heroic: true, ...h, dmg: 0, tAtk: 0, tDef: 0 });
const duelSpell = spell => ({ uid: ++duelUid, kind: "spell", ...spell });
const duelAtk = u => u.atk + u.tAtk;
const duelDef = u => u.def + u.tDef - u.dmg;      // ce qu'il reste avant la destruction

function duelShuffle(list, rng) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/* pool : cartes utilisables par ce joueur. Les héroïques sont à part du deck. */
function duelSide(name, pool, rng) {
  const units = duelShuffle(pool.filter(c => !duelStats(c).heroic), rng);
  const heroes = duelShuffle(pool.filter(c => duelStats(c).heroic), rng).slice(0, DUEL.HEROES).map(duelUnit);
  for (const h of DUEL_TEST_HEROES) if (heroes.length < DUEL.HEROES) heroes.push(duelTestHero(h));
  const deck = [];
  for (let i = 0; i < DUEL.DECK - DUEL.SPELLS; i++) deck.push(duelUnit(units[i % units.length]));
  for (let i = 0; i < DUEL.SPELLS; i++) deck.push(duelSpell(DUEL_SPELLS[i % DUEL_SPELLS.length]));
  return { name, pv: DUEL.PV, mana: 0, manaMax: 0, spellMana: 0, ph: 0, deck: duelShuffle(deck, rng), hand: [], bench: [], field: Array(DUEL.FIELD).fill(null), heroes };
}

/* token : joueur qui peut attaquer pendant la manche ; active : joueur qui doit agir.
   combat : null, "declare" (attaquants en préparation), "block" (le défenseur choisit), "ready" (prêt à frapper). */
function duelNew({ pools, names = ["Toi", "Ordinateur"], first = 0, rng = Math.random, levels = ["hard", "hard"] }) {
  const g = { sides: [0, 1].map(i => duelSide(names[i], pools[i], rng)), rng, levels, round: 0, token: 1 - first, active: first, passes: 0, attacked: false, combat: null, mulligan: true, winner: null, log: [] };
  g.sides.forEach(s => { s.hand = s.deck.splice(0, DUEL.START_HAND); });
  return g;
}

const duelLog = (g, text) => { g.log.unshift({ turn: g.round, text }); };
const duelFail = error => ({ ok: false, error });
const DUEL_OK = { ok: true };
const duelBusy = g => (g.winner !== null ? "Le duel est terminé." : g.mulligan ? "Choisis d'abord ta main de départ." : null);

// Main de départ : chaque joueur échange les cartes voulues (listes d'uid), puis la première manche commence
function duelMulligan(g, swaps) {
  if (!g.mulligan) return duelFail("La main de départ est déjà choisie.");
  g.sides.forEach((s, i) => {
    const out = s.hand.filter(c => swaps[i].includes(c.uid));
    s.hand = s.hand.filter(c => !out.includes(c)).concat(s.deck.splice(0, out.length));
    s.deck = duelShuffle(s.deck.concat(out), g.rng);
  });
  g.mulligan = false;
  duelNextRound(g);
  return DUEL_OK;
}

function duelHurt(g, i, amount) {
  const s = g.sides[i];
  s.pv = Math.max(0, s.pv - amount);
  if (s.pv === 0) duelWin(g, 1 - i);
}
function duelWin(g, i) {
  if (g.winner !== null) return;
  g.winner = i;
  duelLog(g, `${g.sides[i].name} : victoire.`);
}

function duelDraw(g, i, n = 1) {
  const s = g.sides[i];
  for (let k = 0; k < n && g.winner === null; k++) {
    const c = s.deck.shift();
    if (!c) { duelLog(g, `${s.name} : plus aucune carte à piocher.`); duelWin(g, 1 - i); }
    else if (s.hand.length >= DUEL.HAND) duelLog(g, `${s.name} : main pleine, ${c.name} est défaussée.`);
    else s.hand.push(c);
  }
}

function duelNextRound(g) {
  g.sides.forEach(s => {
    // Fin des bonus de la manche ; une carte qui ne tenait que grâce à eux garde 1 DEF
    s.bench.forEach(u => { u.tAtk = 0; u.tDef = 0; u.dmg = Math.min(u.dmg, u.def - 1); });
    s.spellMana = Math.min(DUEL.SPELL_MANA, s.spellMana + s.mana);
    s.manaMax = Math.min(DUEL.MANA_MAX, s.manaMax + 1);
    s.mana = s.manaMax;
  });
  g.round++;
  g.token = 1 - g.token;
  g.active = g.token;
  g.passes = 0;
  g.attacked = false;
  duelLog(g, `Manche ${g.round} : jeton d'attaque pour ${g.sides[g.token].name}.`);
  duelDraw(g, g.token);
  duelDraw(g, 1 - g.token);
}

// Une action jouée hors combat donne la main à l'adversaire
function duelHandOver(g) { g.passes = 0; g.active = 1 - g.active; }

function duelPass(g) {
  if (duelBusy(g)) return duelFail(duelBusy(g));
  if (g.combat) return duelFail("Termine d'abord le combat.");
  duelLog(g, `${g.sides[g.active].name} : passe.`);
  g.passes++;
  g.active = 1 - g.active;
  if (g.passes >= 2) duelNextRound(g);
  return DUEL_OK;
}

const duelBudget = (s, c) => s.mana + (c.kind === "spell" ? s.spellMana : 0);
function duelCanPlay(g, i, c) {
  const s = g.sides[i];
  if (duelBusy(g) || g.active !== i || duelBudget(s, c) < c.cost) return false;
  if (c.kind === "unit") return !g.combat && s.bench.length < DUEL.BENCH;
  if (c.target) return duelUnits(g.sides[c.target === "enemy" ? 1 - i : i]).length > 0;
  return true;
}
const duelUnits = s => [...s.field.filter(Boolean), ...s.bench];

// Unité : main → banc
function duelPlayUnit(g, uid) {
  const s = g.sides[g.active], c = s.hand.find(x => x.uid === uid);
  if (duelBusy(g)) return duelFail(duelBusy(g));
  if (!c || c.kind !== "unit") return duelFail("Cette carte n'est plus dans la main.");
  if (g.combat) return duelFail("Pas d'unité pendant un combat, seulement des magies.");
  if (s.bench.length >= DUEL.BENCH) return duelFail("Ton banc est plein.");
  if (s.mana < c.cost) return duelFail(`Il faut ${c.cost} de mana (tu en as ${s.mana}).`);
  s.mana -= c.cost;
  s.hand.splice(s.hand.indexOf(c), 1);
  s.bench.push(c);
  duelLog(g, `${s.name} : ${c.name} arrive sur le banc.`);
  duelHandOver(g);
  return DUEL_OK;
}

// Carte héroïque : payée en Ph [image], elle arrive sur le banc
function duelSummon(g, uid) {
  const s = g.sides[g.active], c = s.heroes.find(x => x.uid === uid);
  if (duelBusy(g)) return duelFail(duelBusy(g));
  if (!c) return duelFail("Cette carte héroïque a déjà été invoquée.");
  if (g.combat) return duelFail("Pas d'invocation pendant un combat.");
  if (s.ph < c.cost) return duelFail(`Il faut ${c.cost} Ph pour ${c.name}. Bats des cartes ennemies pour en gagner.`);
  if (s.bench.length >= DUEL.BENCH) return duelFail("Ton banc est plein.");
  s.ph -= c.cost;
  s.heroes.splice(s.heroes.indexOf(c), 1);
  s.bench.push(c);
  duelLog(g, `${s.name} : ${c.name} est invoquée (${c.cost} Ph).`);
  duelHandOver(g);
  return DUEL_OK;
}

// Magie : effet immédiat. Pendant un combat, le joueur garde la main pour finir ses choix [provisoire]
function duelCast(g, uid, targetUid = null) {
  const s = g.sides[g.active], foe = g.sides[1 - g.active], c = s.hand.find(x => x.uid === uid);
  if (duelBusy(g)) return duelFail(duelBusy(g));
  if (!c || c.kind !== "spell") return duelFail("Choisis une magie de ta main.");
  if (duelBudget(s, c) < c.cost) return duelFail(`Il faut ${c.cost} de mana (tu en as ${duelBudget(s, c)} pour une magie).`);
  const target = c.target ? duelUnits(c.target === "enemy" ? foe : s).find(u => u.uid === targetUid) : null;
  if (c.target && !target) return duelFail(c.target === "enemy" ? "Choisis une carte ennemie." : "Choisis une de tes cartes.");
  const reserve = Math.min(s.spellMana, c.cost);
  s.spellMana -= reserve;
  s.mana -= c.cost - reserve;
  s.hand.splice(s.hand.indexOf(c), 1);
  duelLog(g, `${s.name} : ${c.name}${target ? ` sur ${target.name}` : ""}.`);
  g.lastCast = { card: c, side: g.active, target: targetUid };   // pour l'animation
  if (c.key === "bolt") target.dmg += 3;
  if (c.key === "rage") { target.tAtk += 2; target.tDef += 2; }
  if (c.key === "heal") s.pv = Math.min(DUEL.PV, s.pv + 4);
  if (c.key === "draw") duelDraw(g, g.active, 2);
  duelBury(g);
  if (g.combat) duelCheckCombat(g); else duelHandOver(g);
  return DUEL_OK;
}

/* ---------- Combat ---------- */
const duelCanAttack = (g, i) => !duelBusy(g) && g.active === i && g.token === i && !g.attacked && (!g.combat || g.combat === "declare");

// Banc → terrain : l'attaquant prépare son attaque, ou le défenseur place un bloqueur face à un attaquant
function duelToField(g, uid, slot) {
  const s = g.sides[g.active], foe = g.sides[1 - g.active], c = s.bench.find(x => x.uid === uid);
  if (duelBusy(g)) return duelFail(duelBusy(g));
  if (!c) return duelFail("Choisis une carte de ton banc.");
  if (!(slot in s.field) || s.field[slot]) return duelFail("Cet emplacement est pris.");
  if (g.combat === "block") {
    if (!foe.field[slot]) return duelFail("Place ton bloqueur face à un attaquant.");
  } else {
    if (g.token !== g.active) return duelFail("Tu n'as pas le jeton d'attaque cette manche.");
    if (g.attacked) return duelFail("Tu as déjà attaqué cette manche.");
    if (g.combat && g.combat !== "declare") return duelFail("Le combat est lancé.");
    g.combat = "declare";
  }
  s.bench.splice(s.bench.indexOf(c), 1);
  s.field[slot] = c;
  return DUEL_OK;
}

// Terrain → banc, tant que le choix n'est pas validé
function duelRecall(g, slot) {
  const s = g.sides[g.active], c = s.field[slot];
  if (duelBusy(g)) return duelFail(duelBusy(g));
  if (!c || (g.combat !== "declare" && g.combat !== "block")) return duelFail("Aucune carte à rappeler.");
  s.field[slot] = null;
  s.bench.push(c);
  duelCheckCombat(g);
  return DUEL_OK;
}

// Une attaque en préparation sans carte est annulée ; une attaque lancée dont toutes les cartes sont détruites s'arrête
function duelCheckCombat(g) {
  if (g.winner !== null || g.sides[g.token].field.some(Boolean)) return;
  if (g.combat === "declare") g.combat = null;
  else if (g.combat) duelEndCombat(g);
}

// Sacrifice [image] : l'ATK et la DEF d'une carte du banc s'ajoutent à une carte active pour la manche, puis elle est détruite
function duelSacrifice(g, uid, slot) {
  const s = g.sides[g.active], c = s.bench.find(x => x.uid === uid), target = s.field[slot];
  if (duelBusy(g)) return duelFail(duelBusy(g));
  if (g.combat !== "declare" && g.combat !== "block") return duelFail("Un sacrifice se fait pendant un combat.");
  if (!c) return duelFail("Choisis une carte de ton banc.");
  if (!target) return duelFail("Choisis une de tes cartes actives.");
  s.bench.splice(s.bench.indexOf(c), 1);
  target.tAtk += duelAtk(c);
  target.tDef += duelDef(c);
  duelLog(g, `${s.name} : ${c.name} est sacrifiée, ${target.name} gagne +${duelAtk(c)}/+${duelDef(c)}.`);
  return DUEL_OK;
}

function duelAttack(g) {
  if (duelBusy(g)) return duelFail(duelBusy(g));
  if (g.combat !== "declare") return duelFail("Place d'abord au moins une carte sur le terrain.");
  g.combat = "block";
  g.attacked = true;
  g.passes = 0;
  duelLog(g, `${g.sides[g.active].name} : attaque avec ${g.sides[g.active].field.filter(Boolean).map(u => u.name).join(", ")}.`);
  g.active = 1 - g.active;
  return DUEL_OK;
}

/* Les cartes face à face frappent en même temps ; sans bloqueur, l'ATK touche les PV.
   Les dégâts en trop ne débordent pas. Les survivantes retournent sur le banc avec leurs dégâts. */
function duelStrike(g) {
  if (duelBusy(g)) return duelFail(duelBusy(g));
  if (g.combat !== "block" && g.combat !== "ready") return duelFail("Aucune attaque en cours.");
  const s = g.sides[g.token], foe = g.sides[1 - g.token], hits = [];
  let direct = 0;
  s.field.forEach((u, slot) => {
    if (!u) return;
    const blocker = foe.field[slot];
    if (blocker) {
      const strike = duelAtk(u), back = duelAtk(blocker);
      blocker.dmg += strike; u.dmg += back;
      hits.push(u.uid, blocker.uid);
      duelLog(g, `${u.name} (${strike}) combat ${blocker.name} (${back}).`);
    } else {
      direct += duelAtk(u);
      duelLog(g, `${u.name} inflige ${duelAtk(u)} aux PV de ${foe.name}.`);
    }
  });
  duelBury(g);
  if (direct) duelHurt(g, 1 - g.token, direct);
  duelEndCombat(g);
  return { ok: true, hits, direct };
}

function duelEndCombat(g) {
  g.sides.forEach(s => { s.bench.push(...s.field.filter(Boolean)); s.field = Array(DUEL.FIELD).fill(null); });
  g.combat = null;
  g.passes = 0;
  g.active = 1 - g.token;   // après un combat, le défenseur agit
}

// Retire les cartes détruites ; l'adversaire gagne 1 Ph par carte vaincue [image]
function duelBury(g) {
  g.sides.forEach((s, i) => duelUnits(s).forEach(u => {
    if (duelDef(u) > 0) return;
    if (s.field.includes(u)) s.field[s.field.indexOf(u)] = null; else s.bench.splice(s.bench.indexOf(u), 1);
    const foe = g.sides[1 - i];
    foe.ph = Math.min(DUEL.PH_MAX, foe.ph + 1);
    duelLog(g, `${u.name} est détruite : 1 Ph pour ${foe.name}.`);
  }));
}

/* ---------- Ordinateur : joue une action du joueur actif et renvoie son type ---------- */
const duelWorth = u => duelAtk(u) + duelDef(u);
const duelAiSwaps = (g, i) => g.sides[i].hand.filter(c => c.cost > 3).map(c => c.uid);

/* Niveaux de l'ordinateur. idle : chance de passer au lieu d'agir ; squad : attaquants au maximum ; block : chance de bloquer chaque attaquant ;
   smart : chance, à chaque choix, de jouer ses meilleures cartes et ses meilleurs échanges plutôt qu'au hasard ; hero : première manche où il invoque une héroïque */
const DUEL_LEVELS = {
  easy:   { name: "Facile",    idle: 0.22, squad: 2, block: 0.45, smart: 0,    hero: 7 },
  medium: { name: "Moyen",     idle: 0.1,  squad: 2, block: 0.65, smart: 0.2,  hero: 5 },
  hard:   { name: "Difficile", idle: 0,    squad: 3, block: 1,    smart: 1,    hero: 1 },
};
const duelLevel = g => DUEL_LEVELS[g.levels[g.active]];
const duelAny = (g, list) => list[Math.floor(g.rng() * list.length)];

function duelAiStep(g) {
  if (g.winner !== null) return "end";
  const i = g.active, s = g.sides[i], foe = g.sides[1 - i];
  if (g.combat === "block") return duelAiBlock(g, s, foe);
  if (g.combat === "ready") { g.lastStrike = duelStrike(g); return "strike"; }

  const level = duelLevel(g);
  if (level.idle && g.rng() < level.idle) { duelPass(g); return "pass"; }
  const hero = g.round >= level.hero && s.heroes.filter(h => h.cost <= s.ph).sort((a, b) => b.cost - a.cost)[0];
  if (hero && duelSummon(g, hero.uid).ok) return "summon";

  const spell = key => s.hand.find(c => c.key === key && duelCanPlay(g, i, c));
  const bolt = spell("bolt"), victim = foe.bench.filter(u => duelDef(u) <= 3 && duelWorth(u) >= 4).sort((a, b) => duelWorth(b) - duelWorth(a))[0];
  if (bolt && victim && duelCast(g, bolt.uid, victim.uid).ok) return "cast";
  const units = s.hand.filter(c => c.kind === "unit" && duelCanPlay(g, i, c)).sort((a, b) => b.cost - a.cost);
  const unit = g.rng() < level.smart ? units[0] : duelAny(g, units);
  if (unit && duelPlayUnit(g, unit.uid).ok) return "play";
  const heal = spell("heal");
  if (heal && s.pv <= DUEL.PV - 6 && duelCast(g, heal.uid).ok) return "cast";
  const draw = spell("draw");
  if (draw && s.hand.length <= 5 && s.deck.length > 6 && duelCast(g, draw.uid).ok) return "cast";

  if (duelCanAttack(g, i) && duelAiAttack(g, i, s, foe)) return "attack";
  duelPass(g);
  return "pass";
}

function duelAiAttack(g, i, s, foe) {
  const level = duelLevel(g);
  if (g.rng() >= level.smart) {
    const team = duelShuffle(s.bench.slice(), g.rng).slice(0, level.squad);
    team.forEach((u, slot) => duelToField(g, u.uid, slot));
    return team.length > 0 && duelAttack(g).ok;
  }
  const sorted = s.bench.slice().sort((a, b) => duelAtk(b) - duelAtk(a));
  // Bloqueurs capables de détruire une carte sans perte : on accepte d'en croiser quelques-uns, de plus en plus au fil des manches
  const danger = u => foe.bench.filter(b => duelAtk(b) >= duelDef(u) && duelDef(b) > duelAtk(u)).length;
  const daring = (g.round >= 6 ? 1 : 0) + (g.round >= 9 ? 2 : 0) + Math.max(0, s.bench.length - foe.bench.length) + (foe.pv <= 8 ? 1 : 0);
  const all = sorted.slice(0, DUEL.FIELD);
  const through = all.slice(Math.min(foe.bench.length, all.length)).reduce((n, u) => n + duelAtk(u), 0);
  const squad = through >= foe.pv ? all : sorted.filter(u => danger(u) <= daring).slice(0, DUEL.FIELD);
  if (!squad.length) return false;
  squad.forEach((u, slot) => duelToField(g, u.uid, slot));
  const rage = s.hand.find(c => c.key === "rage" && duelCanPlay(g, i, c));
  if (rage) duelCast(g, rage.uid, squad[0].uid);
  // Banc plein : la plus petite réserve renforce l'attaque et libère une place
  const small = s.bench.slice().sort((a, b) => duelWorth(a) - duelWorth(b))[0];
  if (small && s.bench.length + squad.length >= DUEL.BENCH && s.hand.some(c => c.kind === "unit" && c.cost > small.cost)) duelSacrifice(g, small.uid, 0);
  return duelAttack(g).ok;
}

function duelAiBlock(g, s, foe) {
  const level = duelLevel(g);
  if (g.rng() >= level.smart) {
    foe.field.forEach((u, slot) => { if (u && s.bench.length && g.rng() < level.block) duelToField(g, duelAny(g, s.bench).uid, slot); });
    g.combat = "ready";
    return "block";
  }
  const attackers = foe.field.map((u, slot) => ({ u, slot })).filter(x => x.u).sort((a, b) => duelAtk(b.u) - duelAtk(a.u));
  const incoming = () => attackers.reduce((n, { u, slot }) => n + (s.field[slot] ? 0 : duelAtk(u)), 0);
  for (const { u, slot } of attackers) {
    const kills = b => duelAtk(b) >= duelDef(u), lives = b => duelDef(b) > duelAtk(u);
    const cheap = list => list.sort((a, b) => duelWorth(a) - duelWorth(b))[0];
    const pick = cheap(s.bench.filter(b => kills(b) && lives(b))) || cheap(s.bench.filter(lives)) || cheap(s.bench.filter(b => kills(b) && duelWorth(b) <= duelWorth(u) + 1));
    if (pick) duelToField(g, pick.uid, slot);
  }
  // Coup fatal : bloquer avec ce qui reste
  for (const { slot } of attackers) {
    if (incoming() < s.pv) break;
    const chump = s.bench.slice().sort((a, b) => duelWorth(a) - duelWorth(b))[0];
    if (!s.field[slot] && chump) duelToField(g, chump.uid, slot);
  }
  const rage = s.hand.find(c => c.key === "rage" && duelCanPlay(g, g.active, c));
  const helped = attackers.find(({ u, slot }) => { const b = s.field[slot]; return b && duelAtk(b) < duelDef(u) && duelAtk(b) + 2 >= duelDef(u); });
  if (rage && helped) duelCast(g, rage.uid, s.field[helped.slot].uid);
  g.combat = "ready";
  return "block";
}
