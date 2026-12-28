/* =====================================================================
   TCG ISEKAZ — moteur du duel (PROTOTYPE EN TEST)
   Règles seules : aucun affichage, aucun appel au serveur, rien n'est gagné ni enregistré.
   Les règles marquées [image] viennent du terrain annoté ; les autres sont provisoires, en attendant une décision.
   ===================================================================== */
const DUEL = {
  PV: 20,            // [image]
  FIELD: 3,          // [image] cartes actives au maximum
  BENCH: 4,          // provisoire : l'image montre 4 cartes sur le banc, sans dire si c'est un maximum
  HAND: 7,           // provisoire
  START_HAND: 4,     // provisoire
  DECK: 20,          // provisoire
  MANA_MAX: 10,      // provisoire : +1 par tour
  PH_MAX: 3,         // provisoire : une carte héroïque coûte 1 à 3 Ph [image]
  HEROES: 3,         // provisoire : cartes héroïques emportées, à part du deck
};

// Magies de test : le catalogue ne contient aucune carte Magie
const DUEL_SPELLS = [
  { key: "bolt",  name: "Éclair rouge",      emoji: "⚡", cost: 2, target: "enemy", text: "3 dégâts à une carte ennemie" },
  { key: "rage",  name: "Souffle de guerre", emoji: "🔥", cost: 2, target: "ally",  text: "+2/+2 à une carte active pour ce tour" },
  { key: "heal",  name: "Eau du sanctuaire", emoji: "💧", cost: 2, target: null,    text: "Rend 4 PV" },
  { key: "draw",  name: "Parchemin oublié",  emoji: "📜", cost: 3, target: null,    text: "Pioche 2 cartes" },
];

/* Valeurs provisoires d'une carte du catalogue, calculées depuis sa rareté et son numéro (toujours les mêmes).
   Ultra rares et secrètes sont héroïques : elles s'invoquent avec des Ph. */
function duelStats(card) {
  const h = (Number(card.id) * 37 + 11) % 97;
  const heroic = card.rarity === "UR" || card.rarity === "SEC";
  const cost = { C: 1 + h % 2, UC: 2 + h % 2, R: 3 + h % 3, UR: 1 + h % 2, SEC: 3 }[card.rarity];
  const total = heroic ? 6 + cost * 2 : 1 + cost * 2;
  const atk = Math.min(total - 1, Math.max(1, Math.round(total * (0.35 + (h % 4) * 0.1))));
  return { heroic, cost, atk, def: total - atk };
}

let duelUid = 0;
const duelUnit = card => ({ uid: ++duelUid, kind: "unit", cardId: card.id, name: card.name, ...duelStats(card), dmg: 0, tAtk: 0, tDef: 0, ready: false });
const duelSpell = spell => ({ uid: ++duelUid, kind: "spell", ...spell });
const duelAtk = u => u.atk + u.tAtk;
const duelDef = u => u.def + u.tDef - u.dmg;      // ce qu'il reste avant la destruction

function duelShuffle(list, rng) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/* pool : cartes utilisables par ce joueur. 14 unités + 6 magies ; les héroïques sont à part. */
function duelSide(name, pool, rng) {
  const units = duelShuffle(pool.filter(c => !duelStats(c).heroic), rng);
  const heroes = duelShuffle(pool.filter(c => duelStats(c).heroic), rng).slice(0, DUEL.HEROES).map(duelUnit);
  const deck = [];
  for (let i = 0; i < DUEL.DECK - 6; i++) deck.push(duelUnit(units[i % units.length]));
  for (let i = 0; i < 6; i++) deck.push(duelSpell(DUEL_SPELLS[i % DUEL_SPELLS.length]));
  return { name, pv: DUEL.PV, mana: 0, manaMax: 0, ph: 0, deck: duelShuffle(deck, rng), hand: [], bench: [], field: Array(DUEL.FIELD).fill(null), heroes };
}

function duelNew({ pools, names = ["Toi", "Ordinateur"], first = 0, rng = Math.random }) {
  const g = { sides: [0, 1].map(i => duelSide(names[i], pools[i], rng)), turn: first, count: 1, attacked: false, winner: null, log: [] };
  g.sides.forEach(s => { s.hand = s.deck.splice(0, DUEL.START_HAND); });
  g.sides[1 - first].manaMax = 1;   // provisoire : le second joueur a 1 mana d'avance, sinon commencer fait gagner 2 parties sur 3
  duelLog(g, `${g.sides[first].name} commence.`);
  duelBeginTurn(g);
  return g;
}

const duelLog = (g, text) => { g.log.unshift({ turn: g.count, text }); };
const duelFail = error => ({ ok: false, error });
const DUEL_OK = { ok: true };

function duelHurt(g, i, amount) {
  const s = g.sides[i];
  s.pv = Math.max(0, s.pv - amount);
  if (s.pv === 0 && g.winner === null) { g.winner = 1 - i; duelLog(g, `${g.sides[1 - i].name} gagne le duel.`); }
}

function duelDraw(g, i, n = 1) {
  const s = g.sides[i];
  for (let k = 0; k < n && g.winner === null; k++) {
    const c = s.deck.shift();
    if (!c) { duelLog(g, `${s.name} : deck vide, 1 PV perdu.`); duelHurt(g, i, 1); }
    else if (s.hand.length >= DUEL.HAND) duelLog(g, `${s.name} : main pleine, ${c.name} est défaussée.`);
    else s.hand.push(c);
  }
}

function duelBeginTurn(g) {
  const s = g.sides[g.turn];
  s.manaMax = Math.min(DUEL.MANA_MAX, s.manaMax + 1);
  s.mana = s.manaMax;
  s.field.forEach(u => { if (u) u.ready = true; });
  g.attacked = false;
  duelDraw(g, g.turn);
}

function duelEndTurn(g) {
  if (g.winner !== null) return duelFail("Le duel est terminé.");
  // Fin des bonus temporaires [image] ; une carte qui ne tenait que grâce à eux garde 1 DEF
  g.sides.forEach(s => s.field.forEach(u => {
    if (!u) return;
    u.tAtk = 0; u.tDef = 0;
    u.dmg = Math.min(u.dmg, u.def - 1);
  }));
  g.turn = 1 - g.turn;
  g.count++;
  duelBeginTurn(g);
  return DUEL_OK;
}

const duelBusy = g => (g.winner !== null ? "Le duel est terminé." : null);

// Main → banc. Une unité paie son mana ici ; une magie est posée gratuitement et se paie quand on la lance.
function duelToBench(g, uid) {
  const s = g.sides[g.turn], i = s.hand.findIndex(c => c.uid === uid), c = s.hand[i];
  if (duelBusy(g)) return duelFail(duelBusy(g));
  if (!c) return duelFail("Cette carte n'est plus dans la main.");
  if (s.bench.length >= DUEL.BENCH) return duelFail("Ton banc est plein.");
  if (c.kind === "unit" && s.mana < c.cost) return duelFail(`Il faut ${c.cost} de mana (tu en as ${s.mana}).`);
  if (c.kind === "unit") s.mana -= c.cost;
  s.hand.splice(i, 1);
  s.bench.push(c);
  duelLog(g, `${s.name} pose ${c.name} sur le banc.`);
  return DUEL_OK;
}

// Banc → terrain, gratuit ; la carte attaque à partir du tour suivant
function duelToField(g, uid, slot) {
  const s = g.sides[g.turn], i = s.bench.findIndex(c => c.uid === uid), c = s.bench[i];
  if (duelBusy(g)) return duelFail(duelBusy(g));
  if (!c || c.kind !== "unit") return duelFail("Choisis une unité du banc.");
  if (!(slot in s.field) || s.field[slot]) return duelFail("Cet emplacement est pris.");
  s.bench.splice(i, 1);
  c.ready = false;
  s.field[slot] = c;
  duelLog(g, `${s.name} envoie ${c.name} sur le terrain.`);
  return DUEL_OK;
}

// Carte héroïque : payée en Ph [image], elle peut attaquer tout de suite (provisoire)
function duelSummon(g, uid, slot) {
  const s = g.sides[g.turn], i = s.heroes.findIndex(c => c.uid === uid), c = s.heroes[i];
  if (duelBusy(g)) return duelFail(duelBusy(g));
  if (!c) return duelFail("Cette carte héroïque a déjà été invoquée.");
  if (s.ph < c.cost) return duelFail(`Il faut ${c.cost} Ph (tu en as ${s.ph}).`);
  if (!(slot in s.field) || s.field[slot]) return duelFail("Cet emplacement est pris.");
  s.ph -= c.cost;
  s.heroes.splice(i, 1);
  c.ready = true;
  s.field[slot] = c;
  duelLog(g, `${s.name} invoque ${c.name} (${c.cost} Ph).`);
  return DUEL_OK;
}

// Sacrifice [image] : l'ATK et la DEF de la carte du banc s'ajoutent à une carte active pour le tour, puis elle est détruite
function duelSacrifice(g, uid, slot) {
  const s = g.sides[g.turn], i = s.bench.findIndex(c => c.uid === uid), c = s.bench[i], target = s.field[slot];
  if (duelBusy(g)) return duelFail(duelBusy(g));
  if (!c || c.kind !== "unit") return duelFail("Seule une unité du banc peut être sacrifiée.");
  if (!target) return duelFail("Choisis une de tes cartes actives.");
  s.bench.splice(i, 1);
  target.tAtk += c.atk;
  target.tDef += c.def;
  duelLog(g, `${s.name} sacrifie ${c.name} : ${target.name} gagne +${c.atk}/+${c.def} pour ce tour.`);
  return DUEL_OK;
}

// Retire les cartes détruites du terrain ; l'adversaire gagne 1 Ph par carte vaincue [image]
function duelBury(g) {
  g.sides.forEach((s, i) => s.field.forEach((u, slot) => {
    if (!u || duelDef(u) > 0) return;
    s.field[slot] = null;
    const foe = g.sides[1 - i];
    foe.ph = Math.min(DUEL.PH_MAX, foe.ph + 1);
    duelLog(g, `${u.name} est détruite : ${foe.name} gagne 1 Ph.`);
  }));
}

function duelCast(g, uid, slot = null) {
  const s = g.sides[g.turn], foe = g.sides[1 - g.turn], i = s.bench.findIndex(c => c.uid === uid), c = s.bench[i];
  if (duelBusy(g)) return duelFail(duelBusy(g));
  if (!c || c.kind !== "spell") return duelFail("Choisis une magie du banc.");
  if (s.mana < c.cost) return duelFail(`Il faut ${c.cost} de mana (tu en as ${s.mana}).`);
  const target = c.target === "enemy" ? foe.field[slot] : c.target === "ally" ? s.field[slot] : null;
  if (c.target && !target) return duelFail(c.target === "enemy" ? "Choisis une carte ennemie." : "Choisis une de tes cartes actives.");
  s.mana -= c.cost;
  s.bench.splice(i, 1);
  duelLog(g, `${s.name} lance ${c.name}${target ? ` sur ${target.name}` : ""}.`);
  if (c.key === "bolt") target.dmg += 3;
  if (c.key === "rage") { target.tAtk += 2; target.tDef += 2; }
  if (c.key === "heal") s.pv = Math.min(DUEL.PV, s.pv + 4);
  if (c.key === "draw") duelDraw(g, g.turn, 2);
  duelBury(g);
  return DUEL_OK;
}

const duelAttackers = g => (g.attacked ? [] : g.sides[g.turn].field.filter(u => u && u.ready));

/* Attaque : toutes les cartes prêtes frappent en même temps la carte d'en face, qui riposte.
   Sans carte en face, l'ATK touche les PV. Les dégâts en trop ne débordent pas (provisoire). */
function duelAttack(g) {
  if (duelBusy(g)) return duelFail(duelBusy(g));
  if (g.attacked) return duelFail("Tu as déjà attaqué ce tour.");
  if (!duelAttackers(g).length) return duelFail("Aucune carte prête : une carte attaque à partir du tour qui suit son arrivée.");
  const s = g.sides[g.turn], foe = g.sides[1 - g.turn], hits = [];
  g.attacked = true;
  let direct = 0;
  s.field.forEach((u, slot) => {
    if (!u || !u.ready) return;
    const facing = foe.field[slot];
    if (facing) {
      const strike = duelAtk(u), back = duelAtk(facing);
      facing.dmg += strike; u.dmg += back;
      hits.push({ slot, facing: true });
      duelLog(g, `${u.name} (${strike}) combat ${facing.name} (${back}).`);
    } else {
      direct += duelAtk(u);
      hits.push({ slot, facing: false });
      duelLog(g, `${u.name} inflige ${duelAtk(u)} aux PV de ${foe.name}.`);
    }
  });
  duelBury(g);
  if (direct) duelHurt(g, 1 - g.turn, direct);
  return { ok: true, hits, direct };
}

/* --- Ordinateur : joue une action et renvoie son type, ou "end" quand il a fini (l'appelant termine alors le tour) --- */
function duelAiStep(g) {
  const s = g.sides[g.turn], foe = g.sides[1 - g.turn];
  if (g.winner !== null) return "end";
  // Emplacement libre : d'abord devant l'ennemi le plus fort, pour protéger les PV
  const free = s.field.map((u, i) => (u ? -1 : i)).filter(i => i >= 0)
    .sort((a, b) => (foe.field[b] ? duelAtk(foe.field[b]) : 0) - (foe.field[a] ? duelAtk(foe.field[a]) : 0));
  const hero = s.heroes.filter(h => h.cost <= s.ph).sort((a, b) => b.cost - a.cost)[0];
  if (hero && free.length && duelSummon(g, hero.uid, free[0]).ok) return "summon";

  const spells = s.bench.filter(c => c.kind === "spell" && c.cost <= s.mana);
  const bolt = spells.find(c => c.key === "bolt");
  const victim = foe.field.map((u, i) => ({ u, i })).filter(x => x.u && duelDef(x.u) <= 3).sort((a, b) => duelAtk(b.u) - duelAtk(a.u))[0];
  if (bolt && victim && duelCast(g, bolt.uid, victim.i).ok) return "cast";
  const heal = spells.find(c => c.key === "heal");
  if (heal && s.pv <= DUEL.PV - 6 && duelCast(g, heal.uid).ok) return "cast";
  const draw = spells.find(c => c.key === "draw");
  if (draw && s.hand.length <= 3 && s.deck.length > 4 && duelCast(g, draw.uid).ok) return "cast";
  const rage = spells.find(c => c.key === "rage");
  const striker = g.attacked ? -1 : s.field.findIndex((u, i) => u && u.ready && (!foe.field[i] || (duelDef(foe.field[i]) > duelAtk(u) && duelDef(foe.field[i]) <= duelAtk(u) + 2)));
  if (rage && striker >= 0 && duelCast(g, rage.uid, striker).ok) return "cast";

  const reserve = s.bench.filter(c => c.kind === "unit").sort((a, b) => b.atk + b.def - a.atk - a.def);
  if (reserve.length && free.length && duelToField(g, reserve[0].uid, free[0]).ok) return "field";

  // Terrain plein : sacrifier la plus petite réserve si cela permet de détruire la carte d'en face
  const small = reserve[reserve.length - 1];
  if (small && !free.length && !g.attacked) {
    const slot = s.field.findIndex((u, i) => u.ready && foe.field[i] && duelDef(foe.field[i]) > duelAtk(u) && duelDef(foe.field[i]) <= duelAtk(u) + small.atk);
    if (slot >= 0 && duelSacrifice(g, small.uid, slot).ok) return "sacrifice";
  }

  if (s.bench.length < DUEL.BENCH) {
    const unit = s.hand.filter(c => c.kind === "unit" && c.cost <= s.mana).sort((a, b) => b.cost - a.cost)[0];
    if (unit && duelToBench(g, unit.uid).ok) return "bench";
    const spell = s.hand.find(c => c.kind === "spell");
    if (spell && s.bench.filter(c => c.kind === "spell").length < 2 && duelToBench(g, spell.uid).ok) return "bench";
  }
  if (duelAttackers(g).length && duelAttack(g).ok) return "attack";
  return "end";
}
