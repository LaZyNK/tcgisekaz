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
const DUEL_AI_DELAY = 750;

let duel = null;           // partie en cours (duel-engine.js)
let duelPick = null;       // { zone: "bench" | "hero", uid } : carte choisie, en attente d'une cible
let duelHint = "";
let duelLogOpen = false;
let duelHits = [];         // emplacements à faire trembler au prochain dessin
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
      <section><h3>Règles de base</h3><ul>
        <li>Chaque joueur a ${DUEL.PV} PV et ${DUEL.FIELD} cartes actives au maximum.</li>
        <li>Vaincre une carte ennemie donne 1 Point Héroïque (Ph). Une carte héroïque coûte 1 à 3 Ph.</li>
        <li>Sacrifier une carte du banc ajoute son ATK et sa DEF à une carte active pour le tour, puis elle est détruite.</li>
        <li>Une magie a un seul coût en mana, affiché en bas de la carte.</li></ul></section>
      <section><h3>Provisoire, pour pouvoir tester</h3><ul>
        <li>Deck de ${DUEL.DECK} cartes, ${DUEL.START_HAND} en main au départ, 1 pioche et 1 mana de plus par tour (${DUEL.MANA_MAX} max).</li>
        <li>Une unité passe de la main au banc, puis au terrain. Elle attaque dès le tour suivant.</li>
        <li>Une carte frappe celle d'en face, qui riposte. Sans carte en face, l'ATK touche les PV.</li>
        <li>La DEF est la résistance de la carte : à zéro, elle est détruite. Les PV ne sont pas protégés par la DEF.</li>
        <li>ATK, DEF et coûts sont calculés d'après la rareté. Les 4 magies sont des exemples.</li></ul></section>
    </div>`;
}

// Tes cartes d'abord ; il en faut assez pour un deck, le reste est prêté (jamais une secrète que tu n'as pas découverte)
function duelPools() {
  const owned = CARD_DATABASE.filter(c => state.collection[c.id] || state.gradedCards.some(g => g.cardId === c.id));
  const lent = duelShuffle(CARD_DATABASE.filter(c => c.rarity !== "SEC" && !EDITIONS[c.edition].special), Math.random);
  const fill = (heroic, n) => {
    const mine = duelShuffle(owned.filter(c => duelStats(c).heroic === heroic), Math.random).slice(0, n);
    const more = lent.filter(c => duelStats(c).heroic === heroic && !mine.includes(c)).slice(0, n - mine.length);
    return [...mine, ...more];
  };
  return [[...fill(false, DUEL.DECK - 6), ...fill(true, DUEL.HEROES)], lent];
}

function duelStart() {
  clearTimeout(duelTimer);
  duel = duelNew({ pools: duelPools(), first: Math.random() < 0.5 ? 0 : 1 });
  duelPick = null; duelHits = []; duelLogOpen = false;
  duelHint = duel.turn === 0 ? "À toi de jouer : pose une carte de ta main sur le banc." : "L'ordinateur commence.";
  goTab("duel");
  duelAiSchedule();
}

function duelTabShown(tab) {
  if (tab === "play") renderPlay();
  if (tab === "duel") { if (duel) drawDuel(); else goTab("play"); }
}

function duelAiSchedule() {
  clearTimeout(duelTimer);
  if (duel && duel.turn === 1 && duel.winner === null) duelTimer = setTimeout(duelAiPlay, DUEL_AI_DELAY);
}
function duelAiPlay() {
  if (!duel || duel.turn !== 1 || duel.winner !== null) return;
  const action = duelAiStep(duel);
  duelHits = action === "attack" ? [0, 1, 2] : [];
  if (action === "end") {
    duelEndTurn(duel);
    duelHint = "À toi de jouer.";
  } else duelHint = duel.log[0].text;
  drawDuel();
  duelAiSchedule();
}

/* ---------- Dessin ---------- */
function duelCardHTML(c, { zone, slot = null, cls = "" }) {
  const card = c.cardId && CARD_BY_ID[c.cardId];
  const image = card && cardImage(card);
  const art = image ? `background-image:url('${image}')` : `background:${card ? card.bg : "linear-gradient(135deg, #3b0a12, #b4161b)"}`;
  const emoji = image ? "" : (card ? card.emoji : c.emoji);
  const unit = c.kind === "unit";
  const boosted = unit && (c.tAtk || c.tDef);
  const label = unit ? `${c.name}, attaque ${duelAtk(c)}, défense ${duelDef(c)}` : `Magie ${c.name}, coût ${c.cost} : ${c.text}`;
  const cost = c.heroic ? `<i class="dc-cost ph">${c.cost}</i>` : unit && zone === "hand" ? `<i class="dc-cost">${c.cost}</i>` : "";
  return `<button class="dc ${unit ? "" : "spell"} ${c.heroic ? "heroic" : ""} ${boosted ? "boosted" : ""} ${cls}" data-zone="${zone}" data-uid="${c.uid}" ${slot === null ? "" : `data-slot="${slot}"`} title="${escapeHTML(label)}" aria-label="${escapeHTML(label)}">
    <span class="dc-art" style="${art}">${emoji}</span>${cost}
    <span class="dc-name">${escapeHTML(c.name)}</span>
    ${unit ? `<span class="dc-stats"><b>${duelAtk(c)}</b><b class="${c.dmg ? "hurt" : ""}">${duelDef(c)}</b></span>` : `<span class="dc-mana">${c.cost}</span>`}
  </button>`;
}

/* Mana et Ph dessinés dans les emplacements du décor (ronds et arcs autour de l'orbe) ; repère : 3 unités par pixel de l'image */
const DUEL_DIALS = {
  foe: { big: [372, 118], ph: [[471, 162], [540, 182], [606, 217]], label: [245, 262], phLabel: [675, 222], arc: "342,257 414,258 467,267 519,285 567,309 613,341 652,378 685,424 709,472 727,522 735,550" },
  me: { big: [375, 1087], ph: [[473, 1058], [541, 1031], [609, 994]], label: [245, 1000], phLabel: [678, 1010], arc: "388,951 415,950 470,943 523,926 574,899 615,868 655,828 688,784 715,737 729,687 736,658" },
};
function duelDials(me, foe) {
  const side = (s, d) => `<polyline class="arc-bg" points="${d.arc}"/>
    <polyline class="arc-off" points="${d.arc}" pathLength="${DUEL.MANA_MAX}" stroke-dasharray=".76 .24"/>
    ${s.mana ? `<polyline class="arc-on" points="${d.arc}" pathLength="${DUEL.MANA_MAX}" stroke-dasharray="${".76 .24 ".repeat(s.mana)}0 99"/>` : ""}
    <text class="dial-mana" x="${d.big[0]}" y="${d.big[1]}">${s.mana}</text><text x="${d.label[0]}" y="${d.label[1]}">Mana</text>
    ${d.ph.map(([x, y], i) => i < s.ph ? `<circle cx="${x}" cy="${y}" r="29"/>` : "").join("")}<text x="${d.phLabel[0]}" y="${d.phLabel[1]}">Ph</text>`;
  return `<svg class="d-dials" viewBox="0 0 900 1260" role="img" aria-label="Toi : ${me.mana} mana, ${me.ph} Ph. Ordinateur : ${foe.mana} mana, ${foe.ph} Ph.">${side(foe, DUEL_DIALS.foe)}${side(me, DUEL_DIALS.me)}</svg>`;
}

function duelTargets() {
  if (!duelPick) return { free: false, ally: false, enemy: false };
  if (duelPick.zone === "hero") return { free: true, ally: false, enemy: false };
  const c = duel.sides[0].bench.find(x => x.uid === duelPick.uid);
  if (!c) return { free: false, ally: false, enemy: false };
  return c.kind === "unit" ? { free: true, ally: true, enemy: false } : { free: false, ally: c.target === "ally", enemy: c.target === "enemy" };
}

function drawDuel() {
  const root = document.getElementById("tab-duel");
  if (!duel) return;
  const [me, foe] = duel.sides, mine = duel.turn === 0 && duel.winner === null, can = duelTargets();
  const field = (s, side) => s.field.map((u, i) => {
    const hit = duelHits.includes(i) ? "hit" : "";
    if (!u) return `<button class="slot ${side === "me" && can.free ? "target" : ""}" data-zone="slot-${side}" data-slot="${i}" aria-label="Emplacement ${i + 1} vide" ${side === "me" && can.free ? "" : "disabled"}></button>`;
    const target = side === "me" ? can.ally : can.enemy;
    return duelCardHTML(u, { zone: `field-${side}`, slot: i, cls: `${hit} ${target ? "target" : ""} ${side === "me" && mine && u.ready && !duel.attacked ? "ready" : ""} ${side === "me" && !u.ready ? "asleep" : ""}` });
  }).join("");
  const bench = (s, side) => s.bench.map(c => duelCardHTML(c, { zone: `bench-${side}`, cls: duelPick && duelPick.uid === c.uid ? "picked" : "" })).join("") || `<span class="zone-empty">${side === "me" ? "Ton banc est vide" : ""}</span>`;
  const gauge = (s, side) => `<div class="d-gauge ${side}"><span class="d-mana" title="Points de mana">Mana <b>${s.mana}</b>/${s.manaMax}</span>
    <span class="d-ph" title="Points Héroïques">Ph ${Array.from({ length: DUEL.PH_MAX }, (_, i) => `<i class="${i < s.ph ? "on" : ""}"></i>`).join("")}</span></div>`;
  const ready = mine && duelAttackers(duel).length > 0;
  root.innerHTML = `
    <div class="duel-bar"><span class="tag-test">En test</span><span>Tour ${duel.count} · ${mine ? "à toi" : duel.winner === null ? "ordinateur" : "terminé"}</span>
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
      <div class="d-heroes"><span>Cartes héroïques</span>${me.heroes.map(h => `<button class="d-heroic ${h.cost <= me.ph && mine ? "can" : ""} ${duelPick && duelPick.uid === h.uid ? "picked" : ""}" data-zone="hero" data-uid="${h.uid}"><i>${h.cost}</i><em>${escapeHTML(h.name)}</em><b>${h.atk}/${h.def}</b></button>`).join("") || "<small>Toutes invoquées</small>"}</div>
      ${duelDials(me, foe)}${gauge(foe, "foe")}${gauge(me, "me")}
      <p class="d-hint" role="status">${escapeHTML(duelHint)}</p>
      <div class="d-actions"><button class="d-attack" data-duel="attack" ${ready ? "" : "disabled"}>Attaquer</button>
        <button class="d-end" data-duel="end" ${mine ? "" : "disabled"}>Fin du tour</button></div>
      <button class="d-history" data-duel="log" aria-expanded="${duelLogOpen}" aria-label="Historique"><svg class="ico" aria-hidden="true"><use href="#i-scroll"/></svg></button>
      <div class="d-hand">${me.hand.map(c => duelCardHTML(c, { zone: "hand", cls: mine && (c.kind === "spell" || c.cost <= me.mana) ? "can" : "" })).join("")}</div>
      ${duelLogOpen ? `<div class="d-log"><h3>Historique</h3><ol>${duel.log.slice(0, 60).map(l => `<li><small>T${l.turn}</small> ${escapeHTML(l.text)}</li>`).join("")}</ol></div>` : ""}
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
}

function duelClick(el) {
  if (duel.turn !== 0 || duel.winner !== null) return;
  const { zone } = el.dataset, uid = Number(el.dataset.uid), slot = Number(el.dataset.slot), me = duel.sides[0];
  if (zone === "hand") return duelDo(duelToBench(duel, uid), "Carte posée. Touche-la sur le banc pour t'en servir.");
  if (zone === "hero") {
    const h = me.heroes.find(x => x.uid === uid);
    if (h.cost > me.ph) { duelHint = `Il faut ${h.cost} Ph pour ${h.name}. Bats des cartes ennemies pour en gagner.`; return drawDuel(); }
    duelPick = { zone: "hero", uid };
    duelHint = me.field.includes(null) ? `Choisis un emplacement libre pour ${h.name}.` : "Ton terrain est plein.";
    return drawDuel();
  }
  if (zone === "bench-me") {
    if (duelPick && duelPick.uid === uid) { duelPick = null; duelHint = "Choix annulé."; return drawDuel(); }
    const c = me.bench.find(x => x.uid === uid);
    if (c.kind === "spell" && !c.target) return duelDo(duelCast(duel, uid));
    if (c.kind === "spell" && c.cost > me.mana) { duelHint = `Il faut ${c.cost} de mana (tu en as ${me.mana}).`; return drawDuel(); }
    duelPick = { zone: "bench", uid };
    duelHint = c.kind === "spell" ? `${c.name} : ${c.text}. Choisis la cible.`
      : `${c.name} : touche un emplacement libre pour l'y envoyer, ou une de tes cartes actives pour la sacrifier (+${c.atk}/+${c.def}).`;
    return drawDuel();
  }
  if (!duelPick) {
    if (zone === "field-me") { duelHint = me.field[slot].ready ? "Cette carte est prête : appuie sur Attaquer." : "Cette carte attaquera au prochain tour."; drawDuel(); }
    return;
  }
  const spell = duelPick.zone === "bench" && me.bench.find(x => x.uid === duelPick.uid)?.kind === "spell";
  if (zone === "slot-me") return duelDo(duelPick.zone === "hero" ? duelSummon(duel, duelPick.uid, slot) : duelToField(duel, duelPick.uid, slot));
  if (spell) {
    const wanted = me.bench.find(x => x.uid === duelPick.uid).target === "ally" ? "field-me" : "field-foe";
    if (zone === wanted) return duelDo(duelCast(duel, duelPick.uid, slot));
  } else if (zone === "field-me" && duelPick.zone === "bench") return duelDo(duelSacrifice(duel, duelPick.uid, slot));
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
    if (duel.turn !== 0) return;
    if (kind === "attack") {
      const r = duelAttack(duel);
      if (r.ok) duelHits = r.hits.map(h => h.slot);
      return duelDo(r, r.ok ? (r.direct ? `Attaque : ${r.direct} dégâts aux PV adverses.` : "Attaque terminée.") : "");
    }
    if (kind === "end") { duelDo(duelEndTurn(duel), "Tour de l'ordinateur."); duelAiSchedule(); }
    return;
  }
  const card = e.target.closest("#tab-duel [data-zone]");
  if (card && duel) duelClick(card);
});
