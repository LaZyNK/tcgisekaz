/* =====================================================================
   TCG ISEKAZ — accueil, actualités, boutique de boosters, raretés, paramètres
   Chargé en dernier : c'est aussi lui qui ouvre l'écran demandé par l'adresse.
   ===================================================================== */

// Réseaux : une adresse vide affiche « bientôt ». Discord : la même invitation que la mission bonus.
const SOCIAL_LINKS = { discord: DISCORD_INVITE, tiktok: "https://www.tiktok.com/@isekaz_off", youtube: "https://www.youtube.com/@Isekaz_off", twitch: "https://www.twitch.tv/isekaz" };
const SOCIAL_NAMES = { discord: "Discord", tiktok: "TikTok", youtube: "YouTube", twitch: "Twitch" };

/* Actualités, de la plus récente à la plus ancienne : uniquement de vraies annonces.
   { tag, date (AAAA-MM-JJ, ou null), title, text, image, pos (hauteur du cadrage, "50%" par défaut), go (écran à ouvrir), action } */
const NEWS = [
  { tag: "Mise à jour", date: "2026-12-28", title: "L'édition Chibi est là", text: "Une nouvelle édition à ouvrir, avec des duos secrets. Le Cartodex passe à 173 cartes.", image: "assets/refonte/actu-chibi.jpg", pos: "24%", go: "boosters", action: "Ouvrir un booster" },
  { tag: "En test", date: null, title: "Le duel arrive en prototype", text: "Essaie le terrain contre l'ordinateur. Les règles vont encore bouger.", image: "assets/refonte/actu-duel.jpg", go: "play", action: "Essayer le duel" },
  { tag: "Chaque mois", date: null, title: "Classement des cartes gradées", text: "Les 10 premiers du mois gagnent des pièces et des diamants.", image: "assets/refonte/actu-classement.jpg", pos: "42%", go: "leaderboard", action: "Voir le classement" },
];
const newsDate = iso => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" }) : "");
const newsHTML = n => `<article class="news-card">
    <div class="news-img" style="background-image:url('${n.image}');background-position:center ${n.pos || "50%"}"><span class="news-tag">${n.tag}</span></div>
    <div class="news-text"><time>${newsDate(n.date)}</time><h3>${n.title}</h3><p>${n.text}</p><button class="link-more" data-go="${n.go}">${n.action}</button></div>
  </article>`;

/* ---------- Préférences d'affichage (cet appareil seulement) ---------- */
const PREFS_KEY = "tcg_prefs";
const PREFS = { petals: true, motion: true };
try { Object.assign(PREFS, JSON.parse(localStorage.getItem(PREFS_KEY) || "{}")); } catch (_) {}
function applyPrefs() {
  document.body.classList.toggle("no-petals", !PREFS.petals);
  document.body.classList.toggle("no-motion", !PREFS.motion);
}

/* ---------- Accueil ---------- */
document.getElementById("home-news").innerHTML = NEWS.slice(0, 3).map(newsHTML).join("");
const PACK_ORDER = ["E1", "E2", "E5", "E3", "E4"];   // l'édition la plus récente au centre de l'éventail
document.getElementById("home-packs").innerHTML = PACK_ORDER.map((id, i) =>
  `<button class="home-pack" style="--i:${i - 2}" data-pack="${id}" aria-label="Ouvrir un booster ${EDITIONS[id].name}"><img src="${EDITIONS[id].pack}" alt="" width="500" height="744"></button>`).join("");

document.querySelectorAll("[data-social]").forEach(a => {
  const url = SOCIAL_LINKS[a.dataset.social];
  if (url) { a.href = url; a.target = "_blank"; a.rel = "noopener"; }
  else a.title = "Bientôt disponible";
});

/* ---------- Boutique : boosters ---------- */
function renderShop() {
  const classics = Object.entries(EDITIONS).filter(([, ed]) => !ed.special);
  document.getElementById("tab-shop").innerHTML = `
    <h1 class="section-title">BOUTIQUE</h1>
    <div class="offer-grid">
      <article class="offer">
        <div class="offer-packs">${classics.map(([, ed], i) => `<img style="--i:${i - (classics.length - 1) / 2}" src="${ed.pack}" alt="">`).join("")}</div>
        <h2>Booster classique</h2><p>5 cartes, dont 1 rare minimum. Tu choisis l'édition au moment de l'ouvrir.</p>
        <button class="btn-primary" data-offer="pack" ${state.coins < PACK_COST ? "disabled" : ""}>Acheter 🪙 ${PACK_COST}</button>
        <small>En stock : ${state.packs}</small>
      </article>
      <article class="offer">
        <div class="offer-packs"><img style="--i:0" src="${EDITIONS.E4.pack}" alt=""></div>
        <h2>Booster Isekaz</h2><p>${ISEKAZ_CARDS} cartes, dont 1 exclusive de la série Isekaz.</p>
        <button class="btn-primary" data-pack="E4">Voir et ouvrir 💎 ${ISEKAZ_COST}</button>
        <small>Payé à l'ouverture</small>
      </article>
      ${bannerOfferHTML()}
      <article class="offer">
        <div class="offer-packs"><span class="timer-clock big" data-timer>${formatDuration(Math.max(0, state.nextFreePackAt - nowMs()))}</span></div>
        <h2>Booster immédiat</h2><p>N'attends pas le booster gratuit : reçois-le tout de suite. Le minuteur repart à zéro.</p>
        <button class="btn-primary" data-offer="skip" ${state.gems < SKIP_COST ? "disabled" : ""}>Accélérer 💎 ${SKIP_COST}</button>
        <small>Gratuit si tu patientes</small>
      </article>
    </div>
    <button class="shop-more" data-go="cosmetics"><strong>Titres, cadres, bannières et dos de carte</strong><span>Voir les cosmétiques</span></button>`;
}

/* ---------- Raretés ---------- */
function renderRarities() {
  const rows = Object.entries(RARITY_CONFIG).map(([key, r]) => {
    const cards = CARD_DATABASE.filter(c => c.rarity === key);
    const owned = cards.filter(c => state.collection[c.id] || state.gradedCards.some(g => g.cardId === c.id)).length;
    return `<article class="rarity-card rarity-${key}"><h2>${r.label}</h2><b>${owned}/${cards.length}</b><span>découvertes</span>
      <dl><dt>Points</dt><dd>${RARITY_POINTS[key]}</dd><dt>Gradation</dt><dd>🪙 ${GRADE_COSTS[key]}</dd><dt>Recyclage</dt><dd>🪙 ${r.recycleValue}</dd><dt>1re découverte</dt><dd>🪙 ${DISCOVERY_BONUS[key]}${DISCOVERY_GEMS[key] ? ` 💎 ${DISCOVERY_GEMS[key]}` : ""}</dd></dl>
      <button class="btn-secondary soc-btn" data-rarity-filter="${key}">Voir ces cartes</button></article>`;
  }).join("");
  document.getElementById("tab-rarities").innerHTML = `<h1 class="section-title">RARETÉS</h1><div class="rarity-grid">${rows}</div>`;
}

/* ---------- Paramètres ---------- */
function renderSettings() {
  const account = currentUser
    ? `<p>Connecté avec Discord : <strong>${escapeHTML(discordName())}</strong></p><div class="set-actions"><button class="btn-secondary" data-go="profile">Modifier mon profil</button><button class="btn-secondary" data-logout>Se déconnecter</button></div>`
    : `<p>Tu joues en invité : ta progression reste sur cet appareil. Connecte-toi pour la garder en ligne.</p><div class="set-actions"><button class="btn-primary" data-login>Connexion Discord</button></div>`;
  const pref = (key, label, text) => `<label class="set-row"><span><strong>${label}</strong><small>${text}</small></span><input type="checkbox" data-pref="${key}" ${PREFS[key] ? "checked" : ""}></label>`;
  document.getElementById("tab-settings").innerHTML = `<h1 class="section-title">PARAMÈTRES</h1>
    <div class="set-box"><h2>Compte</h2>${account}</div>
    <div class="set-box"><h2>Affichage</h2>
      ${pref("petals", "Pétales de cerisier", "Le décor qui tombe à l'écran")}
      ${pref("motion", "Animations", "Désactive-les si le site rame ou te gêne")}</div>
    <div class="set-box"><h2>Aide</h2><div class="set-actions"><a class="btn-secondary" href="${DISCORD_INVITE}" target="_blank" rel="noopener">Demander de l'aide sur Discord</a></div></div>`;
}

/* ---------- Affichage, appelé par app.js ---------- */
function homeTabShown(tab) {
  if (tab === "shop") renderShop();
  if (tab === "rarities") renderRarities();
  if (tab === "settings") renderSettings();
  if (tab === "news") document.getElementById("tab-news").innerHTML = `<h1 class="section-title">ACTUALITÉS</h1><div class="news-row all">${NEWS.map(newsHTML).join("")}</div>`;
}
// L'état a changé (achat, ouverture, synchronisation)
function homeOnState() {
  if (currentRoute === "shop") renderShop();
  if (currentRoute === "rarities") renderRarities();
}

document.addEventListener("click", e => {
  const t = e.target.closest("[data-pack], [data-offer], [data-rarity-filter], [data-social]");
  if (!t) return;
  if (t.dataset.pack) { state.edition = t.dataset.pack; saveState(); goTab("boosters"); }
  else if (t.dataset.offer === "pack") buyPack();
  else if (t.dataset.offer === "skip") skipTimer();
  else if (t.dataset.rarityFilter) { document.getElementById("filter-rarity").value = t.dataset.rarityFilter; goTab("collection"); }
  else if (t.dataset.social && !SOCIAL_LINKS[t.dataset.social]) { e.preventDefault(); showToast(`Le lien ${SOCIAL_NAMES[t.dataset.social]} arrive bientôt.`); }
});
document.addEventListener("change", e => {
  const key = e.target.dataset && e.target.dataset.pref;
  if (!key) return;
  PREFS[key] = e.target.checked;
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(PREFS)); } catch (_) {}
  applyPrefs();
});

applyPrefs();
renderSubnav();
routeFromAddress();
