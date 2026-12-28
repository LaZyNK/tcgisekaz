/* =====================================================================
   TCG ISEKAZ — animations du duel (PROTOTYPE EN TEST)
   duel.js redessine tout le terrain à chaque action : on compare donc l'ancien et le nouveau dessin pour faire glisser les cartes,
   afficher les dégâts et détruire ce qui a disparu. Aucune règle ici : sans animation, le duel se joue à l'identique.
   ===================================================================== */
const duelMotion = () => PREFS.motion && !matchMedia("(prefers-reduced-motion: reduce)").matches;
const duelWait = ms => new Promise(r => setTimeout(r, ms));
const duelFind = sel => document.querySelector(`#tab-duel ${sel}`);
const duelMid = r => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
const DUEL_SIDE = ["me", "foe"];

let duelSeen = null;            // valeurs au dernier dessin : { g, round, pv, units }
let duelQuiet = false;          // le prochain dessin n'affiche pas les dégâts : ils viennent d'être joués
const duelFrom = new Map();     // uid → rectangle de départ imposé (carte lâchée à la souris)
const duelFly = new Map();      // uid sacrifié → uid renforcé
const duelGone = new Set();     // cartes dont la disparition est déjà jouée

// Calque au-dessus du terrain. Sa largeur suit celle du terrain, pour que les tailles en cqw des cartes copiées restent justes.
function duelLayer() {
  let layer = document.getElementById("duel-fx");
  if (!layer) { layer = document.createElement("div"); layer.id = "duel-fx"; layer.setAttribute("aria-hidden", "true"); document.body.append(layer); }
  const stage = duelFind(".duel-stage");
  if (stage) layer.style.width = `${stage.clientWidth}px`;
  return layer;
}
function duelPut(cls, rect, ms) {
  const el = document.createElement("div");
  el.className = cls;
  Object.assign(el.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  duelLayer().append(el);
  if (ms) setTimeout(() => el.remove(), ms);
  return el;
}
function duelGhost(node, rect) {
  const ghost = node.cloneNode(true);
  [...ghost.attributes].forEach(a => { if (/^(data-|title|aria-)/.test(a.name)) ghost.removeAttribute(a.name); });
  ghost.classList.remove("target", "picked", "ready", "can", "dragged");
  ghost.classList.add("fx-ghost");
  Object.assign(ghost.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
  duelLayer().append(ghost);
  return ghost;
}
function duelFloat(rect, text, cls) {
  const m = duelMid(rect), el = duelPut(`fx-float ${cls}`, { left: m.x - 60, top: m.y - 26, width: 120, height: 52 }, 1050);
  el.textContent = text;
  el.animate([{ transform: "scale(0.4)", opacity: 0 }, { transform: "scale(1.35)", opacity: 1, offset: 0.18 }, { transform: "scale(1)", opacity: 1, offset: 0.6 }, { transform: "translateY(-34px)", opacity: 0 }], { duration: 1050, fill: "forwards" });
}
function duelBurst(rect, color, count = 12) {
  const m = duelMid(rect), reach = Math.max(rect.width, rect.height) * 0.9;
  for (let i = 0; i < count; i++) {
    const size = 4 + Math.random() * 6, turn = (i / count) * Math.PI * 2 + Math.random() * 0.5, far = reach * (0.5 + Math.random() * 0.5);
    const el = duelPut("fx-spark", { left: m.x - size / 2, top: m.y - size / 2, width: size, height: size }, 620);
    el.style.color = color;
    el.animate([{ transform: "none", opacity: 1 }, { transform: `translate(${Math.cos(turn) * far}px, ${Math.sin(turn) * far}px) scale(0.2)`, opacity: 0 }], { duration: 600, easing: "cubic-bezier(0.1, 0.7, 0.3, 1)", fill: "forwards" });
  }
}
function duelBanner(title, text, cls = "") {
  const stage = duelFind(".duel-stage");
  if (!duelMotion() || !stage || currentRoute !== "duel") return;
  document.querySelectorAll("#duel-fx .fx-banner").forEach(b => b.remove());
  const r = stage.getBoundingClientRect(), top = Math.max(r.top, 0), low = Math.min(r.bottom, innerHeight);
  const el = duelPut(`fx-banner ${cls}`, { left: r.left, top: (top + low) / 2 - 55, width: r.width, height: 110 }, 1400);
  el.innerHTML = `<strong>${escapeHTML(title)}</strong><span>${escapeHTML(text)}</span>`;
  el.animate([{ transform: "scaleY(0)", opacity: 0 }, { transform: "none", opacity: 1, offset: 0.15 }, { transform: "none", opacity: 1, offset: 0.78 }, { transform: "scaleY(0)", opacity: 0 }], { duration: 1400, easing: "ease-out", fill: "forwards" });
}

// PV gagnés ou perdus par un joueur
function duelPvFx(i, diff) {
  const el = duelFind(`.d-pv.${DUEL_SIDE[i]}`), stage = duelFind(".duel-stage");
  if (!el || !diff) return;
  const r = el.getBoundingClientRect();
  duelFloat(r, `${diff > 0 ? "+" : "−"}${Math.abs(diff)}`, diff > 0 ? "good big" : "bad big");
  duelBurst(r, diff > 0 ? "#7be0a4" : "#ff5a4a", 14);
  if (diff > 0) return;
  const force = Math.min(9, 2 - diff);
  stage.animate([{ translate: "0 0" }, { translate: `${force}px ${-force / 2}px` }, { translate: `${-force}px ${force / 2}px` }, { translate: `${force / 2}px 0` }, { translate: "0 0" }], { duration: 280 });
  if (i === 0) duelPut("fx-hurt", stage.getBoundingClientRect(), 500).animate([{ opacity: 1 }, { opacity: 0 }], { duration: 500, fill: "forwards" });
}
function duelDie(el, uid) {
  duelGone.add(uid);
  duelBurst(el.getBoundingClientRect(), "#ffb454", 18);
  el.animate([{ opacity: 1, filter: "brightness(2.4)" }, { opacity: 0, filter: "brightness(3) saturate(0)", transform: "scale(0.55) rotate(9deg)" }], { duration: 380, easing: "ease-in", fill: "forwards" });
}

/* ---------- Avant / après chaque dessin ---------- */
function duelFxBefore() {
  const cards = new Map(), stage = duelFind(".duel-stage");
  if (!stage || !stage.clientWidth || !duelMotion()) return cards;
  document.querySelectorAll("#tab-duel [data-uid]").forEach(el => cards.set(Number(el.dataset.uid), { node: el, zone: el.dataset.zone, rect: el.getBoundingClientRect() }));
  return cards;
}
// Une carte piochée arrive de dos (celui que le joueur a équipé), puis se retourne
function duelDrawFx(el) {
  const back = document.createElement("i");
  back.className = "dc-back";
  el.appendChild(back);
  setTimeout(() => back.remove(), 620);   // pas onfinish : il ne se déclenche pas si on quitte le duel entre-temps
  back.animate([{ transform: "none" }, { transform: "none", offset: 0.6 }, { transform: "scaleX(0)" }], { duration: 620, fill: "forwards" });
}
function duelFxAfter(before) {
  const last = duelSeen, quiet = duelQuiet, units = new Map();
  duel.sides.forEach(s => duelUnits(s).forEach(u => units.set(u.uid, { atk: duelAtk(u), def: duelDef(u) })));
  duelSeen = { g: duel, round: duel.round, pv: duel.sides.map(s => s.pv), units };
  if (before.size && last && last.g === duel) {
    const place = (...sels) => sels.map(s => duelFind(s)).filter(Boolean).map(el => el.getBoundingClientRect()).find(r => r.width);
    const source = { hand: place(".d-count.me", ".d-hero.me"), "bench-foe": place(".d-foehand", ".d-hero.foe") };
    const present = new Set(), sameRound = last.round === duel.round;
    document.querySelectorAll("#tab-duel [data-uid]").forEach(el => {
      const uid = Number(el.dataset.uid), old = before.get(uid), to = el.getBoundingClientRect();
      const from = duelFrom.get(uid) || (old ? old.rect : source[el.dataset.zone]);
      present.add(uid);
      if (from && from.width && (Math.abs(from.left - to.left) > 2 || Math.abs(from.top - to.top) > 2)) {
        el.animate([{ transformOrigin: "0 0", zIndex: 6, transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`, opacity: old ? 1 : 0.3 }, { transformOrigin: "0 0", zIndex: 6 }],
          { duration: old ? 340 : 620, easing: "cubic-bezier(0.2, 0.8, 0.25, 1)" });
        if (!old && el.dataset.zone === "hand" && !duelFrom.has(uid)) duelDrawFx(el);
      }
      const was = last.units.get(uid), is = units.get(uid);
      if (!was || !is || quiet || !sameRound) return;
      if (is.def < was.def) duelFloat(to, `−${was.def - is.def}`, "bad");
      else if (is.def > was.def || is.atk > was.atk) duelFloat(to, `+${is.atk - was.atk}/+${is.def - was.def}`, "good");
    });
    before.forEach(({ node, zone, rect }, uid) => {
      if (present.has(uid) || duelGone.has(uid) || !rect.width || zone === "hero") return;
      const ghost = duelGhost(node, rect), target = duelFly.has(uid) && duelFind(`[data-uid="${duelFly.get(uid)}"]`);
      setTimeout(() => ghost.remove(), 420);
      if (target) {
        const a = duelMid(rect), b = duelMid(target.getBoundingClientRect());
        ghost.animate([{ transform: "none", filter: "brightness(1.6)" }, { transform: `translate(${b.x - a.x}px, ${b.y - a.y}px) scale(0.2)`, filter: "brightness(3)", opacity: 0.4 }], { duration: 400, easing: "ease-in", fill: "forwards" });
        setTimeout(() => duelBurst(target.getBoundingClientRect(), "#7be0a4"), 380);
      } else if (zone === "hand") ghost.animate([{ opacity: 1 }, { opacity: 0, transform: "translateY(-40px) scale(1.1)" }], { duration: 300, fill: "forwards" });
      else duelDie(ghost, uid);
    });
    if (!quiet) duelSeen.pv.forEach((pv, i) => duelPvFx(i, pv - last.pv[i]));
    if (!sameRound && duel.winner === null) duelBanner(`Manche ${duel.round}`, duel.token === 0 ? "Tu as le jeton d'attaque" : "L'ordinateur a le jeton d'attaque", duel.token === 0 ? "" : "foe");
  }
  duelQuiet = false;
  duelFrom.clear(); duelFly.clear(); duelGone.clear();
}

/* ---------- Combat : chaque duel de cartes est joué l'un après l'autre, avant d'appliquer duelStrike ---------- */
async function duelStrikeFx(g) {
  const atk = g.token, def = 1 - atk;
  let pv = g.sides[def].pv;
  for (let slot = 0; slot < DUEL.FIELD; slot++) {
    const u = g.sides[atk].field[slot], b = g.sides[def].field[slot];
    if (!u) continue;
    const one = duelFind(`.d-field.${DUEL_SIDE[atk]} .dc[data-slot="${slot}"]`), two = duelFind(b ? `.d-field.${DUEL_SIDE[def]} .dc[data-slot="${slot}"]` : `.d-pv.${DUEL_SIDE[def]}`);
    if (duel !== g || currentRoute !== "duel" || !one || !two) return;
    const r1 = one.getBoundingClientRect(), r2 = two.getBoundingClientRect(), a = duelMid(r1), z = duelMid(r2), way = Math.sign(z.y - a.y) || 1;
    const dx = b ? 0 : (z.x - a.x) * 0.85, dy = b ? z.y - a.y - way * r1.height * 0.72 : (z.y - a.y) * 0.85, ms = b ? 620 : 720;
    one.animate([{ transform: "none", zIndex: 7 }, { transform: `translateY(${-way * 20}px) scale(1.12)`, zIndex: 7, offset: 0.34, easing: "cubic-bezier(0.6, 0, 0.9, 0.4)" }, { transform: `translate(${dx}px, ${dy}px) scale(${b ? 1.08 : 0.7})`, zIndex: 7, offset: 0.58, easing: "ease-out" }, { transform: "none", zIndex: 7 }], { duration: ms });
    await duelWait(ms * 0.57);
    if (duel !== g || currentRoute !== "duel") return;
    if (b) {
      two.animate([{ transform: "none" }, { transform: `translateY(${way * 14}px) rotate(3deg)`, filter: "brightness(2)" }, { transform: `translateY(${-way * 6}px)` }, { transform: "none" }], { duration: 320 });
      duelBurst({ left: r2.left, width: r2.width, top: (a.y + z.y) / 2 - 10, height: 20 }, "#ffd257", 14);
      [[one, u, duelAtk(b), r1], [two, b, duelAtk(u), r2]].forEach(([el, card, hit, rect]) => {
        const left = Math.max(0, duelDef(card) - hit), value = el.querySelector(".dc-stats b + b");
        if (hit) { duelFloat(rect, `−${hit}`, "bad"); value.textContent = left; value.classList.add("hurt"); }
        if (!left) setTimeout(() => duelDie(el, card.uid), 170);
      });
    } else {
      const lost = Math.min(pv, duelAtk(u));
      pv -= lost;
      two.lastChild.textContent = pv;
      duelPvFx(def, -lost);
    }
    await duelWait(b ? 560 : 420);
  }
  duelQuiet = true;
}

// Magie : la carte se montre au centre, puis son effet part vers sa cible. cast = g.lastCast, le terrain affiché est encore celui d'avant
async function duelSpellFx({ card, side, target }) {
  const stage = duelFind(".duel-stage"), hand = duelFind(`.d-hand [data-uid="${card.uid}"]`);
  if (!stage || currentRoute !== "duel") return;
  const s = stage.getBoundingClientRect(), from = duelMid((hand || duelFind(".d-bench.foe")).getBoundingClientRect());
  const w = Math.min(190, s.width * 0.42), h = w * 1.35, rect = { left: s.left + (s.width - w) / 2, top: s.top + (s.height - h) / 2, width: w, height: h }, mid = duelMid(rect);
  duelGone.add(card.uid);
  if (hand) hand.style.opacity = 0;
  const el = duelPut(`fx-spell ${card.key}`, rect);
  el.innerHTML = `<i style="background-image:url('assets/refonte/magie-${card.key}.jpg')"></i><strong>${escapeHTML(card.name)}</strong><span>${escapeHTML(card.text)}</span>`;
  el.animate([{ transform: `translate(${from.x - mid.x}px, ${from.y - mid.y}px) scale(0.35)`, opacity: 0.4 }, { transform: "none", opacity: 1 }], { duration: 300, easing: "cubic-bezier(0.2, 0.9, 0.3, 1.2)" });
  await duelWait(side === 0 ? 750 : 1250);
  const goal = duelFind(target ? `[data-uid="${target}"]` : card.key === "heal" ? `.d-pv.${DUEL_SIDE[side]}` : side === 0 ? ".d-hand" : ".d-bench.foe");
  el.animate([{ opacity: 1 }, { opacity: 0, transform: "scale(1.25)" }], { duration: 220, fill: "forwards" });
  setTimeout(() => el.remove(), 220);
  if (!goal || currentRoute !== "duel") return;
  const end = goal.getBoundingClientRect(), to = duelMid(end), orb = duelPut(`fx-orb ${card.key}`, { left: mid.x - 17, top: mid.y - 17, width: 34, height: 34 }, 340);
  orb.animate([{ transform: "scale(0.5)" }, { transform: `translate(${to.x - mid.x}px, ${to.y - mid.y}px) scale(1.2)` }], { duration: 330, easing: "cubic-bezier(0.5, 0, 0.9, 0.6)", fill: "forwards" });
  await duelWait(320);
  duelBurst(end, getComputedStyle(orb).color, 18);
}
