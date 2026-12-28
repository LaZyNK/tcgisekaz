/* =====================================================================
   TCG ISEKAZ — écran « Jouer » et terrain de duel (PROTOTYPE EN TEST)
   Affichage de duel-engine.js. Tout se passe dans le navigateur : un duel ne rapporte rien et ne compte dans aucun classement.
   ===================================================================== */
const DUEL_MODES = [
  { id: "training", name: "Entraînement", icon: "swords", text: "Un duel contre l'ordinateur pour découvrir le terrain.", open: true },
  { id: "friend",   name: "Combat ami", icon: "cards", text: "Défie un ami avec ton propre deck." },
  { id: "casual",   name: "Non classé", icon: "swap", text: "Un adversaire au hasard, sans enjeu." },
  { id: "ranked",   name: "Classé", icon: "trophy", text: "Des combats qui comptent pour le classement." },
];
const DUEL_AI_DELAY = 900;

let duel = null;           // partie en cours (duel-engine.js)
let duelPick = null;       // { zone: "bench" | "hand", uid } : carte choisie, en attente d'une cible
let duelSwaps = [];        // cartes de la main de départ à échanger
let duelHint = "";
let duelLogOpen = false;
let duelHits = [];         // cartes (uid) à faire trembler au prochain dessin
let duelTimer = null;

function renderPlay() {
  document.getElementById("tab-play").innerHTML = `
    <h1 class="section-title">CHOISIS TON DUEL</h1>
    <p class="section-subtitle"><span class="tag-test">En test</span> Le duel est un prototype : ses règles vont changer, il ne rapporte rien et n'est pas enregistré.</p>
    <div class="mode-grid">${DUEL_MODES.map(m => `
      <article class="mode-card ${m.open ? "is-open" : ""}">
        <svg class="ico" aria-hidden="true"><use href="#i-${m.icon}"/></svg>
        <h2>${m.name}</h2><p>${m.text}</p>
        ${m.open
          ? `<button class="btn-primary" data-duel="${duel && duel.winner === null ? "resume" : "new"}">${duel && duel.winner === null ? "Reprendre" : "Jouer"}</button>`
          : `<span class="mode-soon">Pas encore disponible</span>`}
      </article>`).join("")}</div>
    <div class="rules">
      <section><h3>Déroulement</h3><ul>
        <li>Le but : faire tomber les ${DUEL.PV} PV adverses à zéro.</li>
        <li>À chaque manche, les deux joueurs piochent 1 carte et gagnent 1 mana de plus (${DUEL.MANA_MAX} max). Jusqu'à ${DUEL.SPELL_MANA} mana non dépensés sont gardés pour les magies.</li>
        <li>Vous jouez une action chacun votre tour : poser une carte, lancer une magie, attaquer ou passer. Quand les deux passent, la manche se termine.</li>
        <li>Le jeton d'attaque change de camp à chaque manche. Seul celui qui l'a peut attaquer, une fois.</li></ul></section>
      <section><h3>Combat</h3><ul>
        <li>L'attaquant envoie jusqu'à ${DUEL.FIELD} cartes de son banc. Le défenseur choisit qui bloque qui.</li>
        <li>Les cartes face à face frappent en même temps. Sans bloqueur, l'ATK touche les PV.</li>
        <li>La DEF est la vie de la carte. Les dégâts restent d'une manche à l'autre, et les survivantes retournent sur le banc.</li>
        <li>Sacrifier une carte du banc ajoute son ATK et sa DEF à une carte active, pour la manche.</li></ul></section>
      <section><h3>Cartes héroïques</h3><ul>
        <li>Ce sont les cartes secrètes. Elles s'invoquent avec des Points Héroïques (Ph), de 1 à 3, sans mana.</li>
        <li>Chaque carte ennemie détruite rapporte 1 Ph (${DUEL.PH_MAX} max).</li>
        <li>S'il te manque des secrètes, des « Héros d'essai » les remplacent.</li></ul></section>
      <section><h3>Encore provisoire</h3><ul>
        <li>Deck de ${DUEL.DECK} cartes, dont ${DUEL.SPELLS} magies d'exemple. Plus de carte à piocher : duel perdu.</li>
        <li>ATK, DEF et coûts sont calculés d'après la rareté.</li>
        <li>Les magies agissent tout de suite, sans réponse possible.</li></ul></section>
    </div>`;
}

// Tes cartes d'abord ; il en faut assez pour un deck, le reste est prêté (jamais une secrète que tu n'as pas découverte)
function duelPools() {
  const units = DUEL.DECK - DUEL.SPELLS;
  const owned = CARD_DATABASE.filter(c => state.collection[c.id] || state.gradedCards.some(g => g.cardId === c.id));
  const lent = duelShuffle(CARD_DATABASE.filter(c => c.rarity !== "SEC" && !EDITIONS[c.edition].special), Math.random);
  const mine = duelShuffle(owned.filter(c => !duelStats(c).heroic), Math.random).slice(0, units);
  const more = lent.filter(c => !mine.includes(c)).slice(0, units - mine.length);
  return [[...mine, ...more, ...owned.filter(c => duelStats(c).heroic)], lent];
}

function duelStart() {
  clearTimeout(duelTimer);
  duel = duelNew({ pools: duelPools(), first: Math.random() < 0.5 ? 0 : 1 });
  duelPick = null; duelHits = []; duelSwaps = []; duelLogOpen = false;
  duelHint = "Ta main de départ : touche les cartes à échanger, puis valide.";
  goTab("duel");
  duelAiSchedule();
}

function duelTabShown(tab) {
  if (tab === "play") renderPlay();
  if (tab === "duel") { if (duel) drawDuel(); else goTab("play"); }
}

function duelAiSchedule() {
  clearTimeout(duelTimer);
  if (duel && !duel.mulligan && duel.active === 1 && duel.winner === null) duelTimer = setTimeout(duelAiPlay, DUEL_AI_DELAY);
}
function duelAiPlay() {
  if (!duel || duel.mulligan || duel.active !== 1 || duel.winner !== null) return;
  const round = duel.round, action = duelAiStep(duel);
  duelPick = null;
  duelHits = action === "strike" ? duel.lastStrike.hits : [];
  duelHint = action === "attack" ? "L'ordinateur attaque : place tes bloqueurs, puis valide."
    : action === "block" ? "L'ordinateur a choisi ses bloqueurs."
    : action === "strike" ? duelStrikeText(duel.lastStrike)
    : action === "pass" ? (duel.round > round ? duelRoundText() : "L'ordinateur passe. Passe aussi pour finir la manche.")
    : duel.log[0].text;
  drawDuel();
  duelAiSchedule();
}
const duelRoundText = () => `Manche ${duel.round} : ${duel.token === 0 ? "tu as le jeton d'attaque." : "l'ordinateur a le jeton d'attaque."}`;
const duelStrikeText = r => (r.direct ? `Combat terminé : ${r.direct} dégâts aux PV ${duel.token === 0 ? "adverses" : "de ton côté"}.` : "Combat terminé.");

/* ---------- Dessin ---------- */
function duelCardHTML(c, { zone, slot = null, cls = "" }) {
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
    <span class="dc-name">${escapeHTML(c.name)}</span>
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

// Ce que la carte choisie peut viser : emplacements libres, cartes actives, banc, cartes ennemies
function duelTargets() {
  const none = { slots: [], field: false, bench: false, enemy: false };
  if (!duelPick) return none;
  const [me, foe] = duel.sides;
  if (duelPick.zone === "hand") {
    const c = me.hand.find(x => x.uid === duelPick.uid);
    return c ? { ...none, field: c.target === "ally", bench: c.target === "ally", enemy: c.target === "enemy" } : none;
  }
  const slots = me.field.map((u, i) => i).filter(i => !me.field[i] && (duel.combat === "block" ? foe.field[i] : duelCanAttack(duel, 0)));
  return { ...none, slots, field: duel.combat === "declare" || duel.combat === "block" };
}

// Bouton rouge : l'action attendue maintenant
function duelMainAction() {
  if (duel.winner !== null) return ["Terminé", null];
  if (duel.mulligan) return [duelSwaps.length ? `Échanger ${duelSwaps.length}` : "Garder", "keep"];
  if (duel.active !== 0) return ["Patiente", null];
  if (duel.combat === "declare") return ["Attaquer", "attack"];
  if (duel.combat === "block") return [duel.sides[0].field.some(Boolean) ? "Bloquer" : "Subir", "block"];
  return [duel.passes ? "Finir la manche" : "Passer", "pass"];
}

function drawDuel() {
  const root = document.getElementById("tab-duel");
  if (!duel) return;
  const [me, foe] = duel.sides, mine = duel.active === 0 && !duel.mulligan && duel.winner === null, can = duelTargets();
  const hit = u => (duelHits.includes(u.uid) ? "hit" : "");
  const field = (s, side) => s.field.map((u, i) => {
    const open = side === "me" && can.slots.includes(i);
    if (!u) return `<button class="slot ${open ? "target" : ""}" data-zone="slot-${side}" data-slot="${i}" aria-label="Emplacement ${i + 1} vide" ${open ? "" : "disabled"}></button>`;
    return duelCardHTML(u, { zone: `field-${side}`, slot: i, cls: `${hit(u)} ready ${(side === "me" ? can.field : can.enemy) ? "target" : ""}` });
  }).join("");
  const canMove = mine && (duel.combat === "block" || duelCanAttack(duel, 0));
  const bench = (s, side) => s.bench.map(c => duelCardHTML(c, { zone: `bench-${side}`, cls: `${hit(c)} ${duelPick && duelPick.uid === c.uid ? "picked" : ""} ${(side === "me" ? can.bench : can.enemy) ? "target" : ""} ${side === "me" && canMove ? "ready" : ""}` })).join("") || `<span class="zone-empty">${side === "me" ? "Ton banc est vide" : ""}</span>`;
  const gauge = (s, side, i) => `<div class="d-gauge ${side}">${duel.token === i ? '<svg class="ico" role="img" aria-label="Jeton d\'attaque"><use href="#i-swords"/></svg>' : ""}<span class="d-mana" title="Points de mana">Mana <b>${s.mana}</b>/${s.manaMax}${s.spellMana ? ` +${s.spellMana}` : ""}</span>
    <span class="d-ph" title="Points Héroïques">Ph ${Array.from({ length: DUEL.PH_MAX }, (_, i) => `<i class="${i < s.ph ? "on" : ""}"></i>`).join("")}</span></div>`;
  const [mainLabel, mainAction] = duelMainAction();
  const picking = mine && (duelPick || duel.combat === "declare");
  root.innerHTML = `
    <div class="duel-bar"><span class="tag-test">En test</span><span>${duel.mulligan ? "Main de départ" : `Manche ${duel.round} · ${duel.winner !== null ? "terminé" : mine ? "à toi" : "ordinateur"}`}</span>
      <button class="btn-secondary soc-btn" data-duel="new">Recommencer</button><button class="btn-secondary soc-btn" data-go="play">Quitter</button></div>
    <div class="duel-stage">
      <div class="d-hero foe" aria-hidden="true"></div><div class="d-hero me" aria-hidden="true"></div>
      <div class="d-pv foe" title="PV de l'ordinateur"><small>PV</small>${foe.pv}</div>
      <div class="d-pv me" title="Tes PV"><small>PV</small>${me.pv}</div>
      <div class="d-foehand" title="Main de l'ordinateur">${foe.hand.map(() => "<i></i>").join("")}</div>
      <div class="d-count foe">Deck ${foe.deck.length}</div><div class="d-count me">Deck ${me.deck.length}</div>
      <div class="d-zone d-bench foe">${bench(foe, "foe")}</div>
      <div class="d-zone d-field foe">${field(foe, "foe")}</div>
      <div class="d-zone d-field me">${field(me, "me")}</div>
      <div class="d-zone d-bench me">${bench(me, "me")}</div>
      <div class="d-heroes"><span>Cartes héroïques</span>${me.heroes.map(h => `<button class="d-heroic ${h.cost <= me.ph && mine && !duel.combat ? "can" : ""}" data-zone="hero" data-uid="${h.uid}"><i>${h.cost}</i><em>${escapeHTML(h.name)}</em><b>${h.atk}/${h.def}</b></button>`).join("") || "<small>Toutes invoquées</small>"}</div>
      ${duelDials(me, foe)}${gauge(foe, "foe", 1)}${gauge(me, "me", 0)}
      ${duel.mulligan ? "" : `<div class="d-token ${duel.token === 0 ? "me" : "foe"}" title="Jeton d'attaque : ${duel.token === 0 ? "toi" : "l'ordinateur"}"><span>${duel.attacked ? "Attaque faite" : "Attaque"}</span></div>`}
      <p class="d-hint" role="status">${escapeHTML(duelHint)}</p>
      <div class="d-actions"><button class="d-attack" ${mainAction ? `data-duel="${mainAction}"` : "disabled"}>${mainLabel}</button>
        ${picking ? `<button class="d-end" data-duel="cancel">Annuler</button>` : ""}</div>
      <button class="d-history" data-duel="log" aria-expanded="${duelLogOpen}" aria-label="Historique"><svg class="ico" aria-hidden="true"><use href="#i-scroll"/></svg></button>
      <div class="d-hand">${me.hand.map(c => duelCardHTML(c, { zone: "hand", cls: `${duel.mulligan || duelCanPlay(duel, 0, c) ? "can" : ""} ${duelSwaps.includes(c.uid) ? "swap" : ""} ${duelPick && duelPick.uid === c.uid ? "picked" : ""}` })).join("")}</div>
      ${duelLogOpen ? `<div class="d-log"><h3>Historique</h3><ol>${duel.log.slice(0, 60).map(l => `<li><small>M${l.turn}</small> ${escapeHTML(l.text)}</li>`).join("")}</ol></div>` : ""}
      ${duel.winner === null ? "" : `<div class="d-over"><h2>${duel.winner === 0 ? "VICTOIRE" : "DÉFAITE"}</h2><p>Duel d'entraînement : rien n'est gagné ni perdu.</p>
        <button class="btn-primary" data-duel="new">Rejouer</button><button class="btn-secondary" data-go="play">Quitter</button></div>`}
    </div>`;
  duelHits = [];
}

/* ---------- Actions du joueur ---------- */
function duelDo(result, done) {
  if (!result.ok) duelHint = result.error;
  else { duelPick = null; duelHint = done || duel.log[0].text; }
  drawDuel();
  duelAiSchedule();
}
const duelSay = text => { duelHint = text; drawDuel(); };

function duelClick(el) {
  const { zone } = el.dataset, uid = Number(el.dataset.uid), slot = Number(el.dataset.slot), me = duel.sides[0];
  if (duel.winner !== null) return;
  if (duel.mulligan) {
    if (zone !== "hand") return;
    duelSwaps = duelSwaps.includes(uid) ? duelSwaps.filter(x => x !== uid) : [...duelSwaps, uid];
    return drawDuel();
  }
  if (duel.active !== 0) return;
  const can = duelTargets();

  if (duelPick && duelPick.uid === uid) { duelPick = null; return duelSay("Choix annulé."); }
  if (duelPick && duelPick.zone === "hand" && ((can.enemy && /-foe$/.test(zone)) || (can.bench && /^(field|bench)-me$/.test(zone)))) return duelDo(duelCast(duel, duelPick.uid, uid));
  if (zone === "hand") {
    const c = me.hand.find(x => x.uid === uid);
    if (c.kind === "unit") return duelDo(duelPlayUnit(duel, uid));
    if (!c.target) return duelDo(duelCast(duel, uid));
    if (duelBudget(me, c) < c.cost) return duelSay(`Il faut ${c.cost} de mana (tu en as ${duelBudget(me, c)} pour une magie).`);
    if (!duelCanPlay(duel, 0, c)) return duelSay(c.target === "enemy" ? "Aucune carte ennemie à viser." : "Tu n'as aucune carte à viser.");
    duelPick = { zone: "hand", uid };
    return duelSay(`${c.name} : ${c.text}. Choisis la cible.`);
  }
  if (zone === "hero") return duelDo(duelSummon(duel, uid));
  if (zone === "slot-me" && duelPick) {
    const attacking = duel.combat !== "block";
    return duelDo(duelToField(duel, duelPick.uid, slot), attacking ? "Ajoute d'autres attaquants, ou appuie sur Attaquer." : "Bloqueur placé. Appuie sur Bloquer quand tu as fini.");
  }
  if (zone === "field-me") {
    if (duelPick && duelPick.zone === "bench") return duelDo(duelSacrifice(duel, duelPick.uid, slot));
    return duelDo(duelRecall(duel, slot), "Carte rappelée sur le banc.");
  }
  if (zone === "bench-me") {
    if (duel.combat !== "block" && !duelCanAttack(duel, 0)) return duelSay(duel.token !== 0 ? "L'ordinateur a le jeton d'attaque : tu attaqueras à la prochaine manche." : "Tu as déjà attaqué cette manche.");
    duelPick = { zone: "bench", uid };
    const c = me.bench.find(x => x.uid === uid), active = me.field.some(Boolean);
    return duelSay(duel.combat === "block" ? `${c.name} : choisis l'attaquant à bloquer${active ? ", ou une carte active à renforcer (sacrifice)" : ""}.`
      : `${c.name} : choisis un emplacement pour attaquer${active ? `, ou une carte active à renforcer (sacrifice, +${duelAtk(c)}/+${duelDef(c)})` : ""}.`);
  }
}

function duelCancel() {
  if (!duelPick && duel.combat === "declare") [0, 1, 2].forEach(i => duel.sides[0].field[i] && duelRecall(duel, i));
  duelPick = null;
  duelSay("Choix annulé.");
}

document.addEventListener("click", e => {
  const action = e.target.closest("[data-duel]");
  if (action) {
    const kind = action.dataset.duel;
    if (kind === "new") {
      if (duel && duel.winner === null && currentRoute === "duel" && !confirm("Abandonner ce duel et en commencer un autre ?")) return;
      return duelStart();
    }
    if (kind === "resume") return goTab("duel");
    if (!duel) return;
    if (kind === "log") { duelLogOpen = !duelLogOpen; return drawDuel(); }
    if (kind === "keep") {
      duelMulligan(duel, [duelSwaps, duelAiSwaps(duel, 1)]);
      duelSwaps = [];
      return duelDo({ ok: true }, duelRoundText());
    }
    if (duel.active !== 0 || duel.winner !== null) return;
    if (kind === "cancel") return duelCancel();
    if (kind === "attack") return duelDo(duelAttack(duel), "L'ordinateur choisit ses bloqueurs.");
    if (kind === "block") {
      const r = duelStrike(duel);
      if (r.ok) duelHits = r.hits;
      return duelDo(r, r.ok ? duelStrikeText(r) : "");
    }
    if (kind === "pass") {
      const round = duel.round, r = duelPass(duel);
      return duelDo(r, duel.round > round ? duelRoundText() : "Tu passes. À l'ordinateur.");
    }
    return;
  }
  const card = e.target.closest("#tab-duel [data-zone]");
  if (card && duel) duelClick(card);
});
