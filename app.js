const SAVE_KEY = "tcg_studio_save_v1";
const FREE_PACK_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes entre chaque booster gratuit
const PACK_COST = 150;
const ISEKAZ_COST = 50;               // prix du booster Isekaz en diamants
const ISEKAZ_CARDS = 10;              // 9 cartes des éditions classiques + 1 carte exclusive
const ISEKAZ_HANDMADE_CHANCE = 0.03;  // chance, par booster, que la carte exclusive soit une « faite main »
const DAILY_GEMS = 10;                // diamants du bonus quotidien
const DAILY_BASE = 100;       // bonus quotidien de base
const DAILY_STREAK_STEP = 25; // +25 par jour consécutif
const DAILY_STREAK_MAX = 6;   // plafonné à +150 (jour 7 et suivants = 250)
const DISCOVERY_BONUS = { C: 5, UC: 10, R: 25, UR: 60, SEC: 150 }; // 1re fois qu'on obtient une carte
const DISCOVERY_GEMS = { UR: 5, SEC: 15 };  // diamants offerts à la 1re découverte d'une UR / secrète
const ISEKAZ_DISCOVERY_GEMS = 5;            // en plus pour toute carte de la série Isekaz
const discoveryGemsFor = c => (DISCOVERY_GEMS[c.rarity] || 0) + (c.edition === "E4" ? ISEKAZ_DISCOVERY_GEMS : 0);

/* --- HORLOGE & JOUR (fuseau de Paris, aligné sur le serveur) --- */
let clockSkew = 0;                       // décalage entre l'horloge du serveur et celle de l'appareil
const nowMs = () => Date.now() + clockSkew;
const PARIS_DAY = new Intl.DateTimeFormat("fr-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" });
function todayKey(offset = 0) { return PARIS_DAY.format(new Date(nowMs() + offset * 86400000)); }

/* --- MODE SERVEUR : connecté + synchronisé = toutes les règles sont appliquées par la fonction "game" --- */
function serverMode() { return !!currentUser && syncedFor === currentUser.id; }
function blocked() {                    // connecté mais pas encore synchronisé : on attend
  if (currentUser && !serverMode()) { showToast("☁️ Synchronisation en cours, un instant…"); return true; }
  return false;
}
// JSON of the last server state applied. Must be reset whenever `state` is replaced by something else (sign-out).
let lastServerState = null;
function applyServer(r) {
  if (!r || !r.state) return;
  if (r.now) clockSkew = r.now - Date.now();
  let imagesChanged = false;
  for (const id in r.images || {}) {
    if (CARD_IMAGES[id] !== r.images[id]) { CARD_IMAGES[id] = r.images[id]; imagesChanged = true; }
  }
  // The 60 s poll and every read-only call return the state we already show: skip redrawing every grid and
  // rewriting localStorage for nothing
  const serialized = JSON.stringify(r.state);
  if (serialized !== lastServerState || imagesChanged) {
    lastServerState = serialized;
    const edition = state.edition;
    state = migrateState(r.state);
    if (EDITIONS[edition]) state.edition = edition;   // l'édition affichée reste un choix local
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (_) {}
    updateUI();
  } else {
    updateDailyButton();   // midnight can pass without the state changing
  }
  if (r.completeGems > 0) setTimeout(() => showToast(`💎 Carte complète : +💎 ${r.completeGems}`), 400);
  if (typeof socialOnServer === "function") socialOnServer(r);
}
let apiChain = Promise.resolve();       // les appels partent un par un (pas de double clic qui double un gain)
function api(action, params = {}, opts = {}) {
  const run = async () => {
    try {
      const { data, error } = await sb.functions.invoke("game", { body: { action, ...params } });
      if (error || !data) {
        if (!opts.silent) showToast("❌ Serveur indisponible, réessaie dans un instant.");
        return { ok: false, error: "network" };
      }
      if (data.state && !knowsCards(data.state)) await loadCatalog();   // a card created since this page loaded
      applyServer(data);
      if (!data.ok && data.message && !opts.silent) showToast("❌ " + data.message);
      return data;
    } catch (e) {
      console.error(e);
      if (!opts.silent) showToast("❌ Serveur indisponible, réessaie dans un instant.");
      return { ok: false, error: "network" };
    }
  };
  const p = apiChain.then(run, run);
  apiChain = p.catch(() => {});
  return p;
}
function dailyAvailable() { return state.lastDaily !== todayKey(); }
function nextDailyStreak() { return state.lastDaily === todayKey(-1) ? (state.dailyStreak || 0) + 1 : 1; }
function dailyReward(streak) { return DAILY_BASE + DAILY_STREAK_STEP * Math.min(streak - 1, DAILY_STREAK_MAX); }
async function claimDaily() {
  if (blocked()) return;
  if (serverMode()) {
    const r = await api("claim_daily");
    if (r.ok) showToast(`🎁 Bonus quotidien : +🪙 ${r.result.gain} +💎 ${r.result.gems} (série de ${r.result.streak} jour${r.result.streak > 1 ? "s" : ""})`);
    return;
  }
  if (!dailyAvailable()) return showToast("⏳ Bonus déjà récupéré aujourd'hui, reviens demain !");
  const streak = nextDailyStreak();
  const gain = dailyReward(streak);
  state.coins += gain;
  state.gems += DAILY_GEMS;
  state.lastDaily = todayKey();
  state.dailyStreak = streak;
  saveState();
  showToast(`🎁 Bonus quotidien : +🪙 ${gain} +💎 ${DAILY_GEMS} (série de ${streak} jour${streak > 1 ? "s" : ""})`);
}
function updateDailyButton() {
  const available = dailyAvailable();
  document.querySelectorAll("[data-daily]").forEach(btn => {
    btn.disabled = !available;
    btn.textContent = available
      ? `🎁 BONUS QUOTIDIEN • 🪙 ${dailyReward(nextDailyStreak())} + 💎 ${DAILY_GEMS}`
      : `✅ BONUS RÉCUPÉRÉ • série ${state.dailyStreak || 1} j • demain 🪙 ${dailyReward((state.dailyStreak || 1) + 1)} + 💎 ${DAILY_GEMS}`;
  });
}
const SKIP_COST = 25;

// --- GRADATION : coût selon la rareté de la carte ---
const GRADE_COSTS = { C: 20, UC: 35, R: 60, UR: 120, SEC: 250 };

// Chaque carte existe en 12 versions : la carte normale + 11 notes
const GRADES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 9.5, 10];
const TOTAL_VERSIONS = GRADES.length + 1;
// Probabilité (en %) d'obtenir chaque note : le total fait 100
const GRADE_WEIGHTS = { 1: 4, 2: 5, 3: 7, 4: 9, 5: 12, 6: 14, 7: 14, 8: 12, 9: 10, 9.5: 8, 10: 5 };
const GRADE_LABELS = { 10: "GEM MINT", 9.5: "MINT", 9: "MINT", 8: "NM-MT", 7: "NM", 6: "EX-MT", 5: "EX", 4: "VG-EX", 3: "VG", 2: "GOOD", 1: "POOR" };

// --- SCORE & NIVEAU (identique au calcul fait côté base de données) ---
const RARITY_POINTS = { C: 1, UC: 2, R: 5, UR: 12, SEC: 30 };
const PAIR_POINTS = 2;        // par combinaison carte + note différente
const COMPLETE_BONUS = 20;    // par carte complète (normale + 11 notes)

const SLAB_DISPLAY_LIMIT = 60; // nombre de cartes gradées affichées dans la vitrine

// Valeur de recyclage d'une carte gradée = coût de gradation de sa rareté × ce coefficient (selon la note)
const GRADE_RECYCLE_FACTOR = { 1: 0.15, 2: 0.2, 3: 0.25, 4: 0.3, 5: 0.35, 6: 0.4, 7: 0.45, 8: 0.5, 9: 0.6, 9.5: 0.7, 10: 0.9 };

/* --- CATALOGUE : les cartes viennent de la base (vue card_catalog, voir loadCatalog) ; cards.js n'est que la copie affichée tant que la requête n'a pas abouti --- */
const CATALOG_KEY = "tcg_catalog_v1";
// Les noms, emojis et dégradés finissent dans du HTML : tout ce qui ressemble à du balisage est refusé (le serveur le refuse déjà)
const SAFE_CARD_TEXT = /^[^<>"`\\]*$/;
const SAFE_CARD_BG = /^linear-gradient\(135deg, #[0-9a-f]{6}, #[0-9a-f]{6}\)$/i;
const isSafeCard = c => !!c && /^\d{3}$/.test(c.id) && !!RARITY_CONFIG[c.rarity] && !!EDITIONS[c.edition]
  && SAFE_CARD_TEXT.test(c.name) && SAFE_CARD_TEXT.test(c.emoji) && SAFE_CARD_BG.test(c.bg);
const cardFromRow = c => ({
  id: c.id, name: c.name, rarity: c.rarity, emoji: c.emoji, bg: c.bg, edition: c.edition,
  ...(c.series ? { series: c.series } : {}), ...(c.handmade ? { handmade: true } : {}),
});
// Le dernier catalogue reçu remplace la copie de cards.js dès le départ : une sauvegarde faite depuis peut contenir une carte créée
// après l'écriture de cards.js, et la page ne doit pas échouer à l'afficher
try {
  const received = JSON.parse(localStorage.getItem(CATALOG_KEY) || "null");
  if (Array.isArray(received) && received.length && received.every(isSafeCard)) CARD_DATABASE.splice(0, CARD_DATABASE.length, ...received);
} catch (_) {}

const CARD_BY_ID = Object.fromEntries(CARD_DATABASE.map(c => [c.id, c]));

// Fiche carte (agrandissement) : carte ouverte et version affichée
let detailCardId = null;
let detailVersion = "normal";

let state = loadState();

function loadState() {
  const saved = localStorage.getItem(SAVE_KEY);
  if (saved) return migrateState(JSON.parse(saved));
  return newGuestState();
}
function newGuestState() {
  return {
    coins: 600,
    gems: 100,
    packs: 2,
    edition: "E1",
    nextFreePackAt: Date.now() + FREE_PACK_INTERVAL_MS,
    collection: {}, // { "001": 3, ... }
    gradedCards: [] // [{ uid, cardId, grade, subgrades, isBlackLabel }]
  };
}

// Met à niveau les anciennes sauvegardes (édition, notes 8.5 supprimées)
function migrateState(s) {
  if (!s.edition) s.edition = "E1";
  s.collection = s.collection || {};
  s.gradedCards = s.gradedCards || [];
  s.gradedCards.forEach(g => {
    if (!GRADES.includes(g.grade)) g.grade = Math.max(1, Math.floor(g.grade));
  });
  // Une carte que le catalogue ne connaît pas (supprimée depuis, ou catalogue pas encore reçu) ne peut pas être dessinée. Elle est mise
  // de côté dans la sauvegarde, pas perdue (celle d'un invité est son seul exemplaire) : elle revient dès que le catalogue la connaît.
  const aside = s.unknownCards || { collection: {}, gradedCards: [] };
  for (const [id, quantity] of Object.entries(aside.collection)) {
    if (CARD_BY_ID[id]) { s.collection[id] = (s.collection[id] || 0) + quantity; delete aside.collection[id]; }
  }
  for (const id of Object.keys(s.collection)) {
    if (!CARD_BY_ID[id]) { aside.collection[id] = (aside.collection[id] || 0) + s.collection[id]; delete s.collection[id]; }
  }
  const slabs = [...s.gradedCards, ...aside.gradedCards];
  s.gradedCards = slabs.filter(g => CARD_BY_ID[g.cardId]);
  aside.gradedCards = slabs.filter(g => !CARD_BY_ID[g.cardId]);
  if (Object.keys(aside.collection).length || aside.gradedCards.length) s.unknownCards = aside;
  else delete s.unknownCards;
  return s;
}

function saveState() {
  if (!currentUser && typeof awardCompleteGems === "function") awardCompleteGems();   // mode invité uniquement
  localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  updateUI();
}

function showToast(msg) {
  const toast = document.getElementById("toast");
  toast.textContent = msg;
  toast.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => toast.classList.add("hidden"), 3000);
}

/* --- NAVIGATION ---
   Une route = un écran. `group` : l'entrée du menu principal ; `section` : l'élément #tab-… à afficher (l'id de la route par défaut) ;
   `label` : le nom dans le sous-menu (sans label, l'écran n'y apparaît pas). L'adresse suit la route (#/collection). */
const ROUTES = {
  home:         { group: "home" },
  play:         { group: "play", label: "Duel" },
  duel:         { group: "play" },
  games:        { group: "play", label: "Mini-jeux" },
  collection:   { group: "collection", label: "Mes cartes" },
  boosters:     { group: "collection", label: "Ouvrir un booster" },
  grading:      { group: "collection", label: "Gradation" },
  market:       { group: "collection", label: "Recyclage" },
  rarities:     { group: "collection", label: "Raretés" },
  quests:       { group: "quests", label: "Quêtes" },
  achievements: { group: "quests", label: "Succès", section: "quests" },
  bonus:        { group: "quests", label: "Bonus et missions" },
  trade:        { group: "trade", label: "Marché public" },
  trades:       { group: "trade", label: "Échanges", section: "trade" },
  shop:         { group: "shop", label: "Boosters" },
  cosmetics:    { group: "shop", label: "Cosmétiques" },
  news:         { group: "news" },
  leaderboard:  { group: "leaderboard", label: "Cartes" },
  fights:       { group: "leaderboard", label: "Combats" },
  settings:     { group: "settings", label: "Paramètres" },
  profile:      { group: "settings", label: "Mon profil" },
  cgu:          { group: "cgu" },
  admin:        { group: "admin" },
};
let currentRoute = "home";

function renderSubnav() {
  const group = ROUTES[currentRoute].group;
  const items = Object.entries(ROUTES).filter(([, r]) => r.group === group && r.label);
  document.getElementById("subnav").innerHTML = items.length < 2 ? "" : items.map(([id, r]) =>
    `<button class="subnav-btn ${id === currentRoute || (id === "play" && currentRoute === "duel") ? "active" : ""}" data-go="${id}">${r.label}</button>`).join("");
  const active = document.querySelector("#subnav .active");
  if (active) active.parentNode.scrollLeft = active.offsetLeft - 40;   // téléphone : le sous-menu défile, l'entrée active reste visible
}

function closeMenus() {
  document.getElementById("user-menu").classList.add("hidden");
  document.getElementById("btn-user").setAttribute("aria-expanded", "false");
  document.querySelector(".navbar").classList.remove("menu-open");
  document.getElementById("btn-burger").setAttribute("aria-expanded", "false");
}

// Ce que chaque écran doit charger ou redessiner quand il s'affiche (aussi rappelé après une connexion ou une déconnexion)
function routeShown() {
  if (currentRoute === "leaderboard") loadLeaderboard();
  if (currentRoute === "games") renderGames();
  socialTabShown(currentRoute);
  adminTabShown(currentRoute);
  homeTabShown(currentRoute);
  duelTabShown(currentRoute);
}

function goTab(id, { keepAddress = false } = {}) {
  const route = ROUTES[id];
  if (!route) return;
  currentRoute = id;
  document.querySelectorAll(".tab-section").forEach(s => s.classList.toggle("active", s.id === `tab-${route.section || id}`));
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.group === route.group));
  document.body.dataset.route = id;
  if (!keepAddress) history.pushState(null, "", id === "home" ? location.pathname + location.search : `#/${id}`);
  closeMenus();
  renderSubnav();
  updateUI();
  routeShown();
  window.scrollTo({ top: 0, behavior: "instant" });
}

// Adresse → écran (chargement, boutons Précédent / Suivant). Un lien de profil (#u=…) est traité par social.js,
// et tout autre fragment (retour de connexion Discord) n'est pas à nous.
function routeFromAddress() {
  const m = /^#\/([a-z]+)$/.exec(location.hash);
  if (!m && location.hash) return;
  let id = m && ROUTES[m[1]] ? m[1] : "home";
  if (id === "admin" && !adminIsAdmin()) id = "home";
  if (id !== currentRoute) goTab(id, { keepAddress: true });
}
window.addEventListener("popstate", routeFromAddress);

document.addEventListener("click", e => {
  const go = e.target.closest("[data-go]");
  if (go) return goTab(go.dataset.go);
  if (e.target.closest("#btn-user")) {
    const open = document.getElementById("user-menu").classList.toggle("hidden");
    document.getElementById("btn-user").setAttribute("aria-expanded", String(!open));
  } else if (e.target.closest("#btn-burger")) {
    const open = document.querySelector(".navbar").classList.toggle("menu-open");
    document.getElementById("btn-burger").setAttribute("aria-expanded", String(open));
  } else if (!e.target.closest("#user-menu, #main-nav")) closeMenus();
});
document.addEventListener("keydown", e => { if (e.key === "Escape") closeMenus(); });

/* --- TIMER BOOSTER GRATUIT --- */
let timerCalledAt = 0;
setInterval(() => {
  const now = nowMs();
  if (now >= state.nextFreePackAt) {
    if (serverMode()) {
      if (Date.now() - timerCalledAt > 5000) {
        timerCalledAt = Date.now();
        api("free_pack", {}, { silent: true }).then(r => { if (r.ok && r.result && r.result.granted) showToast("🎁 Un booster gratuit vient d'arriver !"); });
      }
    } else if (!currentUser) {
      state.packs += 1;
      state.nextFreePackAt = now + FREE_PACK_INTERVAL_MS;
      saveState();
      showToast("🎁 Un booster gratuit vient d'arriver !");
    }
  }
  const remaining = Math.max(0, state.nextFreePackAt - now);
  const pct = 100 - (remaining / FREE_PACK_INTERVAL_MS) * 100;
  document.querySelectorAll("[data-timer]").forEach(el => { el.textContent = formatDuration(remaining); });
  document.getElementById("timer-progress").style.width = `${pct}%`;
}, 1000);

function formatDuration(ms) {
  const totalSec = Math.floor(ms / 1000);
  const h = String(Math.floor(totalSec / 3600)).padStart(2, "0");
  const m = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
  const s = String(totalSec % 60).padStart(2, "0");
  return `${h}:${m}:${s}`;
}

/* --- TIRAGE ET OUVERTURE DE BOOSTER (1 PAR 1) --- */
function rollCard(minRarity = null, edition = state.edition) {
  // "ALL" = les éditions classiques (l'édition spéciale Isekaz n'est jamais tirée ici)
  let pool = CARD_DATABASE.filter(c => edition === "ALL" ? !EDITIONS[c.edition].special : c.edition === edition);
  if (minRarity) pool = pool.filter(c => ["R", "UR", "SEC"].includes(c.rarity));

  const weighted = pool.map(card => ({ card, weight: EDITIONS[card.edition].weights?.[card.rarity] ?? RARITY_CONFIG[card.rarity].weight }));
  const totalWeight = weighted.reduce((acc, item) => acc + item.weight, 0);
  let rnd = Math.random() * totalWeight;
  for (const item of weighted) {
    if (rnd < item.weight) return item.card;
    rnd -= item.weight;
  }
  return pool[0];
}

// Carte exclusive du booster Isekaz : 3 % de « faite main », sinon l'une des 10 cartes de la série
function rollIsekazExclusive() {
  const series = CARD_DATABASE.filter(c => c.edition === "E4");
  const handmade = series.filter(c => c.handmade);
  const regular = series.filter(c => !c.handmade);
  const pool = (Math.random() < ISEKAZ_HANDMADE_CHANCE && handmade.length) ? handmade : regular;
  return pool[Math.floor(Math.random() * pool.length)];
}

function playRareEffect(slot, rarity) {
  const colors = { R: "#38bdf8", UR: "#c084fc", SEC: "#facc15" };
  const counts = { R: 12, UR: 22, SEC: 36 };
  const color = colors[rarity];

  const burst = document.createElement("div");
  burst.className = "reveal-burst";
  burst.style.setProperty("--c", color);

  for (let i = 0; i < counts[rarity]; i++) {
    const p = document.createElement("span");
    p.className = "reveal-particle";
    const angle = (Math.PI * 2 * i) / counts[rarity] + Math.random() * 0.4;
    const dist = 90 + Math.random() * 110;
    p.style.setProperty("--dx", `${Math.cos(angle) * dist}px`);
    p.style.setProperty("--dy", `${Math.sin(angle) * dist}px`);
    p.style.animationDelay = `${Math.random() * 0.1}s`;
    burst.appendChild(p);
  }

  slot.classList.add("bursting");
  slot.appendChild(burst);
  setTimeout(() => {
    burst.remove();
    slot.classList.remove("bursting");
  }, 1200);

  if (rarity === "UR" || rarity === "SEC") {
    const flash = document.createElement("div");
    flash.className = "screen-flash";
    flash.style.setProperty("--c", color);
    document.body.appendChild(flash);
    setTimeout(() => flash.remove(), 700);
  }

  if (rarity === "SEC") {
    const content = slot.closest(".modal-content");
    content.classList.remove("shake");
    void content.offsetWidth; // relance l'animation
    content.classList.add("shake");
  }
}

// Affiche dans `stage` une copie du sachet `src` à déchirer en suivant la ligne pointillée, puis appelle `onOpen`
const TEAR_HINT = "Trace la ligne pointillée de gauche à droite avec ta souris ou ton doigt.";
function tearPack(stage, src, onOpen) {
  const TOP = 14; // position de la ligne de coupe (% de la hauteur)
  const clone = cls => {
    const c = src.cloneNode(true);
    c.removeAttribute("id");
    c.className = `${src.className} tear-clone ${cls}`;
    c.style.cssText = src.style.cssText;
    c.querySelectorAll(".booster-counter").forEach(n => n.remove());
    return c.outerHTML;
  };
  stage.innerHTML = `
    <div class="tear-stage">
      <div class="tear-pack" tabindex="0" role="button" aria-label="Déchirer le booster (Entrée pour ouvrir)" style="--top:${TOP}%">
        ${clone("tear-bottom")}
        <div class="tear-glow"></div>
        <div class="tear-topwrap">${clone("tear-attached")}${clone("tear-torn")}</div>
        <div class="tear-line"></div>
        <div class="tear-dot">✂</div>
      </div>
      <button class="btn-secondary" id="btn-skip-tear">OUVRIR DIRECTEMENT</button>
    </div>`;
  const pack = stage.querySelector(".tear-pack");
  const attached = pack.querySelector(".tear-attached");
  const torn = pack.querySelector(".tear-torn");
  const glow = pack.querySelector(".tear-glow");
  const dot = pack.querySelector(".tear-dot");
  let progress = 0, dragging = false, finished = false;

  const paint = () => {
    const x = (progress * 100).toFixed(1);
    attached.style.clipPath = `inset(0 0 ${100 - TOP}% ${x}%)`;
    torn.style.clipPath = `inset(0 ${100 - x}% ${100 - TOP}% 0)`;
    torn.style.transformOrigin = `${x}% ${TOP}%`;
    glow.style.transform = `scaleX(${progress})`;
    dot.style.left = `${x}%`;
    pack.classList.toggle("started", progress > 0.02);
  };
  const finish = () => {
    if (finished) return;
    finished = true;
    progress = 1; paint();
    pack.classList.add("done");
    setTimeout(onOpen, 600);
  };
  const move = e => {
    const r = pack.getBoundingClientRect();
    const fx = (e.clientX - r.left) / r.width;
    const fy = (e.clientY - r.top) / r.height;
    // Il faut rester près de la ligne de coupe et ne pas « sauter » trop loin
    if (Math.abs(fy - TOP / 100) < 0.16 && fx <= progress + 0.3) {
      if (fx > progress) { progress = Math.min(1, fx); paint(); }
      if (progress >= 0.96) finish();
    }
  };
  pack.addEventListener("pointerdown", e => {
    if (finished) return;
    dragging = true;
    try { pack.setPointerCapture(e.pointerId); } catch (_) {}
    move(e);
    e.preventDefault();
  });
  pack.addEventListener("pointermove", e => { if (dragging && !finished) move(e); });
  const stop = () => { dragging = false; };
  pack.addEventListener("pointerup", stop);
  pack.addEventListener("pointercancel", stop);
  pack.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); finish(); } });
  stage.querySelector("#btn-skip-tear").addEventListener("click", finish);
  paint();
}

// Charge et décode une image à l'avance : résolu quand elle peut s'afficher d'un coup (ou après 1,5 s, pour ne jamais bloquer)
function readyImage(src) {
  const img = new Image();
  img.src = src;
  return Promise.race([img.decode().catch(() => {}), new Promise(res => setTimeout(res, 1500))]).then(() => img);
}

let isOpeningPack = false;

// Combien de boosters l'édition choisie peut-on ouvrir : déjà en stock, ou en achetant avec les pièces / diamants
function packsReady() { return state.edition === "E4" ? Math.floor(state.gems / ISEKAZ_COST) : state.packs; }
function packsAffordable() { return state.edition === "E4" ? Math.floor(state.gems / ISEKAZ_COST) : state.packs + Math.floor(state.coins / PACK_COST); }

async function openPack(count = 1, autoBuy = false) {
  if (isOpeningPack || blocked()) return;
  count = Math.min(10, Math.max(1, Math.floor(Number(count)) || 1));
  const isIsekaz = state.edition === "E4";
  if (isIsekaz) {
    if (state.gems < ISEKAZ_COST * count) return showToast(`❌ Il faut 💎 ${ISEKAZ_COST * count} pour ouvrir ${count > 1 ? count + " boosters Isekaz" : "un booster Isekaz"}.`);
  } else if (state.packs < count && !(autoBuy && packsAffordable() >= count)) {
    showToast(state.packs <= 0 && count === 1 ? "❌ Aucun booster disponible ! Achètes-en un ou attends le timer." : `❌ Il te faut ${count} boosters (tu en as ${state.packs}).`);
    return;
  }

  isOpeningPack = true;
  let pulled = [], discovery = 0, discoveryGems = 0;
  let request = null;     // réponse du serveur : on déchire le sachet pendant qu'elle arrive
  const bonusById = {};   // bonus de 1re découverte par carte
  if (serverMode()) {
    // Le tirage est fait par le serveur ; le navigateur n'affiche que le résultat
    request = api("open_pack", { edition: state.edition, count, autoBuy });
  } else {
    for (let n = 0; n < count; n++) {
      if (isIsekaz) {
        state.gems -= ISEKAZ_COST;
        // 9 cartes tirées dans les éditions classiques + 1 carte exclusive Isekaz en dernière position
        for (let i = 0; i < ISEKAZ_CARDS - 1; i++) pulled.push(rollCard(null, "ALL"));
        pulled.push(rollIsekazExclusive());
      } else {
        if (state.packs <= 0) { state.coins -= PACK_COST; state.packs += 1; }   // achat automatique du booster manquant
        state.packs -= 1;
        // 4 cartes aléatoires + 1 carte garantie Rare minimum en dernière position
        pulled.push(rollCard(), rollCard(), rollCard(), rollCard(), rollCard("R"));
      }
    }
  }
  if (!serverMode()) {
    pulled.forEach(c => {
      if (!state.collection[c.id] && !state.gradedCards.some(g => g.cardId === c.id)) {
        const b = { id: c.id, coins: DISCOVERY_BONUS[c.rarity] || 0, gems: discoveryGemsFor(c) };
        discovery += b.coins; discoveryGems += b.gems; bonusById[c.id] = b;
      }
      state.collection[c.id] = (state.collection[c.id] || 0) + 1;
    });
    state.coins += discovery; state.gems += discoveryGems;
    saveState();
  }
  const bonusText = b => `+🪙 ${b.coins}${b.gems ? ` +💎 ${b.gems}` : ""}`;
  const announceDiscoveries = () => {
    if (discovery > 0 || discoveryGems > 0) setTimeout(() => showToast(`🆕 Nouvelles cartes découvertes : ${bonusText({ coins: discovery, gems: discoveryGems })}`), 3500);
  };

  // Ouverture interactive : on déchire le booster à la main, puis les cartes se dévoilent une par une
  const modal = document.getElementById("pack-modal");
  const container = document.getElementById("opened-cards-container");
  const closeBtn = document.getElementById("btn-close-modal");
  const hint = modal.querySelector(".modal-hint");
  const title = modal.querySelector("h2");

  closeBtn.classList.add("hidden");
  let againBtn = document.getElementById("btn-open-again");
  if (!againBtn) {
    againBtn = document.createElement("button");
    againBtn.id = "btn-open-again";
    againBtn.className = "btn-secondary";
    closeBtn.parentNode.insertBefore(againBtn, closeBtn);
    againBtn.addEventListener("click", () => openPack(1, true));
  }
  againBtn.classList.add("hidden");
  // « Ouvrir un autre booster » : en stock, sinon acheté avec les pièces, ou payé en diamants pour Isekaz
  const showClose = () => {
    closeBtn.classList.remove("hidden");
    if (packsReady() >= 1) {
      againBtn.textContent = isIsekaz ? `OUVRIR UN AUTRE (💎 ${ISEKAZ_COST})` : `OUVRIR UN AUTRE (${state.packs} en stock)`;
      againBtn.classList.remove("hidden");
    } else if (packsAffordable() >= 1) {
      againBtn.textContent = `ACHETER ET OUVRIR (🪙 ${PACK_COST})`;
      againBtn.classList.remove("hidden");
    }
  };
  container.classList.add("hidden");
  container.innerHTML = "";
  const oldStage = document.getElementById("opening-stage");
  if (oldStage) oldStage.remove();
  const stage = document.createElement("div");
  stage.id = "opening-stage";
  container.parentNode.insertBefore(stage, container);

  let revealAllBtn = document.getElementById("btn-reveal-all");
  if (!revealAllBtn) {
    revealAllBtn = document.createElement("button");
    revealAllBtn.id = "btn-reveal-all";
    revealAllBtn.className = "btn-secondary";
    closeBtn.parentNode.insertBefore(revealAllBtn, closeBtn);
  }
  revealAllBtn.classList.add("hidden");

  // Plusieurs boosters : on les enchaîne un par un (déchirage + cartes), sans fermer la fenêtre
  const packSize = isIsekaz ? ISEKAZ_CARDS : 5;
  const packsList = [], imageReady = {};
  let packIdx = 0, cur = [];
  const multi = count > 1;
  const packTitle = base => multi ? `${base} • ${packIdx + 1}/${count}` : base;
  const dealCards = async () => {
    for (let i = 0; i < pulled.length; i += packSize) packsList.push(pulled.slice(i, i + packSize));
    cur = packsList[0];
    announceDiscoveries();
    // Prépare les illustrations booster par booster : celles du premier passent avant les autres
    for (const cards of packsList) {
      await Promise.all(cards.map(c => cardImage(c) && (imageReady[c.id] = imageReady[c.id] || readyImage(cardImage(c)))));
    }
  };
  const SUSPENSE = { R: 500, UR: 900, SEC: 1400 };
  // Le premier exemplaire d'une carte jamais obtenue porte l'étiquette « Nouveau » (`at` : sa place parmi toutes les cartes tirées)
  const isNew = at => !!bonusById[pulled[at].id] && pulled.indexOf(pulled[at]) === at;
  const slotHTML = (card, idx, at = idx) => `
    <div class="flip-slot" data-rarity="${card.rarity}" data-index="${idx}">
      <div class="flip-inner">
        <div class="flip-back">
          <div class="flip-back-emblem">✦</div>
          <div class="flip-back-label">Carte ${idx + 1}/${cur.length}</div>
        </div>
        <div class="flip-front">${renderCardHTML(card)}${isNew(at) ? `<span class="new-tag">Nouveau</span>` : ""}</div>
      </div>
    </div>`;

  /* ---------- Récapitulatif : toutes les cartes du booster ---------- */
  const showRecap = () => {
    stage.remove();
    title.textContent = multi ? `CONTENU DES ${packsList.length} BOOSTERS` : "CONTENU DU BOOSTER";
    hint.textContent = "Survole les cartes pour admirer les reflets holographiques !";
    revealAllBtn.classList.add("hidden");
    closeBtn.classList.add("hidden");
    container.classList.remove("hidden");
    container.innerHTML = pulled.map((c, i) => slotHTML(c, i)).join("");
    const slots = container.querySelectorAll(".flip-slot");
    const gap = Math.min(140, Math.floor(2400 / slots.length));
    slots.forEach((slot, i) => setTimeout(() => {
      slot.classList.add("flipped");
      if (i === slots.length - 1) setTimeout(showClose, 450);
    }, 250 + i * gap));
  };

  /* ---------- Phase 2 : les cartes une par une (dos à gauche, carte dévoilée à droite) ---------- */
  const startSequence = () => {
    title.textContent = packTitle("TON BOOSTER");
    hint.textContent = "Clique sur la carte de gauche pour la dévoiler !";
    stage.innerHTML = `
      <div class="seq-stage">
        <div class="seq-col seq-left">${slotHTML(cur[0], 0).replace('class="flip-slot"', 'class="flip-slot seq-slot"')}</div>
        <div class="seq-arrow">➜</div>
        <div class="seq-col seq-right"><div class="seq-placeholder">?</div></div>
      </div>
      <div class="seq-history"></div>`;
    const left = stage.querySelector(".seq-left .flip-slot");
    left.querySelector(".flip-front").remove();
    const right = stage.querySelector(".seq-right");
    const history = stage.querySelector(".seq-history");
    revealAllBtn.textContent = multi ? "TOUT RÉVÉLER (TOUS LES BOOSTERS)" : "TOUT RÉVÉLER";
    revealAllBtn.classList.remove("hidden");
    revealAllBtn.onclick = showRecap;

    const addThumb = card => {
      const t = document.createElement("div");
      t.className = "seq-thumb";
      t.dataset.rarity = card.rarity;
      t.title = card.name;
      if (cardImage(card)) t.style.backgroundImage = `url('${cardImage(card)}')`;
      else { t.style.background = card.bg; t.textContent = card.emoji; }
      history.appendChild(t);
    };

    let idx = 0, busy = false;
    const suspense = card => SUSPENSE[card.rarity] ? new Promise(res => setTimeout(res, SUSPENSE[card.rarity])) : null;
    const step = () => {
      if (busy || idx >= cur.length) return;
      busy = true;
      const card = cur[idx];
      const go = () => {
        left.classList.remove("charging");
        if (idx > 0) addThumb(cur[idx - 1]);
        const at = packIdx * packSize + idx;
        right.innerHTML = slotHTML(card, idx, at);
        const slot = right.querySelector(".flip-slot");
        slot.classList.add("seq-slot");
        requestAnimationFrame(() => requestAnimationFrame(() => {
          slot.classList.add("flipped");
          if (SUSPENSE[card.rarity]) playRareEffect(slot, card.rarity);
        }));
        const nb = isNew(at) && bonusById[card.id];
        const nbText = nb && (nb.coins || nb.gems) ? ` 🆕 Nouvelle carte ${bonusText(nb)}` : "";
        if (card.rarity === "SEC") showToast("🌟 CARTE SECRÈTE DÉBLOQUÉE !" + nbText);
        else if (card.rarity === "UR") showToast("🔥 ULTRA RARE !" + nbText);
        else if (nbText) showToast(nbText.trim());
        idx++;
        if (idx < cur.length) {
          left.dataset.rarity = cur[idx].rarity;
          left.querySelector(".flip-back-label").textContent = `Carte ${idx + 1}/${cur.length}`;
          left.style.animation = "none"; void left.offsetWidth; left.style.animation = "";
          hint.textContent = `Carte suivante : clique à gauche (${idx + 1}/${cur.length})`;
          busy = false;
        } else {
          left.classList.add("seq-done");
          hint.textContent = "Survole la carte pour admirer les reflets holographiques !";
          if (packIdx < packsList.length - 1) {
            // Booster suivant : on enchaîne directement
            const nextBtn = document.createElement("button");
            nextBtn.className = "btn-primary";
            nextBtn.id = "btn-next-pack";
            nextBtn.textContent = `BOOSTER SUIVANT (${packIdx + 2}/${packsList.length}) ➜`;
            nextBtn.addEventListener("click", () => { packIdx++; cur = packsList[packIdx]; startTear(); });
            stage.appendChild(nextBtn);
            nextBtn.focus();
          } else {
            revealAllBtn.textContent = multi ? "VOIR TOUTES LES CARTES DES BOOSTERS" : "VOIR TOUTES LES CARTES";
            showClose();
          }
          busy = false;
        }
      };
      if (SUSPENSE[card.rarity]) left.classList.add("charging");
      Promise.all([suspense(card), imageReady[card.id]]).then(go);   // jamais de carte retournée sans son illustration
    };
    left.addEventListener("click", step);
  };

  /* ---------- Phase 1 : déchirer le haut du booster en traçant la ligne pointillée ---------- */
  const startTear = () => {
    title.textContent = packTitle("DÉCHIRE LE BOOSTER");
    hint.textContent = TEAR_HINT;
    tearPack(stage, document.getElementById("booster-pack"), async () => {
      if (request) {
        hint.textContent = "Les cartes arrivent…";
        if (!await request) return;
      }
      if (stage.isConnected) startSequence();
    });
  };

  modal.classList.remove("hidden");
  startTear();
  if (request) {
    request = request.then(r => {
      isOpeningPack = false;
      if (!r.ok) { if (stage.isConnected) closePackModal(); return false; }
      pulled = r.result.cards.map(id => CARD_BY_ID[id]).filter(Boolean);
      discovery = r.result.discovery || 0;
      discoveryGems = r.result.discoveryGems || 0;
      (r.result.bonuses || []).forEach(b => { bonusById[b.id] = b; });
      dealCards();
      return true;
    });
  } else {
    isOpeningPack = false;
    dealCards();
  }
}

document.getElementById("btn-open-pack").addEventListener("click", () => openPack());
document.getElementById("booster-pack").addEventListener("click", () => openPack());
document.getElementById("multi-open").addEventListener("click", e => {
  const b = e.target.closest("[data-multi]");
  if (b) openPack(Number(b.dataset.multi), true);
});
function updateMultiButtons() {
  document.querySelectorAll("#multi-open [data-multi]").forEach(b => {
    const n = Number(b.dataset.multi);
    const cost = state.edition === "E4" ? `💎 ${ISEKAZ_COST * n}` : (state.packs >= n ? `${n} en stock` : `🪙 ${(n - state.packs) * PACK_COST} à acheter`);
    b.textContent = `OUVRIR ×${n} (${cost})`;
    b.disabled = packsAffordable() < n;
  });
}
function closePackModal() { document.getElementById("pack-modal").classList.add("hidden"); }
document.getElementById("btn-close-modal").addEventListener("click", closePackModal);
document.getElementById("btn-modal-x").addEventListener("click", closePackModal);
document.addEventListener("keydown", e => { if (e.key === "Escape") closePackModal(); });

async function buyPack() {
  if (blocked()) return;
  if (serverMode()) { const r = await api("buy_pack"); if (r.ok) showToast("🛒 +1 Booster ajouté à ton inventaire !"); return; }
  if (state.coins < PACK_COST) return showToast("❌ Pas assez de pièces !");
  state.coins -= PACK_COST;
  state.packs += 1;
  saveState();
  showToast("🛒 +1 Booster ajouté à ton inventaire !");
}
document.getElementById("btn-buy-pack").addEventListener("click", buyPack);

document.querySelectorAll("[data-daily]").forEach(b => b.addEventListener("click", claimDaily));
async function skipTimer() {
  if (blocked()) return;
  if (serverMode()) { const r = await api("skip_timer"); if (r.ok) showToast("⚡ Booster instantané récupéré !"); return; }
  if (state.gems < SKIP_COST) return showToast("❌ Pas assez de gemmes !");
  state.gems -= SKIP_COST;
  state.packs += 1;
  state.nextFreePackAt = Date.now() + FREE_PACK_INTERVAL_MS;
  saveState();
  showToast("⚡ Booster instantané récupéré !");
}
document.getElementById("btn-skip-timer").addEventListener("click", skipTimer);

/* --- SYSTÈME DE GRADATION --- */
function rollGrade() {
  let r = Math.random() * 100;
  for (const g of GRADES) {
    r -= GRADE_WEIGHTS[g];
    if (r < 0) return g;
  }
  return 10;
}

function getGradeCost(cardId) {
  const card = CARD_BY_ID[cardId];
  return card ? GRADE_COSTS[card.rarity] : 0;
}

function updateGradeButton() {
  const id = document.getElementById("grading-select").value;
  const cost = id ? getGradeCost(id) : 0;
  document.getElementById("btn-grade-card").textContent =
    cost ? `LANCER L'EXPERTISE (🪙 ${cost})` : "LANCER L'EXPERTISE";
}

document.getElementById("grading-select").addEventListener("change", updateGradeButton);

document.getElementById("btn-grade-card").addEventListener("click", async () => {
  if (blocked()) return;
  const cardId = document.getElementById("grading-select").value;
  if (!cardId || !state.collection[cardId]) return showToast("❌ Sélectionne une carte valide.");
  if (serverMode()) {
    const r = await api("grade", { cardId });
    if (r.ok) showGradeResult(r.result.slab, r.result.isNew, r.result.allGrades, r.result.hasNormal);
    return;
  }
  const cost = getGradeCost(cardId);
  if (state.coins < cost) return showToast(`❌ Il faut ${cost} pièces pour grader cette carte.`);

  const alreadyHad = new Set(state.gradedCards.filter(g => g.cardId === cardId).map(g => g.grade));

  state.coins -= cost;
  state.collection[cardId] -= 1;
  if (state.collection[cardId] <= 0) delete state.collection[cardId];

  const grade = rollGrade();
  const isBlackLabel = grade === 10 && Math.random() > 0.7;
  const bump = chance => Math.min(10, grade + (Math.random() < chance ? 0.5 : 0));
  const subgrades = {
    centering: isBlackLabel ? 10 : bump(0.5),
    corners:   isBlackLabel ? 10 : grade,
    edges:     isBlackLabel ? 10 : bump(0.4),
    surface:   isBlackLabel ? 10 : grade
  };

  const gradedObj = {
    uid: `SLAB-${Date.now().toString(36).slice(-4).toUpperCase()}${Math.floor(Math.random() * 1296).toString(36).toUpperCase().padStart(2, "0")}`,
    cardId,
    grade,
    subgrades,
    isBlackLabel
  };

  state.gradedCards.unshift(gradedObj);
  saveState();
  showGradeResult(gradedObj, !alreadyHad.has(grade), new Set([...alreadyHad, grade]).size === GRADES.length, (state.collection[cardId] || 0) > 0);
});

function showGradeResult(gradedObj, isNew, allGrades, hasNormal) {
  const grade = gradedObj.grade, isBlackLabel = gradedObj.isBlackLabel;
  document.getElementById("grading-result-zone").innerHTML = renderSlabHTML(gradedObj);
  if (allGrades && hasNormal) showToast("🏆 CARTE COMPLÈTE ! Cadre doré débloqué !");
  else if (allGrades) showToast("✅ 11/11 notes ! Il te faut encore un exemplaire normal pour compléter la carte.");
  else if (isBlackLabel) showToast("🌟 INCROYABLE ! BLACK LABEL 10 !");
  else if (isNew) showToast(`🆕 Nouvelle note : ${grade}/10 !`);
  else showToast(`Note ${grade}/10 déjà possédée pour cette carte.`);
}

/* --- RECYCLAGE --- */
async function recycleCard(cardId, count = 1, dupsOnly = false) {
  if (blocked()) return;
  if (serverMode()) {
    const r = await api("recycle", { kind: "normal", cardId, count, dupsOnly });
    if (r.ok) showToast(`♻️ +${r.result.gain} pièces récupérées !`);
    return;
  }
  const card = CARD_BY_ID[cardId];
  if (!card || (state.collection[cardId] || 0) < count) return;
  state.collection[cardId] -= count;
  if (state.collection[cardId] <= 0) delete state.collection[cardId];
  const gain = RARITY_CONFIG[card.rarity].recycleValue * count;
  state.coins += gain;
  saveState();
  showToast(`♻️ +${gain} pièces récupérées !`);
}

document.getElementById("btn-recycle-all").addEventListener("click", async () => {
  if (blocked()) return;
  if (serverMode()) {
    const r = await api("recycle", { kind: "all_normal" });
    if (r.ok) showToast(`♻️ Tous les doublons recyclés : +${r.result.gain} pièces !`);
    return;
  }
  let totalGain = 0;
  for (const [id, qty] of Object.entries(state.collection)) {
    if (qty > 1) {
      const extra = qty - 1;
      const card = CARD_DATABASE.find(c => c.id === id);
      totalGain += extra * RARITY_CONFIG[card.rarity].recycleValue;
      state.collection[id] = 1;
    }
  }
  if (totalGain === 0) return showToast("Aucun doublon à recycler !");
  state.coins += totalGain;
  saveState();
  showToast(`♻️ Tous les doublons recyclés : +${totalGain} pièces !`);
});

/* --- RENDU VISUEL DES CARTES & SLABS --- */
function renderCardHTML(card, opts = {}) {
  // Carte non possédée : l'illustration reste cachée (point d'interrogation)
  const image = cardImage(card);
  const showArt = image && !opts.locked;
  const artStyle = showArt
    ? `background-image: url('${image}')`
    : `background: ${card.bg}`;
  const artContent = showArt ? "" : (opts.locked ? "?" : card.emoji);

  return `
    <div class="tcg-card rarity-${card.rarity} ${opts.locked ? "locked" : ""} ${opts.complete ? "complete" : ""} ${card.series ? "series-isekaz" : ""} ${card.handmade ? "handmade" : ""} ${opts.clickable ? "clickable" : ""}" data-card-id="${card.id}">
      <div class="holo-overlay"></div>
      <div class="card-header">
        <span>#${card.id}</span>
        <span>${card.rarity}${card.series ? " ✦ ISEKAZ" : ""}${opts.complete ? " ★ 100 %" : ""}</span>
      </div>
      <div class="card-art" style="${artStyle}">${artContent}</div>
      <div class="card-name">${opts.locked ? "???" : card.name}</div>
      <div class="card-meta">
        <span>${RARITY_CONFIG[card.rarity].label}</span>
        <span>${opts.countText || ""}</span>
      </div>
      ${opts.extraHTML || ""}
    </div>
  `;
}

// Vitrine : une seule vignette par carte gradée (meilleure note), clic = fiche détaillée
function renderGradedShowcase() {
  const byCard = {};
  for (const s of state.gradedCards) {
    (byCard[s.cardId] = byCard[s.cardId] || []).push(s);
  }
  const entries = Object.keys(byCard).filter(id => CARD_BY_ID[id]).map(id => {
    const slabs = byCard[id];
    const grades = new Set(slabs.map(s => s.grade));
    const best = slabs.reduce((m, s) => (s.grade > m.grade || (s.grade === m.grade && slabQuality(s) > slabQuality(m))) ? s : m, slabs[0]);
    const complete = grades.size === GRADES.length && (state.collection[id] || 0) > 0;
    return { id, slabs, count: grades.size, best, complete };
  });
  entries.sort((a, b) => (b.complete - a.complete) || (b.count - a.count) || a.id.localeCompare(b.id));
  return entries.map(en => {
    const card = CARD_BY_ID[en.id];
    return `
      <div class="slab-wrapper clickable showcase${en.complete ? " complete" : ""}" data-card-id="${en.id}" data-grade="${en.best.grade}">
        <div class="slab-label ${en.best.isBlackLabel ? "black-label" : ""}">
          <div class="slab-info">
            <strong>${card.name}</strong>
            <span>${en.count}/${GRADES.length} notes${en.complete ? " ★ COMPLÈTE" : ""}</span>
          </div>
          <div class="slab-grade" title="Meilleure note">${en.best.grade}</div>
        </div>
        ${renderCardHTML(card, { complete: en.complete })}
        <div class="slab-subgrades">${en.slabs.length} exemplaire${en.slabs.length > 1 ? "s" : ""} gradé${en.slabs.length > 1 ? "s" : ""} • touche pour voir le détail</div>
      </div>`;
  }).join("");
}

function renderSlabHTML(slab, opts = {}) {
  const card = CARD_BY_ID[slab.cardId];
  const labelTitle = slab.isBlackLabel ? "BLACK LABEL 10" : (GRADE_LABELS[slab.grade] || "GRADED");
  return `
    <div class="slab-wrapper ${opts.clickable ? "clickable" : ""}" data-card-id="${slab.cardId}" data-grade="${slab.grade}">
      <div class="slab-label ${slab.isBlackLabel ? "black-label" : ""}">
        <div class="slab-info">
          <strong>${card.name}</strong>
          <span>${labelTitle} • ${slab.uid}</span>
        </div>
        <div class="slab-grade">${slab.grade}</div>
      </div>
      ${renderCardHTML(card)}
      <div class="slab-subgrades">
        C:${slab.subgrades.centering} | CO:${slab.subgrades.corners} | B:${slab.subgrades.edges} | S:${slab.subgrades.surface}
      </div>
      ${opts.dupValue ? `<button class="recycle-btn slab-recycle" data-uid="${slab.uid}">Doublon : recycler (+🪙 ${opts.dupValue})</button>` : ""}
    </div>
  `;
}

/* --- DOUBLONS GRADÉS & FICHE CARTE --- */
function slabQuality(slab) {
  const sg = slab.subgrades || {};
  return (slab.isBlackLabel ? 100 : 0) + (sg.centering || 0) + (sg.corners || 0) + (sg.edges || 0) + (sg.surface || 0);
}

// Regroupe les cartes gradées par carte + note ; la meilleure est conservée en premier
function getSlabGroups() {
  const groups = {};
  for (const s of state.gradedCards) {
    const key = `${s.cardId}|${s.grade}`;
    if (!groups[key]) groups[key] = [];
    groups[key].push(s);
  }
  for (const key in groups) groups[key].sort((a, b) => slabQuality(b) - slabQuality(a));
  return groups;
}

// Doublons = tout sauf la meilleure carte de chaque combinaison carte + note
function getDuplicateSlabs(groups = getSlabGroups()) {
  return Object.values(groups).flatMap(list => list.slice(1));
}

function slabRecycleValue(slab) {
  const card = CARD_BY_ID[slab.cardId];
  if (!card) return 0;
  return Math.max(1, Math.round(GRADE_COSTS[card.rarity] * (GRADE_RECYCLE_FACTOR[slab.grade] || 0.2)));
}

async function recycleSlabs(list, filter = {}) {
  if (!list.length || blocked()) return;
  if (serverMode()) {
    const r = await api("recycle", { kind: "slabs", ...filter });
    if (r.ok) { const n = r.result.count; showToast(`♻️ ${n} carte${n > 1 ? "s" : ""} gradée${n > 1 ? "s" : ""} recyclée${n > 1 ? "s" : ""} : +${r.result.gain} pièces !`); }
    return;
  }
  const gain = list.reduce((n, s) => n + slabRecycleValue(s), 0);
  const toRemove = new Set(list);
  state.gradedCards = state.gradedCards.filter(s => !toRemove.has(s));
  state.coins += gain;
  saveState();
  const n = list.length;
  showToast(`♻️ ${n} carte${n > 1 ? "s" : ""} gradée${n > 1 ? "s" : ""} recyclée${n > 1 ? "s" : ""} : +${gain} pièces !`);
}

function updateRecycleSlabsButton(dups) {
  const btn = document.getElementById("btn-recycle-slabs");
  if (!btn) return;
  const total = dups.reduce((n, s) => n + slabRecycleValue(s), 0);
  btn.disabled = dups.length === 0;
  btn.textContent = dups.length
    ? `RECYCLER ${dups.length} DOUBLON${dups.length > 1 ? "S" : ""} GRADÉ${dups.length > 1 ? "S" : ""} (🪙 +${total})`
    : "AUCUN DOUBLON GRADÉ";
}

function openCardDetail(cardId, version = "normal") {
  if (!CARD_BY_ID[cardId]) return;
  detailCardId = cardId;
  detailVersion = version;
  renderCardDetail();
  document.getElementById("card-modal").classList.remove("hidden");
  document.getElementById("btn-close-card-modal").focus();
}

function closeCardDetail() {
  detailCardId = null;
  document.getElementById("card-modal").classList.add("hidden");
}

function renderCardDetail() {
  const card = CARD_BY_ID[detailCardId];
  if (!card) return closeCardDetail();

  const qty = state.collection[card.id] || 0;
  const groups = getSlabGroups();
  const normalDup = Math.max(0, qty - 1);
  const normalValue = normalDup * RARITY_CONFIG[card.rarity].recycleValue;
  const gradeData = GRADES.map(g => {
    const list = groups[`${card.id}|${g}`] || [];
    return { grade: g, count: list.length, best: list[0], dups: list.slice(1) };
  });
  const gradesOwned = gradeData.filter(x => x.count > 0).length;
  const versions = (qty > 0 ? 1 : 0) + gradesOwned;
  const complete = qty > 0 && gradesOwned === GRADES.length;
  const slabDupValue = gradeData.reduce((n, x) => n + x.dups.reduce((m, s) => m + slabRecycleValue(s), 0), 0);
  const slabDupCount = gradeData.reduce((n, x) => n + x.dups.length, 0);
  const totalValue = normalValue + slabDupValue;
  const totalDup = normalDup + slabDupCount;

  // Aperçu en grand : carte normale ou carte gradée sélectionnée
  const selected = detailVersion === "normal" ? null : gradeData.find(x => x.grade === detailVersion && x.best);
  if (!selected) detailVersion = "normal";
  document.getElementById("card-detail-preview").innerHTML = selected
    ? renderSlabHTML(selected.best)
    : renderCardHTML(card, { complete, countText: qty > 0 ? `×${qty}` : "" });

  const tile = (version, label, count, dupCount, dupValue) => {
    const owned = count > 0;
    const isSelected = String(detailVersion) === String(version);
    return `
      <div class="version-tile ${owned ? "owned" : "missing"} ${isSelected ? "selected" : ""}" data-version="${version}" ${owned ? 'tabindex="0" role="button"' : ""}>
        <span class="vt-grade">${label}</span>
        <span class="vt-count">${owned ? `×${count}` : "—"}</span>
        ${dupCount > 0 ? `<button class="vt-recycle" data-recycle="${version}">♻ ${dupCount} (+${dupValue})</button>` : ""}
      </div>`;
  };

  const tiles = tile("normal", "Normale", qty, normalDup, normalValue) + gradeData.map(x =>
    tile(x.grade, x.grade, x.count, x.dups.length, x.dups.reduce((n, s) => n + slabRecycleValue(s), 0))
  ).join("");

  const pct = Math.round((versions / TOTAL_VERSIONS) * 100);
  const edition = EDITIONS[card.edition] ? EDITIONS[card.edition].name : "";
  document.getElementById("card-detail-info").innerHTML = `
    <h2>${escapeHTML(card.name)}</h2>
    <p class="card-detail-meta">#${card.id} • ${RARITY_CONFIG[card.rarity].label}${edition ? ` • ${escapeHTML(edition)}` : ""}</p>
    ${complete ? `<p class="complete-note">★ Carte complète : 100 % collectée</p>` : ""}
    <div class="card-progress">
      <div class="card-progress-bar"><div style="width:${pct}%"></div></div>
      <span>${versions}/${TOTAL_VERSIONS}</span>
    </div>
    <h3>Versions possédées</h3>
    <div class="version-grid">${tiles}</div>
    <p class="detail-help">Clique sur une version pour la voir en grand. Un exemplaire de chaque version est conservé : seuls les doublons se recyclent, à un prix qui dépend de la note.</p>
    <button id="btn-detail-recycle-all" class="btn-secondary" ${totalDup ? "" : "disabled"}>
      ${totalDup ? `Recycler tous les doublons de cette carte (🪙 +${totalValue})` : "Aucun doublon à recycler"}
    </button>
  `;
}

document.getElementById("card-modal").addEventListener("click", e => {
  if (e.target.id === "card-modal" || e.target.closest("#btn-close-card-modal")) return closeCardDetail();

  const recycleBtn = e.target.closest("[data-recycle]");
  if (recycleBtn) {
    const kind = recycleBtn.dataset.recycle;
    if (kind === "normal") {
      recycleCard(detailCardId, Math.max(0, (state.collection[detailCardId] || 0) - 1), true);
    } else {
      recycleSlabs(getDuplicateSlabs().filter(s => s.cardId === detailCardId && s.grade === Number(kind)), { cardId: detailCardId, grade: Number(kind) });
    }
    return;
  }

  if (e.target.closest("#btn-detail-recycle-all")) {
    const normalDup = Math.max(0, (state.collection[detailCardId] || 0) - 1);
    const card = CARD_BY_ID[detailCardId];
    const slabDups = getDuplicateSlabs().filter(s => s.cardId === detailCardId);
    const total = normalDup * RARITY_CONFIG[card.rarity].recycleValue + slabDups.reduce((n, s) => n + slabRecycleValue(s), 0);
    if (total <= 0) return;
    if (!confirm(`Recycler tous les doublons de « ${card.name} » pour +${total} pièces ?\nUn exemplaire de chaque version est conservé.`)) return;
    if (blocked()) return;
    if (serverMode()) {
      api("recycle", { kind: "card_all", cardId: detailCardId }).then(r => { if (r.ok) showToast(`♻️ Doublons recyclés : +${r.result.gain} pièces !`); });
      return;
    }
    if (normalDup > 0) {
      state.collection[detailCardId] -= normalDup;
      state.coins += normalDup * RARITY_CONFIG[card.rarity].recycleValue;
    }
    if (slabDups.length) {
      const toRemove = new Set(slabDups);
      state.gradedCards = state.gradedCards.filter(s => !toRemove.has(s));
      state.coins += slabDups.reduce((n, s) => n + slabRecycleValue(s), 0);
    }
    saveState();
    showToast(`♻️ Doublons recyclés : +${total} pièces !`);
    return;
  }

  const tile = e.target.closest(".version-tile");
  if (tile && !tile.classList.contains("missing")) {
    detailVersion = tile.dataset.version === "normal" ? "normal" : Number(tile.dataset.version);
    renderCardDetail();
  }
});

document.addEventListener("keydown", e => {
  if (e.key === "Escape" && detailCardId) closeCardDetail();
});

// Clic sur une carte de la collection : ouvre la fiche
document.getElementById("collection-grid").addEventListener("click", e => {
  const el = e.target.closest(".tcg-card");
  if (!el) return;
  const id = el.dataset.cardId;
  const owned = (state.collection[id] || 0) > 0 || state.gradedCards.some(g => g.cardId === id);
  if (!owned) return showToast("Tu n'as pas encore cette carte.");
  openCardDetail(id);
});

// Clic sur une carte gradée : ouvre la fiche à cette note ; bouton pour recycler un doublon
document.getElementById("graded-grid").addEventListener("click", e => {
  const wrap = e.target.closest(".slab-wrapper");
  if (wrap) openCardDetail(wrap.dataset.cardId, Number(wrap.dataset.grade));
});

// Onglet Recyclage : tous les doublons gradés d'un coup
document.getElementById("btn-recycle-slabs").addEventListener("click", () => {
  const dups = getDuplicateSlabs();
  if (!dups.length) return showToast("Aucun doublon gradé à recycler !");
  const total = dups.reduce((n, s) => n + slabRecycleValue(s), 0);
  if (!confirm(`Recycler ${dups.length} carte${dups.length > 1 ? "s" : ""} gradée${dups.length > 1 ? "s" : ""} en double pour +${total} pièces ?\nUne carte de chaque note est conservée.`)) return;
  recycleSlabs(dups);
});

/* --- EFFET HOLOGRAPHIQUE (un seul écouteur pour toutes les cartes) --- */
let tiltEvent = null;   // un seul calcul par image affichée, même si la souris envoie bien plus d'événements
document.addEventListener("mousemove", e => {
  if (!tiltEvent) requestAnimationFrame(tiltCard);
  tiltEvent = e;
});
function tiltCard() {
  const e = tiltEvent;
  tiltEvent = null;
  const card = e.target.closest && e.target.closest(".tcg-card");
  if (!card || !card.matches(":hover")) return;
  const rect = card.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / rect.width) * 100;
  const y = ((e.clientY - rect.top) / rect.height) * 100;
  card.style.setProperty("--mx", `${x}%`);
  card.style.setProperty("--my", `${y}%`);
  const rotY = ((x - 50) / 50) * 10;
  const rotX = ((50 - y) / 50) * 10;
  card.style.transform = `perspective(600px) rotateX(${rotX}deg) rotateY(${rotY}deg)`;
}

document.addEventListener("mouseout", e => {
  const card = e.target.closest && e.target.closest(".tcg-card");
  if (card && !card.contains(e.relatedTarget)) {
    card.style.transform = "perspective(600px) rotateX(0) rotateY(0)";
  }
});

/* --- SÉLECTEUR D'ÉDITION --- */
function renderEditionPicker() {
  if (!EDITIONS[state.edition]) state.edition = "E1";

  const picker = document.getElementById("edition-picker");
  picker.innerHTML = Object.entries(EDITIONS).map(([id, ed]) =>
    `<button class="edition-btn ${state.edition === id ? "active" : ""}" data-ed="${id}">${ed.tag}</button>`
  ).join("");

  const ed = EDITIONS[state.edition];
  const pack = document.getElementById("booster-pack");
  pack.querySelector(".booster-tag").textContent = ed.tag;
  pack.querySelector(".booster-art h2").textContent = ed.name;
  pack.setAttribute("aria-label", `Booster ${ed.name}`);

  // Booster spécial (diamants) : textes et boutons adaptés
  const special = !!ed.special;
  pack.querySelector(".booster-art p").textContent = special ? `${ISEKAZ_CARDS} CARTES • 1 EXCLUSIVE` : "5 CARTES • 1 RARE MIN.";
  document.querySelector(".pack-info").textContent = special
    ? `${ISEKAZ_CARDS} cartes des éditions classiques • 1 carte exclusive Isekaz (3 % de faite main)`
    : "5 cartes • 1 rare minimum";
  pack.querySelector(".booster-counter").classList.toggle("hidden", special);
  document.getElementById("btn-buy-pack").classList.toggle("hidden", special);
  document.getElementById("btn-open-pack").textContent = special ? `OUVRIR (💎 ${ISEKAZ_COST})` : "OUVRIR UN BOOSTER";

  if (ed.pack) {
    // Paquet illustré : l'image remplace le dégradé et les textes
    pack.classList.add("has-art");
    pack.style.background = "";
    pack.style.backgroundImage = `url('${ed.pack}')`;
  } else {
    pack.classList.remove("has-art");
    pack.style.backgroundImage = "";
    pack.style.background = ed.gradient;
  }

  // Preload the pack art and the card back once, but after the page has loaded: ~420 kB that are only needed
  // at the next click must not compete with what is already on screen
  if (!renderEditionPicker.preloaded) {
    renderEditionPicker.preloaded = true;
    const preload = () => {
      Object.values(EDITIONS).forEach(e => { if (e.pack) new Image().src = e.pack; });
      new Image().src = "assets/cards/back.webp?v=48";   // the exact URL style.css uses, otherwise it is downloaded twice
    };
    const later = () => setTimeout(preload, 1500);
    if (document.readyState === "complete") later(); else window.addEventListener("load", later, { once: true });
  }
}

document.getElementById("edition-picker").addEventListener("click", e => {
  const btn = e.target.closest(".edition-btn");
  if (!btn || btn.dataset.ed === state.edition) return;
  state.edition = btn.dataset.ed;
  saveState();
});

/* --- PROGRESSION, SCORE & NIVEAU --- */
function buildGradeMap() {
  const map = {};
  for (const g of state.gradedCards) {
    if (!map[g.cardId]) map[g.cardId] = new Set();
    map[g.cardId].add(g.grade);
  }
  return map;
}

function computeScore(gradeMap) {
  let score = 0, pairs = 0, complete = 0;
  for (const card of CARD_DATABASE) {
    const qty = state.collection[card.id] || 0;
    const grades = gradeMap[card.id];
    if (qty > 0) score += RARITY_POINTS[card.rarity];
    if (grades) {
      pairs += grades.size;
      if (qty > 0 && grades.size === GRADES.length) complete++;
    }
  }
  score += pairs * PAIR_POINTS + complete * COMPLETE_BONUS;
  return { score, pairs, complete, level: 1 + Math.floor(Math.sqrt(score / 3)) };
}

function progressHTML(versions) {
  const pct = Math.round((versions / TOTAL_VERSIONS) * 100);
  return `<div class="card-progress" title="Versions collectées (normale + notes)">
    <div class="card-progress-bar"><div style="width:${pct}%"></div></div>
    <span>${versions}/${TOTAL_VERSIONS}</span>
  </div>`;
}

function renderMyProgress(gradeMap) {
  const box = document.getElementById("my-progress");
  if (!box) return;
  const { score, pairs, complete, level } = computeScore(gradeMap);
  const floorScore = 3 * (level - 1) ** 2;
  const nextScore = 3 * level ** 2;
  const pct = Math.min(100, Math.round(((score - floorScore) / (nextScore - floorScore)) * 100));
  box.innerHTML = `
    <h3>Ma progression</h3>
    <div class="progress-level">Niveau <strong>${level}</strong> • ${score} pts</div>
    <div class="card-progress-bar big"><div style="width:${pct}%"></div></div>
    <p class="progress-next">Prochain niveau à ${nextScore} pts (encore ${nextScore - score})</p>
    <p class="progress-next">✨ ${complete} carte${complete > 1 ? "s" : ""} complète${complete > 1 ? "s" : ""} • 🎖️ ${pairs}/${CARD_DATABASE.length * GRADES.length} notes collectées</p>
  `;
}

/* --- MISE À JOUR GLOBALE DE L'INTERFACE --- */
function updateUI() {
  updateMultiButtons();
  updateDailyButton();
  if (typeof renderBonusCard === "function") renderBonusCard();
  if (typeof adminOnState === "function") adminOnState();
  renderEditionPicker();
  const gradeMap = buildGradeMap();
  const dupSlabs = getDuplicateSlabs();
  const dupSet = new Set(dupSlabs);
  document.getElementById("coins-display").textContent = state.coins;
  document.getElementById("gems-display").textContent = state.gems;
  document.getElementById("pack-count").textContent = state.packs;
  document.querySelectorAll("[data-packs]").forEach(el => { el.textContent = state.packs; });

  const uniqueOwned = Object.keys(state.collection).length;
  document.getElementById("nav-count").textContent = `${uniqueOwned}/${CARD_DATABASE.length}`;

  // Filtres Collection
  const rarityFilter = document.getElementById("filter-rarity").value;
  const statusFilter = document.getElementById("filter-status").value;
  const editionFilter = document.getElementById("filter-edition").value;

  // Cartes gradées
  const gradedSection = document.getElementById("graded-section");
  const gradedGrid = document.getElementById("graded-grid");
  if (state.gradedCards.length > 0 && statusFilter !== "OWNED") {
    gradedSection.classList.remove("hidden");
    gradedGrid.innerHTML = renderGradedShowcase();
  } else {
    gradedSection.classList.add("hidden");
  }

  // Cartodex
  const collectionGrid = document.getElementById("collection-grid");
  if (statusFilter === "GRADED") {
    collectionGrid.innerHTML = "";
  } else {
    const filtered = CARD_DATABASE.filter(c => {
      if (rarityFilter !== "ALL" && c.rarity !== rarityFilter) return false;
      if (editionFilter !== "ALL" && c.edition !== editionFilter) return false;
      if (statusFilter === "OWNED" && !state.collection[c.id]) return false;
      return true;
    });
    collectionGrid.innerHTML = filtered.map(c => {
      const qty = state.collection[c.id] || 0;
      const gradesOwned = gradeMap[c.id] ? gradeMap[c.id].size : 0;
      const versions = (qty > 0 ? 1 : 0) + gradesOwned;
      return renderCardHTML(c, {
        locked: qty === 0 && gradesOwned === 0,
        clickable: true,
        complete: qty > 0 && gradesOwned === GRADES.length,
        countText: qty > 0 ? `×${qty}` : (gradesOwned > 0 ? "Gradée" : "Manquante"),
        extraHTML: versions > 0 ? progressHTML(versions) : ""
      });
    }).join("");
  }

  // Sélecteur Gradation
  const gradingSelect = document.getElementById("grading-select");
  const previousGrading = gradingSelect.value;
  const ownedIds = Object.keys(state.collection).sort();
  gradingSelect.innerHTML = ownedIds.length
    ? ownedIds.map(id => {
        const c = CARD_DATABASE.find(x => x.id === id);
        const notes = gradeMap[id] ? gradeMap[id].size : 0;
        return `<option value="${id}">#${c.id} - ${c.name} (${c.rarity}) [×${state.collection[id]}] • notes ${notes}/${GRADES.length} • 🪙 ${GRADE_COSTS[c.rarity]}</option>`;
      }).join("")
    : `<option value="">Aucune carte disponible</option>`;
  if (previousGrading && state.collection[previousGrading]) gradingSelect.value = previousGrading;

  // Grille Recyclage
  const recycleGrid = document.getElementById("recycle-grid");
  recycleGrid.innerHTML = ownedIds.map(id => {
    const c = CARD_DATABASE.find(x => x.id === id);
    const val = RARITY_CONFIG[c.rarity].recycleValue;
    return renderCardHTML(c, {
      countText: `×${state.collection[id]}`,
      extraHTML: `<button class="recycle-btn" onclick="recycleCard('${id}', 1)">Vendre 1 (+🪙 ${val})</button>`
    });
  }).join("") || "<p>Aucune carte à recycler.</p>";

  updateGradeButton();
  renderMyProgress(gradeMap);
  updateRecycleSlabsButton(dupSlabs);
  if (detailCardId) renderCardDetail();
  if (typeof homeOnState === "function") homeOnState();
}

document.getElementById("filter-rarity").addEventListener("change", updateUI);
document.getElementById("filter-status").addEventListener("change", updateUI);
document.getElementById("filter-edition").addEventListener("change", updateUI);

updateUI();

/* --- COMPTE DISCORD + SAUVEGARDE EN LIGNE (SUPABASE) --- */ 
const SUPABASE_URL = "https://nwvrymlezekhjxuypvgb.supabase.co";
const SUPABASE_KEY = "sb_publishable_srdivyuXUgAxzjYSWAihdQ_hOSW2CRK";
const SITE_URL = "https://lazynk.github.io/tcgisekaz/";

const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
let currentUser = null;
let syncedFor = null;   // id de l'utilisateur dont la synchro initiale est faite

/* --- Chargement du catalogue --- */
const CATALOG_REFRESH_MS = 10 * 60 * 1000;   // une page ouverte voit les changements d'un admin dans ce délai
const CATALOG_WAIT_MS = 4000;                // la première synchro n'attend pas le catalogue plus longtemps
// Every card of a state is known: drawing it would otherwise fail on a card created after the page loaded
const holdsOnly = (s, known) => Object.keys(s.collection || {}).every(known) && (s.gradedCards || []).every(g => known(g.cardId));
const knowsCards = s => holdsOnly(s, id => !!CARD_BY_ID[id]);
async function loadCatalog() {
  try {
    const { data, error } = await sb.from("card_catalog").select("*").order("id");
    const cards = error || !Array.isArray(data) ? [] : data.filter(isSafeCard).map(cardFromRow);
    if (!cards.length) return false;   // keeps the catalog already shown
    if (JSON.stringify(cards) !== JSON.stringify(CARD_DATABASE)) {
      CARD_DATABASE.splice(0, CARD_DATABASE.length, ...cards);
      for (const id of Object.keys(CARD_BY_ID)) delete CARD_BY_ID[id];
      for (const c of cards) CARD_BY_ID[c.id] = c;
      migrateState(state);       // sets aside the cards that are gone, brings back the ones that are known again
      lastServerState = null;    // the next answer of the server is applied again: it may hold cards that were not known until now
      updateUI();
    }
    try { localStorage.setItem(CATALOG_KEY, JSON.stringify(cards)); } catch (_) {}
    return true;
  } catch (e) {
    console.error(e);
    return false;
  }
}
const catalogLoading = loadCatalog();
setInterval(loadCatalog, CATALOG_REFRESH_MS);

const loginBtn = document.getElementById("btn-login");

// Pseudo et photo du compte Discord, en haut à droite
const discordName = () => currentUser?.user_metadata?.full_name || currentUser?.user_metadata?.name || "Joueur";
function updateAuthUI() {
  loginBtn.classList.toggle("hidden", !!currentUser);
  document.getElementById("btn-user").classList.toggle("hidden", !currentUser);
  if (!currentUser) { closeMenus(); return; }
  document.getElementById("user-name").textContent = discordName();
  const photo = currentUser.user_metadata?.avatar_url;
  document.getElementById("user-avatar").innerHTML = photo ? `<img src="${escapeHTML(photo)}" alt="">` : escapeHTML(discordName()[0].toUpperCase());
}

function signIn() {
  return sb.auth.signInWithOAuth({
    provider: "discord",
    options: { redirectTo: SITE_URL }
  });
}
const loginDialog = document.getElementById("login-dialog");
const askLogin = () => { closeMenus(); if (!loginDialog.open) loginDialog.showModal(); };
loginBtn.addEventListener("click", askLogin);
document.getElementById("btn-login-go").addEventListener("click", signIn);
loginDialog.addEventListener("click", e => {   // fond, Annuler ou lien vers les CGU
  if (e.target === loginDialog || e.target.closest("[data-login-close], [data-go]")) loginDialog.close();
});
document.addEventListener("click", e => {
  if (e.target.closest("[data-login]")) askLogin();
  if (e.target.closest("#btn-logout, [data-logout]")) { closeMenus(); sb.auth.signOut(); }
});

/* --- LOADER : un compte connecté ne doit jamais voir (ni utiliser) un site vide pendant que sa sauvegarde arrive --- */
const dataLoader = document.getElementById("data-loader");
const BLOCKED_WHILE_LOADING = ".navbar, main, .site-footer";
const AUTH_WAIT_MS = 20000;   // if no sign-in answer ever comes (offline), do not block the site forever
let dataLoaderState = "off";   // "off" | "loading" | "failed"
const LOADER_TEXT = {
  loading: ["CHARGEMENT DE TA SAUVEGARDE…", "Tes cartes et ta progression sont en cours de récupération. Elles ne sont pas perdues : ne ferme pas la page."],
  failed: ["IMPOSSIBLE DE CHARGER TA SAUVEGARDE", "Ta progression n'est pas perdue : elle est enregistrée en ligne. Vérifie ta connexion puis réessaie."],
};
function setDataLoading(next) {
  dataLoaderState = next;
  const busy = next !== "off";
  if (busy) {
    document.getElementById("data-loader-title").textContent = LOADER_TEXT[next][0];
    document.getElementById("data-loader-text").textContent = LOADER_TEXT[next][1];
  }
  dataLoader.classList.toggle("hidden", !busy);
  dataLoader.classList.toggle("failed", next === "failed");
  document.getElementById("data-loader-actions").classList.toggle("hidden", next !== "failed");
  // inert: nothing underneath can be clicked, tabbed to or read out while the save is not there
  document.querySelectorAll(BLOCKED_WHILE_LOADING).forEach(el => { el.inert = busy; });
}
document.getElementById("data-loader-retry").addEventListener("click", () => syncFromCloud());
document.getElementById("data-loader-logout").addEventListener("click", () => sb.auth.signOut());
// Shown from the very first paint when a session is stored (or an OAuth return is being processed): before the sign-in
// answer arrives the page would otherwise show a new guest's 600 coins, which looks like lost data.
function mightBeSignedIn() {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      if (/^sb-.+-auth-token$/.test(localStorage.key(i))) return true;
    }
  } catch (_) {}
  return /[?&#](code|access_token)=/.test(location.search + location.hash);
}
if (mightBeSignedIn()) {
  setDataLoading("loading");
  setTimeout(() => { if (!currentUser && dataLoaderState === "loading") setDataLoading("off"); }, AUTH_WAIT_MS);
}

let syncing = false;
const SYNC_RETRY_DELAYS_MS = [1500, 4000, 10000, 30000];   // 5 attempts over about 45 s
// Id of the account whose server state this browser already holds. Only then is the local state not sent again:
// it is the server's own, and uploading it (tens of kB) on every login was pure waste.
const SYNCED_KEY = "tcg_synced_user";
const syncedBefore = userId => { try { return localStorage.getItem(SYNCED_KEY) === userId; } catch (_) { return false; } };
async function syncFromCloud() {
  if (!currentUser || syncedFor === currentUser.id || syncing) return;
  syncing = true;
  setDataLoading("loading");
  const userId = currentUser.id;
  // A state can hold cards created since cards.js was written: draw it with the catalog, not before (but never wait long)
  await Promise.race([catalogLoading, new Promise(resolve => setTimeout(resolve, CATALOG_WAIT_MS))]);
  lastServerState = null;   // the first sync always redraws, whatever was shown before
  // Le serveur crée la sauvegarde (en important, plafonnée, la progression d'invité) ou renvoie l'existante.
  // One request does it all: account, login bonus, and the data behind the quest and trade badges.
  // Retried: one failed attempt would otherwise block every action ("Synchronisation en cours") until the page is reloaded.
  // Safe to repeat, the guest's progress is only imported when the account is created.
  const payload = () => (syncedBefore(userId) ? {} : { guest: state });
  let r = await api("login", payload(), { silent: true });
  for (const delay of SYNC_RETRY_DELAYS_MS) {
    if (r.ok) break;
    await new Promise(resolve => setTimeout(resolve, delay));
    if (!currentUser || currentUser.id !== userId) break;
    r = await api("login", payload(), { silent: true });
  }
  syncing = false;
  if (!currentUser || currentUser.id !== userId) return;   // signed out (or switched) while waiting
  if (!r.ok) {
    setDataLoading("failed");   // stays blocked: the site must not be used as an empty account
    showToast("❌ Impossible de synchroniser ta sauvegarde.");
    return;
  }
  setDataLoading("off");
  syncedFor = userId;
  try { localStorage.setItem(SYNCED_KEY, userId); } catch (_) {}
  if (typeof socialAfterSync === "function") socialAfterSync(r);
  showToast(r.created
    ? (r.imported ? "☁️ Compte créé : ta progression a été importée !" : "☁️ Compte créé, bienvenue !")
    : "☁️ Sauvegarde en ligne chargée !");
  if (typeof announceDiscordBonus === "function") announceDiscordBonus(r.result && r.result.bonus);
  routeShown();   // l'écran ouvert pendant la connexion affichait encore la version « invité »
}

sb.auth.onAuthStateChange((event, session) => {
  currentUser = session?.user ?? null;
  updateAuthUI();
  if (!currentUser) { syncedFor = null; setDataLoading("off"); }   // no session: nothing to wait for
  if (event === "SIGNED_OUT") {
    // La progression reste dans le compte en ligne ; on repart d'un mode invité tout neuf
    state = newGuestState(); clockSkew = 0; lastServerState = null;
    try { localStorage.removeItem(SYNCED_KEY); } catch (_) {}
    for (const id in CARD_IMAGES) delete CARD_IMAGES[id];   // sans compte, plus d'illustrations
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(state)); } catch (_) {}
    updateUI();
    if (typeof gRound !== "undefined") { gRound = null; gBetState = null; renderGames(); renderBonusCard(); }
    socialOnSignOut();
    routeShown();
  }
  // setTimeout : évite d'appeler Supabase directement dans ce callback
  if (currentUser) setTimeout(syncFromCloud, 0);
});

updateAuthUI();

/* --- CLASSEMENT --- */
function escapeHTML(str) {
  return String(str ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function loadLeaderboard() {
  const list = document.getElementById("leaderboard-list");
  list.innerHTML = `<p class="placeholder-text">Chargement…</p>`;

  const { data, error } = await sb
    .from("leaderboard")
    .select("*")
    .order("score", { ascending: false })
    .limit(50);

  if (error) {
    console.error("Erreur classement :", error);
    list.innerHTML = `<p class="placeholder-text">❌ Impossible de charger le classement.</p>`;
    return;
  }
  if (!data.length) {
    list.innerHTML = `<p class="placeholder-text">Aucun joueur classé pour l'instant. Connecte-toi avec Discord pour apparaître ici !</p>`;
    return;
  }

  const total = CARD_DATABASE.length;
  const myName = currentUser?.user_metadata?.full_name || currentUser?.user_metadata?.name || null;
  const medals = ["🥇", "🥈", "🥉"];

  list.innerHTML = `
    <div class="leaderboard-wrap">
      <table class="leaderboard-table">
        <thead>
          <tr><th>#</th><th>Joueur</th><th>Niveau</th><th>Score</th><th>Cartes</th><th>Complètes</th><th>Notes</th></tr>
        </thead>
        <tbody>
          ${data.map((p, i) => `
            <tr class="${p.username === myName ? "me" : ""}">
              <td class="rank-cell">${medals[i] || i + 1}</td>
              <td><a class="lb-name" href="#u=${encodeURIComponent(p.username)}">${p.avatar_url ? `<img class="lb-av ${p.frame ? "frame-" + p.frame : ""}" src="${escapeHTML(p.avatar_url)}" alt="" loading="lazy">` : ""}${escapeHTML(p.username)}</a>${p.title ? `<small class="lb-title">${escapeHTML(p.title)}</small>` : ""}</td>
              <td>${p.level}</td>
              <td>${p.score}</td>
              <td>${p.unique_cards}/${total}</td>
              <td>${p.complete_cards ?? 0}</td>
              <td>${p.graded_pairs ?? 0}/${total * GRADES.length}</td>
            </tr>`).join("")}
        </tbody>
      </table>
    </div>`;
}

document.getElementById("btn-refresh-leaderboard").addEventListener("click", loadLeaderboard);

/* --- PÉTALES DE CERISIER (décor) --- */
(function initSakura() {
  const layer = document.getElementById("sakura");
  if (!layer || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  for (let i = 0; i < 16; i++) {
    const petal = document.createElement("span");
    petal.className = "petal";
    petal.style.setProperty("--s", `${8 + Math.random() * 10}px`);
    petal.style.setProperty("--d", `${14 + Math.random() * 14}s`);
    petal.style.setProperty("--delay", `${-Math.random() * 24}s`);
    petal.style.setProperty("--sway", `${(Math.random() - 0.3) * 160}px`);
    petal.style.left = `${Math.random() * 100}%`;
    layer.appendChild(petal);
  }
})();
