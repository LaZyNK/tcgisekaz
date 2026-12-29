/* =====================================================================
   TCG ISEKAZ — écran « Jouer » et terrain de duel (PROTOTYPE EN TEST)
   Affichage de duel-engine.js. Tout se passe dans le navigateur : un duel ne rapporte rien et ne compte dans aucun classement.
   ===================================================================== */
const DUEL_MODES = [
  { id: "training", name: "Entraînement", icon: "swords", text: "Choisis un deck de structure et affronte l'ordinateur. Aucune carte à posséder.", open: true },
  { id: "friend",   name: "Combat ami", icon: "cards", text: "Défie un ami avec ton propre deck." },
  { id: "casual",   name: "Non classé", icon: "swap", text: "Un adversaire au hasard, sans enjeu." },
  { id: "ranked",   name: "Classé", icon: "trophy", text: "Des combats qui comptent pour le classement." },
];
const DUEL_AI_DELAY = 900;

const DUEL_LEVEL_KEY = "tcg_duel_level";
let duelLevelId = "easy";  // niveau choisi pour le prochain entraînement, gardé sur cet appareil
try { const saved = localStorage.getItem(DUEL_LEVEL_KEY); if (Object.hasOwn(DUEL_LEVELS, saved)) duelLevelId = saved; } catch (_) {}

const DUEL_DECK_KEY = "tcg_duel_deck";
let duelDeckId = "E1";     // deck de structure choisi pour l'entraînement, gardé sur cet appareil
try { const saved = localStorage.getItem(DUEL_DECK_KEY); if (Object.hasOwn(DUEL_DECKS, saved)) duelDeckId = saved; } catch (_) {}

let duel = null;           // partie en cours (duel-engine.js)
/* Ce qui est choisi, en attente de la suite :
   { zone: "bench" | "hand" | "field", uid } une carte, { zone: "lane", slot } un attaquant à bloquer ; arm : sacrifice à confirmer */
let duelPick = null;
let duelSwaps = [];        // cartes de la main de départ à échanger
let duelHint = "";
let duelLogOpen = false;
let duelAnim = false;      // une animation joue : les clics attendent
let duelTimer = null;

// Cartes d'un deck de structure, une par carte différente (une carte retirée du catalogue ou devenue secrète est ignorée)
const duelDeckCards = id => Object.keys(DUEL_DECKS[id].cards).map(c => CARD_BY_ID[c]).filter(c => c && !duelStats(c).heroic);
function duelDecksHTML() {
  const count = id => DUEL_DECKS[duelDeckId].cards[id];
  return `<div class="deck-pick" role="group" aria-label="Ton deck">${Object.entries(DUEL_DECKS).map(([id, d]) => `<button class="${id === duelDeckId ? "active" : ""}" aria-pressed="${id === duelDeckId}" data-deck="${id}">
      <img src="${EDITIONS[id].pack}" alt="" width="500" height="744"><span><strong>${EDITIONS[id].name}</strong><em>${d.style}</em></span></button>`).join("")}</div>
    <p class="deck-text">${DUEL_DECKS[duelDeckId].text}</p>
    <ul class="deck-list" aria-label="Cartes du deck ${EDITIONS[duelDeckId].name}">${duelDeckCards(duelDeckId).sort((a, b) => duelStats(a).cost - duelStats(b).cost).map(c => {
      const s = duelStats(c), image = cardImage(c);
      return `<li class="rarity-${c.rarity}" title="${escapeHTML(`${c.name} : coût ${s.cost}, attaque ${s.atk}, défense ${s.def}`)}"><span class="deck-art" style="${image ? `background-image:url('${image}')` : `background:${c.bg}`}">${image ? "" : c.emoji}</span><b>×${count(c.id)}</b><small>${escapeHTML(c.name)}</small></li>`;
    }).join("")}</ul>`;
}

/* Le navigateur ne connaît que les illustrations déjà montrées au joueur : le serveur lui envoie celles des decks de structure,
   une fois par visite. Un visiteur sans compte garde les emojis. */
let duelArtAsked = false;
async function duelArtLoad() {
  if (duelArtAsked || !currentUser) return;
  if (!serverMode()) return void setTimeout(duelArtLoad, 1500);   // synchronisation en cours
  duelArtAsked = true;
  const r = await api("training_decks", {}, { silent: true });
  if (!r.ok) { duelArtAsked = r.error !== "network"; return; }
  if (currentRoute === "play") renderPlay();
  if (currentRoute === "duel" && duel && !duelAnim && !duelPick) drawDuel();
}

const duelLevelName = () => DUEL_LEVELS[duel.levels[1]].name;
function duelTrainingHTML() {
  const going = duel && duel.winner === null;
  return `${duelDecksHTML()}<div class="level-pick" role="group" aria-label="Niveau de l'ordinateur">${Object.entries(DUEL_LEVELS).map(([id, l]) => `<button class="${id === duelLevelId ? "active" : ""}" aria-pressed="${id === duelLevelId}" data-level="${id}">${l.name}</button>`).join("")}</div>
    <button class="btn-primary" data-duel="new">${going ? "Nouveau duel" : "Jouer"}</button>${going ? `<button class="btn-secondary" data-duel="resume">Reprendre (${duelLevelName()})</button>` : ""}`;
}

function renderPlay() {
  document.getElementById("tab-play").innerHTML = `
    <h1 class="section-title">CHOISIS TON DUEL</h1>
    <p class="section-subtitle"><span class="tag-test">En test</span> Le duel est un prototype : ses règles vont changer, il ne rapporte rien et n'est pas enregistré.</p>
    <div class="mode-grid">${DUEL_MODES.map(m => `
      <article class="mode-card ${m.open ? "is-open" : ""}">
        <svg class="ico" aria-hidden="true"><use href="#i-${m.icon}"/></svg>
        <h2>${m.name}</h2><p>${m.text}</p>
        ${m.open
          ? duelTrainingHTML()
          : `<span class="mode-soon">Pas encore disponible</span>`}
      </article>`).join("")}</div>
    <div class="rules">
      <section><h3>Déroulement</h3><ul>
        <li>Le but : faire tomber les ${DUEL.PV} PV adverses à zéro.</li>
        <li>À chaque manche, les deux joueurs piochent 1 carte et gagnent 1 mana de plus (${DUEL.MANA_MAX} max). Jusqu'à ${DUEL.SPELL_MANA} mana non dépensés sont gardés pour les magies.</li>
        <li>Vous jouez une action chacun votre tour : poser une carte, lancer une magie, attaquer ou passer. Quand les deux passent, la manche se termine.</li>
        <li>Le jeton d'attaque change de camp à chaque manche. Seul celui qui l'a peut attaquer, une fois.</li></ul></section>
      <section><h3>Combat</h3><ul>
        <li>L'attaquant envoie jusqu'à ${DUEL.FIELD} cartes de son banc. Le défenseur choisit qui bloque qui : glisse ta carte face à un attaquant, ou touche l'une puis l'autre.</li>
        <li>Les cartes face à face frappent en même temps. Sans bloqueur, l'ATK touche les PV.</li>
        <li>La DEF est la vie de la carte. Les dégâts restent d'une manche à l'autre, et les survivantes retournent sur le banc.</li>
        <li>Sacrifier une carte du banc ajoute son ATK et sa DEF à une carte active, pour la manche.</li></ul></section>
      <section><h3>Cartes héroïques</h3><ul>
        <li>Ce sont les cartes secrètes. Elles s'invoquent avec des Points Héroïques (Ph), de 1 à 3, sans mana.</li>
        <li>Chaque carte ennemie détruite rapporte 1 Ph (${DUEL.PH_MAX} max).</li>
        <li>À l'entraînement, chaque camp reçoit trois « Héros d'essai ».</li></ul></section>
      <section><h3>Encore provisoire</h3><ul>
        <li>L'ordinateur joue au hasard l'un des trois autres decks. Les combats entre joueurs se feront avec ta collection.</li>
        <li>Deck de ${DUEL.DECK} cartes, dont ${DUEL.SPELLS} magies d'exemple. Plus de carte à piocher : duel perdu.</li>
        <li>ATK, DEF et coûts sont calculés d'après la rareté.</li>
        <li>Les magies agissent tout de suite, sans réponse possible.</li></ul></section>
    </div>`;
}

// Entraînement : le deck choisi contre l'un des trois autres
const duelDeckPool = id => duelDeckCards(id).flatMap(c => Array(DUEL_DECKS[id].cards[c.id]).fill(c));

function duelStart() {
  clearTimeout(duelTimer);
  const others = Object.keys(DUEL_DECKS).filter(id => id !== duelDeckId), foeDeck = others[Math.floor(Math.random() * others.length)];
  duelArtLoad();
  duel = duelNew({ pools: [duelDeckPool(duelDeckId), duelDeckPool(foeDeck)], first: Math.random() < 0.5 ? 0 : 1, levels: ["hard", duelLevelId] });
  duelPick = null; duelAnim = false; duelSwaps = []; duelLogOpen = false;
  duelHint = `L'ordinateur joue ${EDITIONS[foeDeck].name}. Ta main de départ : touche les cartes à échanger, puis valide.`;
  goTab("duel");
  duelAiSchedule();
}

function duelTabShown(tab) {
  if (tab === "play") { renderPlay(); duelArtLoad(); }
  if (tab === "duel") { if (duel) drawDuel(); else goTab("play"); }
}

function duelAiSchedule(wait = DUEL_AI_DELAY) {
  clearTimeout(duelTimer);
  if (duel && !duel.mulligan && !duelAnim && duel.active === 1 && duel.winner === null) duelTimer = setTimeout(duelAiPlay, wait);
}
async function duelAiPlay() {
  if (!duel || duelAnim || duel.mulligan || duel.active !== 1 || duel.winner !== null) return;
  if (duel.combat === "ready") return duelFight();
  const g = duel, round = g.round;
  g.lastCast = null;
  const action = duelAiStep(g);
  duelPick = null;
  if (!await duelShowCast(g)) return;
  duelHint = action === "attack" ? "Choisis qui défend : glisse une carte de ton banc face à un attaquant, ou touche l'une puis l'autre."
    : action === "block" ? "L'ordinateur a choisi ses bloqueurs."
    : action === "pass" ? (g.round > round ? duelRoundText() : "L'ordinateur passe. Passe aussi pour finir la manche.")
    : g.log[0].text;
  drawDuel();
  if (action === "attack") duelBanner("L'ordinateur attaque !", "Choisis qui défend", "foe");
  duelAiSchedule(g.round > round ? DUEL_AI_DELAY + 700 : DUEL_AI_DELAY);
}

// Montre la magie qui vient d'être lancée (g.lastCast). Renvoie false si la partie a changé entre-temps
async function duelShowCast(g) {
  if (g.lastCast && duelMotion()) {
    duelAnim = true;
    await duelSpellFx(g.lastCast);
    if (duel !== g) return false;
    duelAnim = false;
  }
  g.lastCast = null;
  return true;
}

// Le combat est joué à l'écran, puis appliqué
async function duelFight() {
  const g = duel;
  duelPick = null;
  if (duelMotion()) {
    duelAnim = true;
    duelHint = "Combat !";
    drawDuel();
    await duelStrikeFx(g);
    if (duel !== g) return;
    duelAnim = false;
  }
  duelDo(duelStrike(g), null, duelStrikeText);
}
const duelRoundText = () => `Manche ${duel.round} : ${duel.token === 0 ? "tu as le jeton d'attaque." : "l'ordinateur a le jeton d'attaque."}`;
const duelStrikeText = r => (r.direct ? `Combat terminé : ${r.direct} dégâts aux PV ${duel.token === 0 ? "adverses" : "de ton côté"}.` : "Combat terminé.");

/* ---------- Dessin ---------- */
function duelCardHTML(c, { zone, slot = null, cls = "", doomed = false }) {
  const card = c.cardId && CARD_BY_ID[c.cardId];
  const image = c.kind === "spell" ? `assets/refonte/magie-${c.key}.jpg` : card && cardImage(card);
  const art = image ? `background-image:url('${image}')` : `background:${card ? card.bg : "linear-gradient(135deg, #3b0a12, #b4161b)"}`;
  const emoji = image ? "" : (card ? card.emoji : c.emoji);
  const unit = c.kind === "unit";
  const boosted = unit && (c.tAtk || c.tDef);
  const label = unit ? `${c.name}, attaque ${duelAtk(c)}, défense ${duelDef(c)}` : `Magie ${c.name}, coût ${c.cost} : ${c.text}`;
  const cost = c.heroic ? `<i class="dc-cost ph">${c.cost}</i>` : unit && (zone === "hand") ? `<i class="dc-cost">${c.cost}</i>` : "";
  return `<button class="dc ${unit ? "" : "spell"} ${c.heroic ? "heroic" : ""} ${boosted ? "boosted" : ""} ${cls}" data-zone="${zone}" data-uid="${c.uid}" ${slot === null ? "" : `data-slot="${slot}"`} title="${escapeHTML(label)}" aria-label="${escapeHTML(label)}">
    <span class="dc-art" style="${art}">${emoji}</span>${cost}
    <span class="dc-name">${escapeHTML(c.name)}</span>${doomed ? `<em class="dc-fate">Sera détruite</em>` : ""}
    ${unit ? `<span class="dc-stats"><b>${duelAtk(c)}</b><b class="${c.dmg ? "hurt" : ""}">${duelDef(c)}</b></span>` : `<span class="dc-mana">${c.cost}</span>`}
  </button>`;
}

/* Mana et Ph dessinés dans les emplacements du décor (ronds et arcs autour de l'orbe) ; repère : 3 unités par pixel de l'image */
const DUEL_DIALS = {
  foe: { big: [372, 118], ph: [[471, 162], [540, 182], [606, 217]], label: [245, 290], phLabel: [675, 222], arc: "342,257 414,258 467,267 519,285 567,309 613,341 652,378 685,424 709,472 727,522 735,550" },
  me: { big: [375, 1087], ph: [[473, 1058], [541, 1031], [609, 994]], label: [245, 1010], phLabel: [678, 1010], arc: "388,951 415,950 470,943 523,926 574,899 615,868 655,828 688,784 715,737 729,687 736,658" },
};
function duelDials(me, foe) {
  const side = (s, d) => `<polyline class="arc-bg" points="${d.arc}"/>
    <polyline class="arc-off" points="${d.arc}" pathLength="${DUEL.MANA_MAX}" stroke-dasharray=".76 .24"/>
    ${s.mana ? `<polyline class="arc-on" points="${d.arc}" pathLength="${DUEL.MANA_MAX}" stroke-dasharray="${".76 .24 ".repeat(s.mana)}0 99"/>` : ""}
    <text class="dial-mana" x="${d.big[0]}" y="${d.big[1]}">${s.mana}</text><text x="${d.label[0]}" y="${d.label[1]}">Mana</text>${s.spellMana ? `<text class="dial-spell" x="${d.label[0]}" y="${d.label[1] - 58}">+${s.spellMana} ✦</text>` : ""}
    ${d.ph.map(([x, y], i) => i < s.ph ? `<circle cx="${x}" cy="${y}" r="29"/>` : "").join("")}<text x="${d.phLabel[0]}" y="${d.phLabel[1]}">Ph</text>`;
  return `<svg class="d-dials" viewBox="0 0 900 1260" role="img" aria-label="Toi : ${me.mana} mana, ${me.ph} Ph. Ordinateur : ${foe.mana} mana, ${foe.ph} Ph.">${side(foe, DUEL_DIALS.foe)}${side(me, DUEL_DIALS.me)}</svg>`;
}

// Ce que le choix en cours peut viser : emplacements libres, attaquants, cartes actives, banc, cartes ennemies
function duelTargets() {
  const none = { slots: [], lanes: [], field: false, bench: false, enemy: false };
  if (!duelPick) return none;
  const [me, foe] = duel.sides, blocking = duel.combat === "block", all = [0, 1, 2];
  if (duelPick.zone === "hand") {
    const c = me.hand.find(x => x.uid === duelPick.uid);
    return c ? { ...none, field: c.target === "ally", bench: c.target === "ally", enemy: c.target === "enemy" } : none;
  }
  if (duelPick.zone === "lane") return { ...none, bench: true };
  const slots = all.filter(i => !me.field[i] && (blocking ? foe.field[i] : duelCanAttack(duel, 0)));
  if (duelPick.zone === "field") return { ...none, slots, lanes: blocking ? slots : [] };
  return { ...none, slots, lanes: blocking ? all.filter(i => foe.field[i]) : [], field: Boolean(duel.combat) };
}

// Dégâts que mes PV vont prendre si je valide maintenant
const duelIncoming = () => duel.sides[1].field.reduce((n, u, i) => n + (u && !duel.sides[0].field[i] ? duelAtk(u) : 0), 0);

// Bouton rouge : l'action attendue maintenant
function duelMainAction() {
  if (duel.winner !== null) return ["Terminé", null];
  if (duelAnim) return ["Combat", null];
  if (duel.mulligan) return [duelSwaps.length ? `Échanger ${duelSwaps.length}` : "Garder", "keep"];
  if (duel.active !== 0) return ["Patiente", null];
  if (duel.combat === "declare") return ["Attaquer", "attack"];
  if (duel.combat === "block") return ["Valider", "block", duelIncoming() ? `−${duelIncoming()} PV` : "0 dégât"];
  return [duel.passes ? "Finir la manche" : "Passer", "pass"];
}

function drawDuel() {
  const root = document.getElementById("tab-duel");
  if (!duel) return;
  const [me, foe] = duel.sides, mine = duel.active === 0 && !duel.mulligan && !duelAnim && duel.winner === null, can = duelTargets();
  const before = duelFxBefore(), blocking = mine && duel.combat === "block";
  const field = (s, side) => s.field.map((u, i) => {
    const mySide = side === "me", open = mySide && can.slots.includes(i), rival = duel.sides[mySide ? 1 : 0].field[i], lane = blocking && mySide && rival;
    if (!u) return `<button class="slot ${open ? "target" : ""} ${lane ? "lane" : ""}" data-zone="slot-${side}" data-slot="${i}" aria-label="${lane ? `Bloquer ${escapeHTML(rival.name)}, sinon ${duelAtk(rival)} dégâts` : `Emplacement ${i + 1} vide`}" ${open || lane ? "" : "disabled"}>${lane ? `<b>−${duelAtk(rival)} PV</b><span>Défendre</span>` : ""}</button>`;
    const cls = mySide ? `${can.field ? "target" : ""} ${duelPick && duelPick.arm === i ? "armed" : ""}`
      : `${can.enemy || can.lanes.includes(i) ? "target" : ""} ${blocking ? (rival ? "held" : "incoming") : ""} ${duelPick && duelPick.zone === "lane" && duelPick.slot === i ? "picked" : ""}`;
    return duelCardHTML(u, { zone: `field-${side}`, slot: i, cls: `ready ${cls}`, doomed: blocking && rival && duelAtk(rival) >= duelDef(u) });
  }).join("");
  const canMove = mine && (duel.combat === "block" || duelCanAttack(duel, 0));
  const bench = (s, side) => s.bench.map(c => duelCardHTML(c, { zone: `bench-${side}`, cls: `${duelPick && duelPick.uid === c.uid ? "picked" : ""} ${(side === "me" ? can.bench : can.enemy) ? "target" : ""} ${side === "me" && canMove ? "ready" : ""}` })).join("") || `<span class="zone-empty">${side === "me" ? "Ton banc est vide" : ""}</span>`;
  const gauge = (s, side, i) => `<div class="d-gauge ${side}">${duel.token === i ? '<svg class="ico" role="img" aria-label="Jeton d\'attaque"><use href="#i-swords"/></svg>' : ""}<span class="d-mana" title="Points de mana">Mana <b>${s.mana}</b>/${s.manaMax}${s.spellMana ? ` +${s.spellMana}` : ""}</span>
    <span class="d-ph" title="Points Héroïques">Ph ${Array.from({ length: DUEL.PH_MAX }, (_, i) => `<i class="${i < s.ph ? "on" : ""}"></i>`).join("")}</span></div>`;
  const [mainLabel, mainAction, mainNote] = duelMainAction();
  const picking = mine && (duelPick || (duel.combat && me.field.some(Boolean)));
  root.innerHTML = `
    <div class="duel-bar"><span class="tag-test">${duelLevelName()}</span><span>${duel.mulligan ? "Main de départ" : `Manche ${duel.round} · ${duel.winner !== null ? "terminé" : duelAnim ? "combat" : mine ? "à toi" : "ordinateur"}`}</span>
      <button class="btn-secondary soc-btn" data-duel="new">Recommencer</button><button class="btn-secondary soc-btn" data-go="play">Quitter</button></div>
    <div class="duel-stage">
      <div class="d-hero foe" aria-hidden="true"></div><div class="d-hero me" aria-hidden="true"></div>
      <div class="d-pv foe" title="PV de l'ordinateur"><small>PV</small>${foe.pv}</div>
      <div class="d-pv me" title="Tes PV"><small>PV</small>${me.pv}</div>
      <div class="d-foehand" title="Main de l'ordinateur">${foe.hand.map(() => "<i></i>").join("")}</div>
      ${me.deck.length ? `<div class="d-deckback" aria-hidden="true"></div>` : ""}
      <div class="d-count foe">Deck ${foe.deck.length}</div><div class="d-count me">Deck ${me.deck.length}</div>
      <div class="d-zone d-bench foe">${bench(foe, "foe")}</div>
      <div class="d-zone d-field foe">${field(foe, "foe")}</div>
      <div class="d-zone d-field me">${field(me, "me")}</div>
      <div class="d-zone d-bench me">${bench(me, "me")}</div>
      <div class="d-heroes"><span>Cartes héroïques</span>${me.heroes.map(h => `<button class="d-heroic ${h.cost <= me.ph && mine && !duel.combat ? "can" : ""}" data-zone="hero" data-uid="${h.uid}"><i>${h.cost}</i><em>${escapeHTML(h.name)}</em><b>${h.atk}/${h.def}</b></button>`).join("") || "<small>Toutes invoquées</small>"}</div>
      ${duelDials(me, foe)}${gauge(foe, "foe", 1)}${gauge(me, "me", 0)}
      ${duel.mulligan ? "" : `<div class="d-token ${duel.token === 0 ? "me" : "foe"}" title="Jeton d'attaque : ${duel.token === 0 ? "toi" : "l'ordinateur"}"><span>${duel.attacked ? "Attaque faite" : "Attaque"}</span></div>`}
      <p class="d-hint" role="status">${escapeHTML(duelHint)}</p>
      <div class="d-actions"><button class="d-attack" ${mainAction ? `data-duel="${mainAction}"` : "disabled"}><span>${mainLabel}</span>${mainNote ? `<small>${mainNote}</small>` : ""}</button>
        ${picking ? `<button class="d-end" data-duel="cancel">Annuler</button>` : ""}</div>
      <button class="d-history" data-duel="log" aria-expanded="${duelLogOpen}" aria-label="Historique"><svg class="ico" aria-hidden="true"><use href="#i-scroll"/></svg></button>
      <div class="d-hand">${me.hand.map(c => duelCardHTML(c, { zone: "hand", cls: `${duel.mulligan || duelCanPlay(duel, 0, c) ? "can" : ""} ${duelSwaps.includes(c.uid) ? "swap" : ""} ${duelPick && duelPick.uid === c.uid ? "picked" : ""}` })).join("")}</div>
      ${duelLogOpen ? `<div class="d-log"><h3>Historique</h3><ol>${duel.log.slice(0, 60).map(l => `<li><small>M${l.turn}</small> ${escapeHTML(l.text)}</li>`).join("")}</ol></div>` : ""}
      ${duel.winner === null ? "" : `<div class="d-over"><h2>${duel.winner === 0 ? "VICTOIRE" : "DÉFAITE"}</h2><p>Entraînement, niveau ${duelLevelName().toLowerCase()} : rien n'est gagné ni perdu.</p>
        <button class="btn-primary" data-duel="new">Rejouer</button><button class="btn-secondary" data-go="play">Changer de niveau</button></div>`}
    </div>`;
  duelFxAfter(before);
}

/* ---------- Actions du joueur ---------- */
// done : texte affiché si l'action réussit ; à défaut fromResult(résultat), ou la dernière ligne de l'historique
function duelDo(result, done, fromResult) {
  const round = duelSeen && duelSeen.g === duel ? duelSeen.round : duel.round;
  if (!result.ok) duelHint = result.error;
  else { duelPick = null; duelHint = done || (fromResult ? fromResult(result) : duel.log[0].text); }
  drawDuel();
  duelAiSchedule(duel.round > round ? DUEL_AI_DELAY + 700 : DUEL_AI_DELAY);
}
const duelSay = text => { duelHint = text; drawDuel(); };

async function duelCastNow(uid, target) {
  const g = duel;
  g.lastCast = null;
  const r = duelCast(g, uid, target), text = g.log[0].text;
  if (r.ok && !await duelShowCast(g)) return;
  duelDo(r, text);
}

// Banc → terrain. Un bloqueur déjà placé là retourne sur le banc
function duelPlace(uid, slot) {
  if (duel.sides[0].field[slot]) duelRecall(duel, slot);
  const r = duelToField(duel, uid, slot);
  duelDo(r, duel.combat === "block" ? "Défenseur placé. Place les autres, ou appuie sur Valider." : "Ajoute d'autres attaquants, ou appuie sur Attaquer.");
}
function duelMove(from, to) {
  const u = duel.sides[0].field[from];
  duelRecall(duel, from);
  duelPlace(u.uid, to);
}

function duelClick(el) {
  const { zone } = el.dataset, uid = Number(el.dataset.uid), slot = Number(el.dataset.slot), me = duel.sides[0];
  if (duel.winner !== null || duelAnim) return;
  if (duel.mulligan) {
    if (zone !== "hand") return;
    duelSwaps = duelSwaps.includes(uid) ? duelSwaps.filter(x => x !== uid) : [...duelSwaps, uid];
    return drawDuel();
  }
  if (duel.active !== 0) return;
  const can = duelTargets(), blocking = duel.combat === "block", pick = duelPick;

  if (pick && pick.uid === uid) { duelPick = null; return duelSay("Choix annulé."); }
  if (pick && pick.zone === "hand" && ((can.enemy && /^(field|bench)-foe$/.test(zone)) || (can.bench && /^(field|bench)-me$/.test(zone)))) return duelCastNow(pick.uid, uid);
  if (zone === "hand") {
    const c = me.hand.find(x => x.uid === uid);
    if (c.kind === "unit") return duelDo(duelPlayUnit(duel, uid));
    if (!c.target) return duelCastNow(uid);
    if (duelBudget(me, c) < c.cost) return duelSay(`Il faut ${c.cost} de mana (tu en as ${duelBudget(me, c)} pour une magie).`);
    if (!duelCanPlay(duel, 0, c)) return duelSay(c.target === "enemy" ? "Aucune carte ennemie à viser." : "Tu n'as aucune carte à viser.");
    duelPick = { zone: "hand", uid };
    return duelSay(`${c.name} : ${c.text}. Choisis la cible.`);
  }
  if (zone === "hero") return duelDo(duelSummon(duel, uid));

  // Un attaquant, ou la place en face de lui
  if (zone === "slot-me" || (zone === "field-foe" && blocking)) {
    if (pick && pick.zone === "bench") return duelPlace(pick.uid, slot);
    if (!blocking) return;
    if (pick && pick.zone === "lane" && pick.slot === slot) { duelPick = null; return duelSay("Choix annulé."); }
    if (!me.bench.length) return duelSay("Ton banc est vide : aucune carte ne peut défendre.");
    duelPick = { zone: "lane", slot };
    return duelSay(`Qui bloque ${duel.sides[1].field[slot].name} ? Choisis une carte de ton banc.`);
  }
  if (zone === "field-me") {
    if (!pick || pick.zone !== "bench") return duelDo(duelRecall(duel, slot), "Carte rappelée sur le banc.");
    const c = me.bench.find(x => x.uid === pick.uid), u = me.field[slot];
    if (pick.arm === slot) { duelFly.set(c.uid, u.uid); return duelDo(duelSacrifice(duel, c.uid, slot)); }
    duelPick = { ...pick, arm: slot };
    return duelSay(`Sacrifier ${c.name} ? Elle sera détruite et ${u.name} gagnera +${duelAtk(c)}/+${duelDef(c)}. Touche encore ${u.name} pour confirmer.`);
  }
  if (zone === "bench-me") {
    if (pick && pick.zone === "lane") return duelPlace(uid, pick.slot);
    if (!blocking && !duelCanAttack(duel, 0)) return duelSay(duel.token !== 0 ? "L'ordinateur a le jeton d'attaque : tu attaqueras à la prochaine manche." : "Tu as déjà attaqué cette manche.");
    duelPick = { zone: "bench", uid };
    const c = me.bench.find(x => x.uid === uid), more = me.field.some(Boolean) ? ", ou une de tes cartes actives à renforcer (sacrifice)" : "";
    return duelSay(`${c.name} : ${blocking ? "choisis l'attaquant à bloquer" : "choisis un emplacement pour attaquer"}${more}.`);
  }
}

// Sans carte choisie, « Annuler » rappelle toutes les cartes placées
function duelCancel() {
  if (!duelPick) [0, 1, 2].forEach(i => duel.sides[0].field[i] && duelRecall(duel, i));
  duelPick = null;
  duelSay("Choix annulé.");
}

/* ---------- Glisser-déposer (souris et doigt) : la carte suit le pointeur, le terrain montre où la lâcher ---------- */
let duelDrag = null;   // { id, uid, zone, slot, x, y, el, rect, ghost }

// Abandonne le glisser en cours : aucune carte ne doit rester collée à l'écran
function duelDragStop(redraw = true) {
  const d = duelDrag;
  duelDrag = null;
  document.querySelectorAll("#duel-fx .fx-drag").forEach(g => g.remove());
  if (d && d.ghost && redraw && duel) { duelPick = null; drawDuel(); }
}

function duelLaneAt(x, y) {
  const mine = duelFind(".d-field.me"), foe = duelFind(".d-field.foe");
  if (y < foe.getBoundingClientRect().top - 10 || y > mine.getBoundingClientRect().bottom + 10) return null;
  const i = [...mine.children].findIndex(el => { const r = el.getBoundingClientRect(); return x >= r.left - 8 && x <= r.right + 8; });
  return i < 0 || (duel.combat === "block" && !duel.sides[1].field[i]) ? null : i;
}

function duelDragStart(d) {
  const c = duel.sides[0].hand.find(x => x.uid === d.uid);
  if (d.zone === "hand" ? !duelCanPlay(duel, 0, c) : d.zone === "bench-me" ? duel.combat !== "block" && !duelCanAttack(duel, 0) : !duel.combat) {
    duelPick = null;
    duelClick(d.el);   // explique pourquoi c'est impossible
    return false;
  }
  d.rect = d.el.getBoundingClientRect();
  d.ghost = duelGhost(d.el, d.rect);
  d.ghost.classList.add("fx-drag");
  duelPick = d.zone === "bench-me" ? { zone: "bench", uid: d.uid } : d.zone === "field-me" ? { zone: "field", uid: d.uid } : c.target ? { zone: "hand", uid: d.uid } : null;
  duelHint = d.zone !== "hand" ? (duel.combat === "block" ? "Lâche ta carte face à l'attaquant à bloquer." : "Lâche ta carte sur un emplacement pour attaquer.")
    : c.target ? `${c.text} : lâche la magie sur sa cible.` : c.kind === "unit" ? "Lâche la carte sur le terrain pour la poser." : `${c.text} : lâche la magie sur le terrain.`;
  drawDuel();
  const source = duelFind(`[data-uid="${d.uid}"]`);
  if (source) source.classList.add("dragged");
  try { document.getElementById("tab-duel").setPointerCapture(d.id); } catch (_) {}
  // La carte touchée vient d'être redessinée : certains téléphones n'envoient plus que la fin du toucher, sur l'ancienne carte
  d.el.addEventListener("touchend", e => { const t = e.changedTouches[0]; if (duelDrag === d) duelDragEnd(d, t.clientX, t.clientY); });
  d.el.addEventListener("touchcancel", () => { if (duelDrag === d) duelDragStop(); });
  return true;
}

function duelDrop(d, x, y) {
  const under = document.elementFromPoint(x, y), over = under && under.closest("#tab-duel [data-zone]"), lane = duelLaneAt(x, y), me = duel.sides[0];
  duelFrom.set(d.uid, d.ghost.getBoundingClientRect());
  if (d.zone === "hand") {
    const c = me.hand.find(u => u.uid === d.uid);
    if (!under || !under.closest(".duel-stage") || under.closest(".d-hand")) { duelPick = null; return duelSay("Carte gardée en main."); }
    if (c.kind === "unit") return duelDo(duelPlayUnit(duel, c.uid));
    if (!c.target) return duelCastNow(c.uid);
    return over && over.classList.contains("target") ? duelClick(over) : duelSay(`${c.name} : choisis la cible.`);
  }
  if (d.zone === "bench-me") {
    if (over && over.dataset.zone === "field-me") return duelClick(over);   // sacrifice, à confirmer
    if (lane !== null) return duelPlace(d.uid, lane);
    duelPick = null;
    return duelSay("Carte gardée sur le banc.");
  }
  duelPick = null;
  if (lane === null) return duelDo(duelRecall(duel, d.slot), "Carte rappelée sur le banc.");
  return lane !== d.slot && !me.field[lane] ? duelMove(d.slot, lane) : drawDuel();
}

document.addEventListener("pointerdown", e => {
  const el = e.isPrimary && !e.button && e.target.closest("#tab-duel .dc[data-zone]");
  if (!el || !/^(hand|bench-me|field-me)$/.test(el.dataset.zone) || !duel || duelAnim || duel.mulligan || duel.active !== 0 || duel.winner !== null) return;
  duelDragStop(false);
  duelDrag = { id: e.pointerId, uid: Number(el.dataset.uid), zone: el.dataset.zone, slot: Number(el.dataset.slot), x: e.clientX, y: e.clientY, el, ghost: null };
});
document.addEventListener("pointermove", e => {
  const d = duelDrag;
  if (!d || e.pointerId !== d.id) return;
  if (!d.ghost && (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 9 || !d.el.isConnected)) return;
  if (!d.ghost && !duelDragStart(d)) { duelDrag = null; return; }
  d.ghost.style.transform = `translate(${e.clientX - d.x}px, ${e.clientY - d.y}px) rotate(-3deg) scale(1.08)`;
  const lane = d.zone === "hand" ? null : duelLaneAt(e.clientX, e.clientY);
  document.querySelectorAll("#tab-duel .d-field [data-slot]").forEach(s => s.classList.toggle("over", Number(s.dataset.slot) === lane));
});
let duelDropped = false;   // le clic qui suit un glisser ne compte pas
function duelDragEnd(d, x, y) {
  duelDrag = null;
  if (!d.ghost) return;
  duelDropped = true;
  setTimeout(() => { duelDropped = false; }, 0);
  try { duelDrop(d, x, y); } finally { duelDragStop(false); }
}
document.addEventListener("pointerup", e => { if (duelDrag && e.pointerId === duelDrag.id) duelDragEnd(duelDrag, e.clientX, e.clientY); });
document.addEventListener("pointercancel", e => { if (duelDrag && e.pointerId === duelDrag.id) duelDragStop(); });
document.getElementById("tab-duel").addEventListener("lostpointercapture", e => {
  if (e.target === e.currentTarget && duelDrag && e.pointerId === duelDrag.id) duelDragStop();
});
document.addEventListener("visibilitychange", () => { if (document.hidden && duelDrag) duelDragStop(); });

document.addEventListener("click", e => {
  if (duelDropped) return;
  const level = e.target.closest("[data-level]");
  if (level) {
    duelLevelId = level.dataset.level;
    try { localStorage.setItem(DUEL_LEVEL_KEY, duelLevelId); } catch (_) {}
    return renderPlay();
  }
  const deck = e.target.closest("[data-deck]");
  if (deck) {
    duelDeckId = deck.dataset.deck;
    try { localStorage.setItem(DUEL_DECK_KEY, duelDeckId); } catch (_) {}
    renderPlay();
    return document.querySelector(`[data-deck="${duelDeckId}"]`).focus({ preventScroll: true });
  }
  const action = e.target.closest("[data-duel]");
  if (action) {
    const kind = action.dataset.duel;
    if (kind === "new") {
      if (duel && duel.winner === null && !confirm("Abandonner ce duel et en commencer un autre ?")) return;
      return duelStart();
    }
    if (kind === "resume") return goTab("duel");
    if (!duel || duelAnim) return;
    if (kind === "log") { duelLogOpen = !duelLogOpen; return drawDuel(); }
    if (kind === "keep") {
      duelMulligan(duel, [duelSwaps, duelAiSwaps(duel, 1)]);
      duelSwaps = [];
      return duelDo({ ok: true }, duelRoundText());
    }
    if (duel.active !== 0 || duel.winner !== null) return;
    if (kind === "cancel") return duelCancel();
    if (kind === "attack") return duelDo(duelAttack(duel), "L'ordinateur choisit ses bloqueurs.");
    if (kind === "block") return duelFight();
    if (kind === "pass") {
      const round = duel.round, r = duelPass(duel);
      return duelDo(r, duel.round > round ? duelRoundText() : "Tu passes. À l'ordinateur.");
    }
    return;
  }
  const card = e.target.closest("#tab-duel [data-zone]");
  if (card && duel) duelClick(card);
});
