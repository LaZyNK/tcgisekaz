/* TCG Isekaz — fonctions sociales : quêtes, succès, profil, boutique, échanges, marché, classement mensuel.
   Toute la logique est côté serveur (fonction "game") ; ce fichier n'affiche que ce que le serveur renvoie. */

const SITE_BASE = "https://lazynk.github.io/tcgisekaz/";
const cardOf = id => CARD_DATABASE.find(c => c.id === id);
const esc = s => escapeHTML(s);
const MARKET_PRICE = { C: 10, UC: 25, R: 70, UR: 180, SEC: 400, VAR: 900 };

/* --- Catalogue des cosmétiques (miroir de l'affichage ; les prix sont revérifiés par le serveur) ---
   [identifiant, nom, prix, monnaie] : la monnaie est "gems" quand elle n'est pas donnée */
const COSM = {
  sleeve: [
    ["sleeve:clear", "Transparente", 300, "coins"], ["sleeve:ruby", "Rubis", 500, "coins"], ["sleeve:sapphire", "Saphir", 500, "coins"],
    ["sleeve:jade", "Jade", 500, "coins"], ["sleeve:sakura", "Sakura", 40], ["sleeve:chibi", "Bonbon Chibi", 60],
    ["sleeve:holo", "Holographique", 120], ["sleeve:obsidian", "Obsidienne dorée", 150],
  ],
  cardback: [
    ["back:night", "Nuit", 400, "coins"], ["back:sakura", "Sakura", 600, "coins"],
    ["back:azure", "Azur", 40], ["back:emerald", "Émeraude", 40], ["back:crimson", "Cramoisi", 40], ["back:chibi", "Pastel Chibi", 50],
    ["back:gold", "Doré", 80], ["back:rainbow", "Arc-en-ciel", 100],
  ],
  frame: [
    ["frame:bronze", "Bronze", 250, "coins"], ["frame:silver", "Argent", 400, "coins"],
    ["frame:gold", "Or", 60], ["frame:neon", "Néon", 80], ["frame:sakura", "Sakura", 80], ["frame:flame", "Flamme", 120], ["frame:frost", "Givre", 120],
  ],
  banner: [
    ["banner:forest", "Forêt", 300, "coins"], ["banner:chibi", "Chibi", 500, "coins"],
    ["banner:dusk", "Crépuscule", 30], ["banner:sakura", "Sakura", 30], ["banner:abyss", "Abysses", 40],
    ["banner:a091", "Illustration 091", 60], ["banner:a092", "Illustration 092", 60], ["banner:a100", "Illustration 100", 80],
    ["banner:a101", "Isekaz 101", 150], ["banner:a102", "Isekaz 102", 150], ["banner:a103", "Isekaz 103", 150],
    ["banner:a104", "Isekaz 104", 200], ["banner:a105", "Isekaz 105", 200],
  ],
  title: [
    ["title:petit", "Petit collectionneur", 200, "coins"], ["title:chibi", "Fan de Chibi", 800, "coins"],
    ["title:apprenti", "Apprenti collectionneur", 20], ["title:chasseur", "Chasseur de secrètes", 30],
    ["title:gardien", "Gardien des Abysses", 40], ["title:voyageur", "Voyageur d'un autre monde", 40],
  ],
};
const REWARD_TITLES = {
  "title:r_packs": "Ouvreur compulsif", "title:r_cards": "Collectionneur complet", "title:r_isekaz": "Maître Isekaz", "title:r_black": "Black Label",
  "title:r_complete": "Perfectionniste", "title:r_trader": "Négociateur", "title:r_merchant": "Marchand", "title:r_streak": "Fidèle au poste",
  "title:r_chibi": "Maître Chibi",
};
const SLOT_NAMES = { sleeve: "Sleeves (pochettes de cartes)", cardback: "Dos de carte", frame: "Cadres", banner: "Bannières", title: "Titres" };
const SHOP_SLOTS = ["sleeve", "cardback", "frame", "banner", "title"];
// Bannière « a101 » = illustration de la carte 101 (le serveur la fournit si elle est visible pour ce joueur)
const bannerStyle = key => {
  const m = /^a(\d{3})$/.exec(key || "");
  const image = m && CARD_BY_ID[m[1]] && cardImage(CARD_BY_ID[m[1]]);
  return image ? `background-image: linear-gradient(180deg, rgba(0,0,0,.05), rgba(0,0,0,.55)), url('${image}'); background-size: cover; background-position: center 25%;` : "";
};
const bannerClass = key => (key && !/^a\d{3}$/.test(key) ? "banner-" + key : "banner-default");

const SOC = { tab: { quests: "quests", trade: "trades", profile: "me" }, quests: null, ach: null, trades: null, market: null, board: null, viewing: null, tp: null };
const needLogin = () => { if (!serverMode()) { showToast(currentUser ? "☁️ Synchronisation en cours…" : "🔒 Connecte-toi avec Discord pour utiliser cette fonction."); return true; } return false; };
const loginBox = what => `<div class="soc-login"><p>🔒 ${what} nécessite un compte en ligne.</p><p class="soc-muted">Connecte-toi avec Discord : ta progression d'invité sera importée et tu pourras profiter des quêtes, échanges, marché et profil public.</p></div>`;
const gradeText = g => String(g);
const bySlab = (a, b) => String(a.cardId).localeCompare(String(b.cardId)) || b.grade - a.grade || (b.isBlackLabel ? 1 : 0) - (a.isBlackLabel ? 1 : 0);
const groupSlabs = list => {
  const m = new Map();
  for (const g of list.slice().sort(bySlab)) { const k = `${g.cardId}|${g.grade}|${g.isBlackLabel ? 1 : 0}`; if (!m.has(k)) m.set(k, { key: k, first: g, uids: [] }); m.get(k).uids.push(g.uid); }
  return [...m.values()];
};
const slabListFor = side => side === "offer" ? state.gradedCards : (tp.theirs.slabs || []);
const money = (c, g) => `${c ? "🪙 " + c : ""}${c && g ? " · " : ""}${g ? "💎 " + g : ""}`;

/* ---------- Appliquer les cosmétiques équipés au site ---------- */
function applyCosmetics() {
  const eq = (state.cosmetics && state.cosmetics.equipped) || {};
  const set = (name, key) => { if (key) document.body.dataset[name] = key.split(":")[1]; else delete document.body.dataset[name]; };
  set("frame", eq.frame); set("back", eq.cardback); set("sleeve", eq.sleeve);
}

/* ---------- Hooks appelés par app.js ---------- */
function socialOnServer(r) {
  applyCosmetics();
  if (r.received && r.received.length) r.received.forEach((n, i) => setTimeout(() => showToast("📬 " + n), 600 + i * 3200));
  if (r.result && typeof r.result.pendingTrades === "number") setTradeBadge(r.result.pendingTrades);
  updateQuestBadge();
}
function socialAfterSync(r) {
  applyCosmetics();
  if (r.result && typeof r.result.pendingTrades === "number") {
    setTradeBadge(r.result.pendingTrades);
    if (r.result.pendingTrades > 0) setTimeout(() => showToast(`🤝 ${r.result.pendingTrades} proposition(s) d'échange t'attendent !`), 1800);
  }
  if (location.hash.startsWith("#u=")) openProfileFromHash();
  if (r.result && r.result.quests) { SOC.quests = r.result.quests; SOC.ach = r.result.achievements; updateQuestBadge(); }   // came with the login
  else refreshQuestBadge();
}
function socialTabShown(tab) {
  if (tab === "profile") { if (!SOC.fromHash) viewingName = null; SOC.fromHash = false; }
  if (tab === "quests") renderQuests();
  else if (tab === "trade") renderTrade();
  else if (tab === "profile") renderProfile();
  else if (tab === "shop") renderShop();
}
function setTradeBadge(n) { const b = document.getElementById("nav-trades"); b.textContent = n; b.classList.toggle("hidden", !n); }
function updateQuestBadge() {
  const q = SOC.quests, b = document.getElementById("nav-quests");
  const ready = q ? [...q.daily, ...q.weekly].some(x => x.progress >= x.target && !x.claimed) : false;
  const ach = SOC.ach ? SOC.ach.some(a => a.ready) : false;
  b.classList.toggle("hidden", !(ready || ach));
}
async function refreshQuestBadge() {
  if (!serverMode()) return;
  const p = await api("progression_get", {}, { silent: true });
  if (p.ok) { SOC.quests = p.result.quests; SOC.ach = p.result.achievements; }
  updateQuestBadge();
}
// Récupère de temps en temps les livraisons (ventes, échanges acceptés)
setInterval(() => { if (serverMode() && !document.hidden) api("sync", {}, { silent: true }); }, 60000);

/* ====================== QUÊTES & SUCCÈS ====================== */
let questSub = "quests";
async function renderQuests() {
  const root = document.getElementById("tab-quests");
  if (!serverMode()) { root.innerHTML = `<h1 class="section-title">QUÊTES & SUCCÈS</h1>${loginBox("Les quêtes et les succès")}`; return; }
  const p = await api("progression_get", {}, { silent: true });
  if (p.ok) { SOC.quests = p.result.quests; SOC.ach = p.result.achievements; }
  updateQuestBadge();
  drawQuests();
}
const rewardLine = r => money(r.coins, r.gems) + (r.title ? ` · 🏷️ ${esc(r.rewardTitle || "titre")}` : "");
function drawQuests() {
  const root = document.getElementById("tab-quests");
  const q = SOC.quests, ach = SOC.ach;
  if (!q || !ach) { root.innerHTML = `<h1 class="section-title">QUÊTES & SUCCÈS</h1><p class="placeholder-text">Chargement…</p>`; return; }
  const qRow = x => {
    const done = x.progress >= x.target;
    return `<div class="soc-row ${x.claimed ? "is-done" : ""}">
      <div class="soc-grow"><strong>${esc(x.label)}</strong>
        <div class="soc-bar"><i style="width:${Math.round(x.progress / x.target * 100)}%"></i></div>
        <small class="soc-muted">${x.progress}/${x.target} · ${money(x.coins, x.gems)}</small></div>
      <button class="btn-secondary soc-btn" data-claim-quest="${x.id}" ${x.claimed || !done ? "disabled" : ""}>${x.claimed ? "✔ Récupérée" : done ? "RÉCUPÉRER" : "En cours"}</button></div>`;
  };
  const aRow = a => `<div class="soc-ach ${a.done ? "is-done" : a.ready ? "is-ready" : ""}">
      <div class="soc-ach-top"><strong>${esc(a.label)}</strong><span class="soc-muted">${a.done ? "✔" : ""}</span></div>
      <small class="soc-muted">${esc(a.desc)}</small>
      <div class="soc-bar"><i style="width:${Math.round(a.cur / a.max * 100)}%"></i></div>
      <small class="soc-muted">${a.cur}/${a.max} · ${rewardLine(Object.assign({}, a.reward, { rewardTitle: a.rewardTitle }))}</small>
      <button class="btn-secondary soc-btn" data-claim-ach="${a.id}" ${a.done || !a.ready ? "disabled" : ""}>${a.done ? "Récupéré" : a.ready ? "RÉCUPÉRER" : "Verrouillé"}</button></div>`;
  const doneCount = ach.filter(x => x.done).length;
  root.innerHTML = `
    <h1 class="section-title">QUÊTES & SUCCÈS</h1>
    <div class="soc-subnav">
      <button class="soc-pill ${questSub === "quests" ? "active" : ""}" data-qsub="quests">Quêtes</button>
      <button class="soc-pill ${questSub === "ach" ? "active" : ""}" data-qsub="ach">Succès (${doneCount}/${ach.length})</button>
    </div>
    ${questSub === "quests" ? `
      <h3 class="soc-h">Quotidiennes <small class="soc-muted">renouvelées chaque jour à minuit (Paris)</small></h3>
      ${q.daily.map(qRow).join("")}
      <h3 class="soc-h">Hebdomadaires <small class="soc-muted">renouvelées chaque lundi</small></h3>
      ${q.weekly.map(qRow).join("")}`
    : `<div class="soc-ach-grid">${ach.map(aRow).join("")}</div>`}`;
}
document.getElementById("tab-quests").addEventListener("click", async e => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.qsub) { questSub = t.dataset.qsub; drawQuests(); return; }
  if (t.dataset.claimQuest) {
    const r = await api("claim_quest", { id: t.dataset.claimQuest });
    if (r.ok) { SOC.quests = r.result.quests; showToast("🎯 Quête terminée : " + money(r.result.reward.coins, r.result.reward.gems)); updateQuestBadge(); drawQuests(); }
  } else if (t.dataset.claimAch) {
    const r = await api("claim_achievement", { id: t.dataset.claimAch });
    if (r.ok) {
      SOC.ach = r.result.achievements;
      showToast("🏆 Succès débloqué : " + money(r.result.reward.coins, r.result.reward.gems) + (r.result.title ? ` · titre « ${r.result.title} »` : ""));
      updateQuestBadge(); drawQuests();
    }
  }
});

/* ====================== PROFIL & BOUTIQUE ====================== */
let viewingName = null;           // pseudo d'un autre joueur (null = mon profil)
let viewedProfile = null;

function avatarHTML(p, size = "lg") {
  const url = p.avatar_url || (viewingName ? null : currentUser?.user_metadata?.avatar_url);
  const frame = p.frame ? "frame-" + p.frame : "";
  return url ? `<img class="pf-avatar ${size} ${frame}" src="${esc(url)}" alt="">` : `<div class="pf-avatar ${size} ${frame} pf-noav">${esc((p.username || "?")[0].toUpperCase())}</div>`;
}
function showcaseHTML(list) {
  if (!list || !list.length) return `<p class="soc-muted">Aucune carte gradée pour l'instant.</p>`;
  return `<div class="pf-showcase">${list.map(s => { const c = cardOf(s.cardId); return c ? miniSlab(c, s.grade, s.bl) : ""; }).join("")}</div>`;
}
// Illustration d'une vignette ; sans adresse (carte non découverte), dégradé et emoji de la carte
function miniArt(c) {
  const image = cardImage(c);
  return `<div class="mini-art" style="${image ? `background-image:url('${image}')` : `background:${c.bg}`}">${image ? "" : c.emoji}</div>`;
}
function miniSlab(c, grade, bl, extra = "", sub = null) {
  return `<div class="mini mini-slab zoomable rarity-${c.rarity} ${bl ? "is-bl" : ""}" data-zoom-card="${c.id}" data-zoom-grade="${grade}" data-zoom-bl="${bl ? 1 : 0}" ${sub ? `data-zoom-sub='${esc(JSON.stringify(sub))}'` : ""} title="${esc(c.name)} — clique pour agrandir">${miniArt(c)}<b>${bl ? "BL " : ""}${gradeText(grade)}</b><span>${esc(c.name)}</span>${extra}</div>`;
}
function miniCard(c, qty, extra = "") {
  return `<div class="mini zoomable rarity-${c.rarity}" data-zoom-card="${c.id}" title="${esc(c.name)} — clique pour agrandir">${miniArt(c)}${qty ? `<b>×${qty}</b>` : ""}<span>${esc(c.name)}</span>${extra}</div>`;
}

function profileCardHTML(p, mine) {
  const total = CARD_DATABASE.length;
  const link = SITE_BASE + "#u=" + encodeURIComponent(p.username);
  return `
    <div class="pf-card">
      <div class="pf-banner ${bannerClass(p.banner)}" style="${bannerStyle(p.banner)}"></div>
      <div class="pf-head">
        ${avatarHTML(p)}
        <div class="pf-id">
          <h2>${esc(p.username)}</h2>
          ${p.title ? `<span class="pf-title">🏷️ ${esc(p.title)}</span>` : ""}
          <span class="soc-muted">Niveau ${p.level} · ${p.score} pts</span>
        </div>
        <div class="pf-actions">
          <button class="btn-secondary soc-btn" data-copy-link="${esc(link)}">🔗 Copier le lien</button>
          ${!mine ? `<button class="btn-primary soc-btn" data-trade-with="${esc(p.username)}">🤝 Proposer un échange</button>` : ""}
        </div>
      </div>
      ${p.bio ? `<p class="pf-bio">${esc(p.bio)}</p>` : ""}
      <div class="pf-stats">
        <div><b>${p.unique_cards}/${total}</b><span>Cartes</span></div>
        <div><b>${p.graded_count}</b><span>Gradées</span></div>
        <div><b>${p.best_grade || "—"}</b><span>Meilleure note</span></div>
        <div><b>${p.complete_cards}</b><span>Complètes</span></div>
        <div><b>${p.graded_pairs}</b><span>Notes</span></div>
      </div>
      <h3 class="soc-h">Vitrine</h3>
      ${showcaseHTML(p.showcase)}
    </div>`;
}

async function renderProfile() {
  const root = document.getElementById("tab-profile");
  if (viewingName) { await renderOtherProfile(root); return; }
  if (!serverMode()) { root.innerHTML = `<h1 class="section-title">PROFIL</h1>${loginBox("Le profil et le lien de partage")}`; return; }
  const r = await api("profile_get", {}, { silent: true });
  if (!r.ok) { root.innerHTML = `<h1 class="section-title">PROFIL</h1><p class="placeholder-text">❌ Impossible de charger ton profil.</p>`; return; }
  SOC.me = r.result.profile;
  drawMyProfile();
}
function drawMyProfile() {
  const root = document.getElementById("tab-profile");
  const p = SOC.me;
  const cos = state.cosmetics || { owned: {}, equipped: {}, labels: {} };
  root.innerHTML = `
    <h1 class="section-title">MON PROFIL</h1>
      ${profileCardHTML(p, true)}
      <div class="pf-edit">
        <h3 class="soc-h">Modifier mon profil</h3>
        <label>Pseudo <small class="soc-muted">(3-24 caractères, modifiable une fois par semaine)</small>
          <input id="pf-name" maxlength="24" value="${esc(p.username)}"></label>
        <label>Bio <small class="soc-muted">(200 caractères max)</small>
          <textarea id="pf-bio" maxlength="200" rows="3">${esc(p.bio || "")}</textarea></label>
        <label class="pf-check"><input type="checkbox" id="pf-public" ${p.is_public ? "checked" : ""}> Profil public (visible dans le classement et via ton lien)</label>
        <button id="pf-save" class="btn-primary">ENREGISTRER</button>
        <p class="soc-muted">Photo de profil : celle de ton compte Discord. Sleeve, dos de carte, bannière, cadre et titre : achète-les et équipe-les dans la <button class="soc-link" data-goshop>🛍️ boutique</button>.</p>
      </div>`;
}
/* ====================== BOUTIQUE ====================== */
const priceText = it => it.currency === "coins" ? `🪙 ${it.price}` : `💎 ${it.price}`;
const canAfford = it => (it.currency === "coins" ? state.coins : state.gems) >= it.price;
let shopSlot = "sleeve";
function renderShop() {
  const root = document.getElementById("tab-shop");
  if (!serverMode()) { root.innerHTML = `<h1 class="section-title">BOUTIQUE</h1>${loginBox("La boutique de cosmétiques")}`; return; }
  const cos = state.cosmetics || { owned: {}, equipped: {}, labels: {} };
  root.innerHTML = `<h1 class="section-title">BOUTIQUE</h1>
    <p class="section-subtitle">Personnalise tes cartes et ton profil, avec tes 🪙 pièces ou tes 💎 diamants.</p>
    <div class="soc-subnav shop-tabs">${SHOP_SLOTS.map(slot => `<button class="soc-pill ${shopSlot === slot ? "active" : ""}" data-shop-slot="${slot}">${SLOT_NAMES[slot].replace(/ \(.*\)/, "")}</button>`).join("")}</div>
    ${shopHTML(cos, shopSlot)}`;
}
function shopPreview(slot, it) {
  const key = it.k.split(":")[1];
  if (slot === "frame") return `<div class="pf-avatar sm frame-${key} pf-noav">A</div>`;
  if (slot === "cardback") return `<div class="back-prev" data-back="${key}"></div>`;
  if (slot === "sleeve") return `<div class="sleeve-prev" data-sleeve="${key}"><span>🃏</span></div>`;
  if (slot === "banner") return `<div class="banner-prev ${bannerClass(key)}" style="${bannerStyle(key)}"></div>`;
  return `<span class="pf-title">🏷️ ${esc(it.label)}</span>`;
}
function shopHTML(cos, slot) {
  const owned = k => !!cos.owned[k];
  const equipped = k => (cos.equipped || {})[slot] === k;
  let items = COSM[slot].map(([k, label, price, currency = "gems"]) => ({ k, label, price, currency }));
  if (slot === "title") {
    items = items.concat(Object.entries(REWARD_TITLES).map(([k, label]) => ({ k, label, price: 0, reward: true })));
    Object.entries(cos.labels || {}).forEach(([k, label]) => items.push({ k, label, price: 0, reward: true }));
  }
  const cells = items.map(it => {
    const have = owned(it.k), eq = equipped(it.k);
    let btn;
    if (eq) btn = `<button class="btn-secondary soc-btn" data-equip="${slot}" data-id="">Retirer</button>`;
    else if (have) btn = `<button class="btn-primary soc-btn" data-equip="${slot}" data-id="${it.k}">Équiper</button>`;
    else if (it.reward) btn = `<span class="soc-muted">🏆 Gagné via un succès / le classement</span>`;
    else btn = `<button class="btn-secondary soc-btn shop-buy ${it.currency}" data-buy="${it.k}" data-price="${priceText(it)}" ${canAfford(it) ? "" : "disabled"}>${priceText(it)}</button>`;
    return `<div class="shop-item ${eq ? "is-eq" : ""} ${have ? "is-owned" : ""}"><div class="shop-prev">${shopPreview(slot, it)}</div><strong>${esc(it.label)}</strong>${btn}</div>`;
  }).join("");
  const help = {
    sleeve: "La sleeve habille toutes les cartes que tu regardes : collection, ouverture de boosters, échanges…",
    cardback: "Le dos de carte apparaît quand tu ouvres un booster, avant de retourner chaque carte.",
    frame: "Le cadre entoure ton avatar (profil, classement) et tes cartes.",
    banner: "La bannière s'affiche en haut de ton profil public.",
    title: "Le titre apparaît sous ton pseudo dans le profil et le classement.",
  }[slot];
  return `<p class="soc-muted">${help}</p><div class="shop-grid">${cells}</div>`;
}

async function renderOtherProfile(root) {
  root.innerHTML = `<h1 class="section-title">PROFIL</h1><p class="placeholder-text">Chargement…</p>`;
  let p = null;
  if (serverMode()) {
    const r = await api("profile_get", { username: viewingName }, { silent: true });
    if (r.ok) p = r.result.profile;
  } else {
    const { data } = await sb.from("public_profiles").select("*").ilike("username", viewingName.replace(/[%\\]/g, "")).limit(5);
    p = (data || []).find(x => x.username.toLowerCase() === viewingName.toLowerCase()) || null;
  }
  if (!p) { root.innerHTML = `<h1 class="section-title">PROFIL</h1><p class="placeholder-text">Joueur introuvable (ou profil privé).</p><p style="text-align:center"><button class="btn-secondary" data-backme>← Retour</button></p>`; return; }
  viewedProfile = p;
  root.innerHTML = `<h1 class="section-title">PROFIL</h1>
    <p><button class="btn-secondary soc-btn" data-backme>← Mon profil</button></p>
    ${profileCardHTML(p, false)}
    ${p.collection ? "" : (currentUser ? "" : `<p class="soc-muted">Connecte-toi pour proposer un échange à ce joueur.</p>`)}`;
}
function openProfileFromHash() {
  const m = /^#u=(.+)$/.exec(location.hash);
  if (!m) return;
  viewingName = decodeURIComponent(m[1]);
  SOC.fromHash = true;
  goTab("profile");
}
window.addEventListener("hashchange", openProfileFromHash);

document.getElementById("tab-profile").addEventListener("click", async e => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.hasAttribute("data-backme")) { viewingName = null; history.replaceState(null, "", location.pathname); renderProfile(); return; }
  if (t.hasAttribute("data-goshop")) { goTab("shop"); return; }
  if (t.dataset.copyLink) {
    try { await navigator.clipboard.writeText(t.dataset.copyLink); showToast("🔗 Lien copié !"); } catch (_) { showToast(t.dataset.copyLink); }
    return;
  }
  if (t.dataset.tradeWith) { if (needLogin()) return; openTradeModal(t.dataset.tradeWith); return; }
  if (t.id === "pf-save") {
    const r = await api("set_profile", { username: document.getElementById("pf-name").value.trim(), bio: document.getElementById("pf-bio").value, is_public: document.getElementById("pf-public").checked });
    if (r.ok) { SOC.me = r.result.profile; showToast("✅ Profil enregistré"); drawMyProfile(); }
    return;
  }
});

document.getElementById("tab-shop").addEventListener("click", async e => {
  const t = e.target.closest("button"); if (!t) return;
  if (t.dataset.shopSlot) { shopSlot = t.dataset.shopSlot; renderShop(); return; }
  if (t.dataset.buy) {
    if (!confirm(`Acheter cet objet pour ${t.dataset.price} ?`)) return;
    const r = await api("buy_cosmetic", { id: t.dataset.buy });
    if (r.ok) { showToast("🛍️ Objet acheté !"); renderShop(); }
    return;
  }
  if (t.hasAttribute("data-equip")) {
    const r = await api("equip", { slot: t.dataset.equip, id: t.dataset.id || null });
    if (r.ok) { applyCosmetics(); renderShop(); showToast("✨ Équipé"); }
  }
});

/* ====================== ÉCHANGES & MARCHÉ ====================== */
let tradeSub = "market";
async function renderTrade() {
  const root = document.getElementById("tab-trade");
  if (!serverMode()) { root.innerHTML = `<h1 class="section-title">ÉCHANGES & MARCHÉ</h1>${loginBox("Les échanges et le marché")}`; return; }
  root.innerHTML = `<h1 class="section-title">ÉCHANGES & MARCHÉ</h1><p class="placeholder-text">Chargement…</p>`;
  const hub = await api("trade_hub", {}, { silent: true });
  if (hub.ok) { SOC.trades = hub.result.trades; setTradeBadge(hub.result.trades.incoming.length); SOC.market = hub.result.market; }
  drawTrade();
}
const itemsHTML = it => {
  const cards = Object.entries(it.cards || {}).map(([id, q]) => { const c = cardOf(id); return c ? miniCard(c, q) : ""; }).join("");
  const slabs = (it.slabs || []).map(s => { const c = cardOf(s.cardId); return c ? miniSlab(c, s.grade, s.isBlackLabel) : ""; }).join("");
  return cards + slabs || `<span class="soc-muted">rien</span>`;
};
function tradeRow(t, kind) {
  const who = kind === "in" ? `De <b>${esc(t.from)}</b>` : kind === "out" ? `À <b>${esc(t.to)}</b>` : `${esc(t.from)} → ${esc(t.to)}`;
  const status = { accepted: "✅ Accepté", declined: "❌ Refusé", cancelled: "🚫 Annulé", expired: "⌛ Expiré" }[t.status] || "";
  return `<div class="trade-row">
    <div class="trade-head">${who} <small class="soc-muted">${new Date(t.created_at).toLocaleDateString("fr-FR")} ${status}</small></div>
    <div class="trade-sides">
      <div><small class="soc-muted">${kind === "in" ? "Tu reçois" : "Il reçoit / offert"}</small><div class="mini-row">${itemsHTML(t.offer)}</div></div>
      <div class="trade-arrow">⇄</div>
      <div><small class="soc-muted">${kind === "in" ? "Tu donnes" : "Demandé"}</small><div class="mini-row">${itemsHTML(t.want)}</div></div>
    </div>
    ${kind === "in" ? `<div class="trade-btns"><button class="btn-primary soc-btn" data-trade-accept="${t.id}">ACCEPTER</button><button class="btn-secondary soc-btn" data-trade-decline="${t.id}">REFUSER</button></div>` : ""}
    ${kind === "out" ? `<div class="trade-btns"><button class="btn-secondary soc-btn" data-trade-cancel="${t.id}">ANNULER (tes cartes te sont rendues)</button></div>` : ""}
  </div>`;
}
function listingRow(l, mine) {
  const c = cardOf(l.cardId); if (!c) return "";
  const thumb = l.kind === "slab" ? miniSlab(c, l.slab.grade, l.slab.isBlackLabel, "", l.slab.subgrades) : miniCard(c, 0);
  return `<div class="listing">${thumb}<div class="listing-info"><small class="soc-muted">${mine ? "Ton annonce" : "par " + esc(l.seller)}</small><b>🪙 ${l.price}</b>
    ${mine ? `<button class="btn-secondary soc-btn" data-mk-cancel="${l.id}">Retirer</button>` : `<button class="btn-primary soc-btn" data-mk-buy="${l.id}" data-price="${l.price}">ACHETER</button>`}</div></div>`;
}
function drawTrade() {
  const root = document.getElementById("tab-trade");
  const t = SOC.trades, m = SOC.market;
  if (!t || !m) { root.innerHTML = `<h1 class="section-title">ÉCHANGES & MARCHÉ</h1><p class="placeholder-text">❌ Chargement impossible.</p>`; return; }
  const nIn = t.incoming.length;
  let body = "";
  if (tradeSub === "market") {
    const filt = SOC.mkFilter || "all";
    const rows = m.listings.filter(l => filt === "all" || l.kind === filt);
    body = `
      <p class="soc-muted">Cartes normales à <b>prix fixes</b> (C 🪙10 · UC 25 · R 70 · UR 180 · SEC 400 · VAR 900 · faites main 1000). Cartes gradées : le vendeur fixe son prix. Taxe de ${m.taxPct} % sur chaque vente.</p>
      <div class="soc-subnav small">
        ${["all", "card", "slab"].map(f => `<button class="soc-pill ${filt === f ? "active" : ""}" data-mk-filter="${f}">${{ all: "Tout", card: "Cartes", slab: "Gradées" }[f]}</button>`).join("")}
        <button class="btn-primary soc-btn" data-mk-sell>＋ VENDRE</button>
      </div>
      <div class="listing-grid">${rows.length ? rows.map(l => listingRow(l, false)).join("") : `<p class="placeholder-text">Aucune annonce pour l'instant.</p>`}</div>
      <h3 class="soc-h">Mes annonces (${m.mine.length}/20)</h3>
      <div class="listing-grid">${m.mine.length ? m.mine.map(l => listingRow(l, true)).join("") : `<p class="soc-muted">Tu n'as aucune annonce.</p>`}</div>`;
  } else {
    body = `
      <div class="trade-top"><button class="btn-primary" data-trade-new>🤝 PROPOSER UN ÉCHANGE</button>
        <span class="soc-muted">Les cartes que tu offres sont mises de côté jusqu'à la réponse (7 jours max).</span></div>
      <h3 class="soc-h">Propositions reçues (${nIn})</h3>${nIn ? t.incoming.map(x => tradeRow(x, "in")).join("") : `<p class="soc-muted">Aucune proposition reçue.</p>`}
      <h3 class="soc-h">Propositions envoyées (${t.outgoing.length})</h3>${t.outgoing.length ? t.outgoing.map(x => tradeRow(x, "out")).join("") : `<p class="soc-muted">Aucune proposition en cours.</p>`}
      <h3 class="soc-h">Historique</h3>${t.history.length ? t.history.map(x => tradeRow(x, "h")).join("") : `<p class="soc-muted">Rien pour l'instant.</p>`}`;
  }
  root.innerHTML = `<h1 class="section-title">ÉCHANGES & MARCHÉ</h1>
    <div class="soc-subnav">
      <button class="soc-pill ${tradeSub === "market" ? "active" : ""}" data-tsub="market">Marché public</button>
      <button class="soc-pill ${tradeSub === "trades" ? "active" : ""}" data-tsub="trades">Échanges ${nIn ? `<span class="badge">${nIn}</span>` : ""}</button>
    </div>${body}`;
}
document.getElementById("tab-trade").addEventListener("click", async e => {
  const t = e.target.closest("button"); if (!t) return;
  const d = t.dataset;
  if (d.tsub) { tradeSub = d.tsub; drawTrade(); return; }
  if (d.mkFilter) { SOC.mkFilter = d.mkFilter; drawTrade(); return; }
  if (t.hasAttribute("data-trade-new")) { openTradeModal(""); return; }
  if (t.hasAttribute("data-mk-sell")) { openSellModal(); return; }
  if (d.mkBuy) {
    const c = SOC.market.listings.find(l => l.id === d.mkBuy);
    if (!confirm(`Acheter pour 🪙 ${d.price} ?`)) return;
    const r = await api("market_buy", { id: d.mkBuy });
    if (r.ok) showToast("🛒 Achat effectué !");
    renderTrade(); return;
  }
  if (d.mkCancel) { const r = await api("market_cancel", { id: d.mkCancel }); if (r.ok) showToast("↩️ Annonce retirée"); renderTrade(); return; }
  if (d.tradeAccept) { const r = await api("trade_accept", { id: d.tradeAccept }); if (r.ok) showToast("🤝 Échange conclu !"); renderTrade(); return; }
  if (d.tradeDecline) { const r = await api("trade_decline", { id: d.tradeDecline }); if (r.ok) showToast("Échange refusé"); renderTrade(); return; }
  if (d.tradeCancel) { const r = await api("trade_cancel", { id: d.tradeCancel }); if (r.ok) showToast("Proposition annulée"); renderTrade(); return; }
});

/* ---------- Fenêtre : proposer un échange ---------- */
let tradeModal = null, tp = null;
function ensureModal() {
  if (tradeModal) return tradeModal;
  tradeModal = document.createElement("div");
  tradeModal.className = "modal hidden"; tradeModal.id = "soc-modal";
  tradeModal.innerHTML = `<div class="soc-modal-box"><button class="card-detail-close" data-close aria-label="Fermer">✕</button><div id="soc-modal-body"></div></div>`;
  document.body.appendChild(tradeModal);
  tradeModal.addEventListener("click", e => { if (e.target === tradeModal || e.target.hasAttribute("data-close")) closeSocModal(); });
  tradeModal.addEventListener("click", modalClick);
  tradeModal.addEventListener("input", modalInput);
  return tradeModal;
}
const closeSocModal = () => { tradeModal.classList.add("hidden"); tp = null; };
const modalBody = () => document.getElementById("soc-modal-body");

function openTradeModal(name) {
  ensureModal();
  tp = { to: name || "", theirs: null, offer: { cards: {}, slabs: new Set() }, want: { cards: {}, slabs: new Set() } };
  tradeModal.classList.remove("hidden");
  drawTradeModal();
  if (name) loadTheirs();
}
async function loadTheirs() {
  const name = (document.getElementById("tp-name")?.value || tp.to).trim();
  if (!name) return;
  tp.to = name;
  const r = await api("profile_get", { username: name }, { silent: true });
  if (!r.ok) { showToast("❌ " + (r.message || "Joueur introuvable.")); tp.theirs = null; drawTradeModal(); return; }
  tp.theirs = r.result.profile; tp.want = { cards: {}, slabs: new Set() };
  drawTradeModal();
}
function pickerHTML(side, collection, slabs) {
  const sel = tp[side];
  const cards = Object.entries(collection || {}).filter(([id, q]) => q > 0 && cardOf(id)).sort(([a], [b]) => a.localeCompare(b));
  const cardRows = cards.map(([id, q]) => {
    const c = cardOf(id), n = sel.cards[id] || 0;
    return `<div class="pick-row ${n ? "on" : ""}"><span class="pick-name zoomable rarity-${c.rarity}" data-zoom-card="${id}">#${id} ${esc(c.name)} <small class="soc-muted">×${q}</small></span>
      <span class="pick-step"><button data-pick-dec="${side}:${id}">−</button><b>${n}</b><button data-pick-inc="${side}:${id}:${q}">+</button></span></div>`;
  }).join("");
  const slabRows = groupSlabs(slabs || []).map(gr => {
    const s = gr.first, c = cardOf(s.cardId); if (!c) return "";
    const n = gr.uids.filter(u => sel.slabs.has(u)).length;
    return `<div class="pick-row ${n ? "on" : ""}"><span class="pick-name zoomable rarity-${c.rarity}" data-zoom-card="${s.cardId}" data-zoom-grade="${s.grade}" data-zoom-bl="${s.isBlackLabel ? 1 : 0}">${s.isBlackLabel ? "BL " : ""}${gradeText(s.grade)} · #${s.cardId} ${esc(c.name)}${gr.uids.length > 1 ? ` <small class="soc-muted">×${gr.uids.length}</small>` : ""}</span>
      <span class="pick-step"><button data-pick-sdec="${side}:${gr.key}">−</button><b>${n}</b><button data-pick-sinc="${side}:${gr.key}">+</button></span></div>`;
  }).join("");
  return `<div class="pick-list">${cardRows || ""}${slabRows || ""}${!cardRows && !slabRows ? `<p class="soc-muted">Rien à proposer.</p>` : ""}</div>`;
}
function summaryCount(sel) { return Object.values(sel.cards).reduce((a, b) => a + b, 0) + sel.slabs.size; }
function drawTradeModal() {
  const mine = { collection: state.collection, slabs: state.gradedCards.map(g => ({ uid: g.uid, cardId: g.cardId, grade: g.grade, isBlackLabel: g.isBlackLabel })) };
  modalBody().innerHTML = `
    <h2>PROPOSER UN ÉCHANGE</h2>
    <div class="tp-who"><input id="tp-name" placeholder="Pseudo du joueur" value="${esc(tp.to)}" maxlength="24"><button class="btn-secondary soc-btn" data-tp-load>Charger</button></div>
    ${tp.theirs ? `
    <div class="tp-cols">
      <div><h4>Je donne (${summaryCount(tp.offer)})</h4>${pickerHTML("offer", mine.collection, mine.slabs)}</div>
      <div><h4>Je demande à ${esc(tp.theirs.username)} (${summaryCount(tp.want)})</h4>${pickerHTML("want", tp.theirs.collection, tp.theirs.slabs)}</div>
    </div>
    <p class="soc-muted">Tes cartes offertes sont mises de côté jusqu'à sa réponse. Si tu ne demandes rien, c'est un cadeau !</p>
    <button class="btn-primary" data-tp-send>ENVOYER LA PROPOSITION</button>` : `<p class="soc-muted">Entre le pseudo d'un joueur (profil public) puis clique sur « Charger » pour voir ses cartes.</p>`}`;
}
function modalInput(e) { if (e.target.id === "tp-name" && tp) tp.to = e.target.value; }
async function modalClick(e) {
  const t = e.target.closest("button"); if (!t) return;
  const d = t.dataset;
  if (tp) {
    if (t.hasAttribute("data-tp-load")) { loadTheirs(); return; }
    if (d.pickInc) { const [s, id, max] = d.pickInc.split(":"); tp[s].cards[id] = Math.min(Number(max), (tp[s].cards[id] || 0) + 1); drawTradeModal(); return; }
    if (d.pickDec) { const [s, id] = d.pickDec.split(":"); const n = (tp[s].cards[id] || 0) - 1; if (n > 0) tp[s].cards[id] = n; else delete tp[s].cards[id]; drawTradeModal(); return; }
    if (d.pickSinc || d.pickSdec) {
      const [side, key] = (d.pickSinc || d.pickSdec).split(":");
      const gr = groupSlabs(slabListFor(side)).find(x => x.key === key);
      if (gr) {
        if (d.pickSinc) { const u = gr.uids.find(x => !tp[side].slabs.has(x)); if (u) tp[side].slabs.add(u); }
        else { const u = gr.uids.slice().reverse().find(x => tp[side].slabs.has(x)); if (u) tp[side].slabs.delete(u); }
      }
      drawTradeModal(); return;
    }
    if (d.pickSlab) { const [s, uid] = d.pickSlab.split(":"); tp[s].slabs.has(uid) ? tp[s].slabs.delete(uid) : tp[s].slabs.add(uid); drawTradeModal(); return; }
    if (t.hasAttribute("data-tp-send")) {
      const pack = x => ({ cards: x.cards, slabs: [...x.slabs] });
      const r = await api("trade_propose", { to: tp.theirs.username, offer: pack(tp.offer), want: pack(tp.want) });
      if (r.ok) { showToast("📨 Proposition envoyée !"); closeSocModal(); tradeSub = "trades"; goTab("trade"); renderTrade(); }
      return;
    }
  }
  if (d.sellCard) { sellCard(d.sellCard); return; }
  if (d.sellSlab) { sellSlab(d.sellSlab); return; }
}

/* ---------- Fenêtre : vendre au marché ---------- */
function openSellModal() {
  ensureModal(); tp = null;
  tradeModal.classList.remove("hidden");
  const cards = Object.entries(state.collection).filter(([id, q]) => q > 0 && cardOf(id)).sort(([a], [b]) => a.localeCompare(b));
  const priceOf = c => c.handmade ? 1000 : MARKET_PRICE[c.rarity];
  modalBody().innerHTML = `
    <h2>VENDRE AU MARCHÉ</h2>
    <h4>Cartes normales <small class="soc-muted">(prix fixe, 1 exemplaire par clic)</small></h4>
    <div class="pick-list">${cards.map(([id, q]) => { const c = cardOf(id); return `<div class="pick-row"><span class="pick-name zoomable rarity-${c.rarity}" data-zoom-card="${id}">#${id} ${esc(c.name)} <small class="soc-muted">×${q}</small></span>
      <button class="btn-secondary soc-btn" data-sell-card="${id}">Vendre 🪙 ${priceOf(c)}</button></div>`; }).join("") || `<p class="soc-muted">Aucune carte.</p>`}</div>
    <h4>Cartes gradées <small class="soc-muted">(tu fixes le prix : 20 à 100 000 🪙)</small></h4>
    <div class="pick-list">${groupSlabs(state.gradedCards).map(gr => { const g = gr.first, c = cardOf(g.cardId); return c ? `<div class="pick-row"><span class="pick-name zoomable rarity-${c.rarity}" data-zoom-card="${g.cardId}" data-zoom-grade="${g.grade}" data-zoom-bl="${g.isBlackLabel ? 1 : 0}" data-zoom-sub='${esc(JSON.stringify(g.subgrades || null))}'>${g.isBlackLabel ? "BL " : ""}${gradeText(g.grade)} · #${g.cardId} ${esc(c.name)}${gr.uids.length > 1 ? ` <small class="soc-muted">×${gr.uids.length}</small>` : ""}</span>
      <span class="pick-step"><input class="sell-price" id="price-${g.uid}" type="number" min="20" max="100000" placeholder="prix" style="width:90px"><button class="btn-secondary soc-btn" data-sell-slab="${g.uid}">Vendre 1</button></span></div>` : ""; }).join("") || `<p class="soc-muted">Aucune carte gradée.</p>`}</div>`;
}
async function sellCard(id) {
  const r = await api("market_list", { kind: "card", cardId: id, qty: 1 });
  if (r.ok) { showToast(`🏷️ Mise en vente à 🪙 ${r.result.price}`); openSellModal(); SOC.dirtyMarket = true; }
}
async function sellSlab(uid) {
  const price = Number(document.getElementById("price-" + uid).value);
  const r = await api("market_list", { kind: "slab", uid, price });
  if (r.ok) { showToast(`🏷️ Mise en vente à 🪙 ${r.result.price}`); openSellModal(); SOC.dirtyMarket = true; }
}
document.addEventListener("click", e => { if (e.target.closest("[data-close]") && tradeModal && SOC.dirtyMarket) { SOC.dirtyMarket = false; if (tradeSub) renderTrade(); } });

/* ====================== CLASSEMENT MENSUEL ====================== */
const _loadLeaderboard = loadLeaderboard;
loadLeaderboard = function () { _loadLeaderboard(); loadMonthly(); };
document.getElementById("btn-refresh-leaderboard").addEventListener("click", loadMonthly);
async function loadMonthly() {
  const box = document.getElementById("monthly-box");
  if (!serverMode()) { box.innerHTML = `<div class="monthly"><h3 class="soc-h">🏅 Classement du mois — cartes gradées</h3><p class="soc-muted">Connecte-toi pour voir et participer. Récompenses aux 10 premiers chaque mois !</p></div>`; return; }
  const r = await api("monthly_board", {}, { silent: true });
  if (!r.ok) { box.innerHTML = ""; return; }
  const { month, top, claim } = r.result;
  box.innerHTML = `<div class="monthly">
    <h3 class="soc-h">🏅 Classement du mois (${month}) — cartes gradées</h3>
    <p class="soc-muted">Récompenses fin de mois : 🥇 🪙500 · 💎150 + titre exclusif · 🥈 🪙300 · 💎100 · 🥉 🪙200 · 💎60 · Top 10 : 🪙100 · 💎25</p>
    ${claim ? `<div class="monthly-claim">🎉 Tu as terminé <b>#${claim.rank}</b> en ${claim.month} (${claim.graded} gradées) ! <button class="btn-primary soc-btn" id="btn-claim-monthly">RÉCUPÉRER ${money(claim.coins, claim.gems)}</button></div>` : ""}
    ${top.length ? `<ol class="monthly-list">${top.map(x => `<li><span>${x.rank <= 3 ? ["🥇", "🥈", "🥉"][x.rank - 1] : "#" + x.rank}</span><a class="lb-name" href="#u=${encodeURIComponent(x.username)}">${esc(x.username)}</a>${x.title ? `<small class="lb-title">${esc(x.title)}</small>` : ""}<b>${x.graded}</b></li>`).join("")}</ol>` : `<p class="soc-muted">Personne n'a encore gradé de carte ce mois-ci : sois le premier !</p>`}
  </div>`;
}
document.getElementById("monthly-box").addEventListener("click", async e => {
  if (e.target.id !== "btn-claim-monthly") return;
  const r = await api("claim_monthly", {});
  if (r.ok) { showToast(`🏅 Récompense du mois : ${money(r.result.coins, r.result.gems)}${r.result.champ ? " + titre de champion !" : ""}`); loadLeaderboard(); }
});

// Lien de profil dans l'URL au chargement (visiteurs non connectés compris)
if (location.hash.startsWith("#u=")) setTimeout(() => { if (!currentUser) openProfileFromHash(); }, 300);


/* ====================== ZOOM SUR UNE CARTE ====================== */
(function () {
  const box = document.createElement("div");
  box.id = "zoom-modal"; box.className = "modal hidden";
  box.innerHTML = `<button class="modal-x" data-zclose aria-label="Fermer">✕</button><div id="zoom-body" class="zoom-body"></div>`;
  document.body.appendChild(box);
  const close = () => box.classList.add("hidden");
  box.addEventListener("click", e => { if (!e.target.closest("#zoom-body > *")) close(); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
  document.addEventListener("click", e => {
    const t = e.target.closest("[data-zoom-card]");
    if (!t || box.contains(t)) return;
    const c = cardOf(t.dataset.zoomCard); if (!c) return;
    let html;
    if (t.dataset.zoomGrade) {
      const grade = Number(t.dataset.zoomGrade);
      let sub = null; try { sub = JSON.parse(t.dataset.zoomSub || "null"); } catch (_) {}
      sub = sub || { centering: grade, corners: grade, edges: grade, surface: grade };
      html = renderSlabHTML({ cardId: c.id, grade, isBlackLabel: t.dataset.zoomBl === "1", uid: "TCG ISEKAZ", subgrades: sub });
    } else html = renderCardHTML(c);
    document.getElementById("zoom-body").innerHTML = html;
    box.classList.remove("hidden");
  });
})();
