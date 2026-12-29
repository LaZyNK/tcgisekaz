/* TCG Isekaz — section d'administration : joueurs (compte, cartes, cartes gradées, cosmétiques) et catalogue des cartes.
   Réservée aux comptes dont le rôle est « admin » : la colonne players.role ne se modifie que depuis le dashboard Supabase.
   Ce fichier n'affiche que ce que la fonction "game" renvoie, et chaque action admin_* revérifie le rôle côté serveur :
   masquer l'onglet n'est qu'un confort. */

const ADMIN = { sub: "players", query: "", offset: 0, list: null, sheet: null, cards: null, editing: null, uploading: false, status: "", imageFor: null, note: null, noteSending: false };

/* Le patch note de la dernière mise en ligne, proposé dans l'onglet « Patch note » : à réécrire à chaque publication du site. */
const PATCH_NOTE = `# 🎴 TCG Isekaz : mise à jour du 29 décembre

**⚔️ Duel (en test)**
- Choisis ton deck pour l'entraînement : Origins, Abysses, Éclipse ou Chibi. Pas besoin de posséder les cartes !
- Sur téléphone, tout le terrain tient à l'écran, sans défiler
- Les cartes ne restent plus collées à l'écran après un glisser

**🎁 Boosters**
- Ouverture beaucoup plus fluide : le sachet s'affiche dès le clic
- Une étiquette « Nouveau » montre les cartes que tu viens de débloquer
- Booster de bannières : 1 bannière au hasard pour ton profil, 150 pièces, jamais de doublon

**🎨 Site**
- Tout nouveau design
- Les dos de carte équipés se voient aussi en duel

👉 https://tcg.isekaz.fr/`;

const adminIsAdmin = () => !!currentUser && state.role === "admin";
const adminRoot = () => document.getElementById("tab-admin");
const adminBadges = p => `${p.role === "admin" ? ` <span class="admin-badge">ADMIN</span>` : ""}${p.leaderboardHidden ? ` <span class="admin-badge muted" title="Absent des classements, sans récompense de classement">MASQUÉ</span>` : ""}`;
const adminDate = iso => (iso ? new Date(iso).toLocaleDateString("fr-FR") : "—");
const adminCardName = id => { const c = cardOf(id); return c ? `${c.id} · ${c.name}` : id; };
const adminCosmeticName = c => c.label || ((COSM[c.slot] || []).find(([id]) => id === c.id) || [])[1] || c.id;
const adminSubnav = () => `<div class="soc-subnav">${[["players", "Joueurs"], ["cards", "Cartes"], ["patch", "Patch note"]].map(([sub, label]) =>
  `<button class="soc-pill ${ADMIN.sub === sub ? "active" : ""}" data-adm-sub="${sub}">${label}</button>`).join("")}</div>`;
const ADMIN_STATS = {
  packsOpened: "Boosters ouverts", cardsGraded: "Cartes gradées", gamesWon: "Jeux gagnés", cardsRecycled: "Recyclées",
  discoveries: "Découvertes", tradesCompleted: "Échanges", sales: "Ventes", purchases: "Achats",
};

/* --- Visibilité de l'onglet (appelé par updateUI) et affichage à l'ouverture (appelé par la navigation) --- */
function adminOnState() {
  const admin = adminIsAdmin();
  document.getElementById("nav-admin").classList.toggle("hidden", !admin);
  if (admin) return;
  // Rien d'une session admin ne reste (ni en mémoire, ni dans la page) quand le compte n'est plus admin
  ADMIN.list = null; ADMIN.sheet = null; ADMIN.cards = null; ADMIN.editing = null; ADMIN.status = ""; ADMIN.note = null;
  if (adminRoot().innerHTML) adminRoot().innerHTML = "";
  if (adminRoot().classList.contains("active")) goTab("home");
}
function adminTabShown(tab) {
  if (tab === "admin") renderAdmin();
}

async function renderAdmin() {
  if (!adminIsAdmin()) return;
  if (!adminRoot().innerHTML) adminRoot().innerHTML = `<h1 class="section-title">ADMINISTRATION</h1><p class="placeholder-text">Chargement…</p>`;
  if (ADMIN.sub === "cards") { await loadAdminCards(); return; }
  if (ADMIN.sub === "patch") { drawAdminPatch(); return; }
  // The open sheet is fetched again: the player may have played meanwhile
  if (ADMIN.sheet && (await openAdminPlayer(ADMIN.sheet.player.id))) return;
  if (!adminIsAdmin()) return;
  ADMIN.sheet = null;
  await loadAdminList();
}

/* ---------- Patch note Discord ---------- */
const PATCH_NOTE_MAX = 2000;   // limite d'un message Discord
const PATCH_SENT_KEY = "tcg_patch_note_sent";
const adminNoteText = () => (ADMIN.note ?? PATCH_NOTE).trim();
const adminNoteSent = () => { try { return localStorage.getItem(PATCH_SENT_KEY) === adminNoteText(); } catch { return false; } };

function drawAdminPatch() {
  adminRoot().innerHTML = `
    <h1 class="section-title">ADMINISTRATION</h1>
    ${adminSubnav()}
    <p class="section-subtitle">Relis et corrige le texte, puis envoie-le : le bot le publie dans le salon des patch notes. Personne n'est notifié par une mention.</p>
    <div class="admin-panel admin-form">
      <label class="wide">Message <textarea id="adm-note" rows="18" maxlength="${PATCH_NOTE_MAX}">${esc(ADMIN.note ?? PATCH_NOTE)}</textarea></label>
      <div class="wide"><button class="btn-primary" data-adm="send-note" ${ADMIN.noteSending ? "disabled" : ""}>${ADMIN.noteSending ? "ENVOI…" : "ENVOYER SUR DISCORD"}</button>
        <span class="soc-muted" id="adm-note-info"></span></div>
    </div>`;
  adminNoteInfo();
}
function adminNoteInfo() {
  document.getElementById("adm-note-info").textContent = `${adminNoteText().length} / ${PATCH_NOTE_MAX} caractères${adminNoteSent() ? " · déjà envoyé" : ""}`;
}
async function adminSendNote() {
  const content = adminNoteText();
  if (!content || ADMIN.noteSending) return;
  if (!confirm(adminNoteSent() ? "Ce patch note a déjà été envoyé. Le publier une deuxième fois ?" : "Publier ce patch note sur Discord ?")) return;
  ADMIN.noteSending = true;
  drawAdminPatch();
  const r = await api("admin_patch_note", { content });
  ADMIN.noteSending = false;
  if (r.ok) {
    try { localStorage.setItem(PATCH_SENT_KEY, content); } catch { /* stockage indisponible : seul le rappel « déjà envoyé » manque */ }
    showToast("✅ Patch note publié sur Discord");
  }
  if (adminIsAdmin() && ADMIN.sub === "patch") drawAdminPatch();
}

/* ---------- Liste des joueurs ---------- */
async function loadAdminList() {
  const r = await api("admin_players", { query: ADMIN.query, offset: ADMIN.offset });
  if (!adminIsAdmin()) return;   // signed out while waiting: nothing of the answer may reach the page
  if (!r.ok) { adminRoot().innerHTML = `<h1 class="section-title">ADMINISTRATION</h1><p class="placeholder-text">❌ Impossible de charger les joueurs.</p>`; return; }
  ADMIN.list = r.result;
  drawAdminList();
}

function drawAdminList() {
  const { players, total, offset } = ADMIN.list;
  const rows = players.map(p => `
    <tr class="admin-row" data-adm-open="${esc(p.id)}">
      <td>${esc(p.username)}${adminBadges(p)}<small class="admin-sub">${esc(p.discordId || "")}</small></td>
      <td>${p.coins}</td><td>${p.gems}</td><td>${p.packs}</td>
      <td>${p.isPublic ? "oui" : "non"}</td><td>${adminDate(p.createdAt)}</td>
    </tr>`).join("");
  adminRoot().innerHTML = `
    <h1 class="section-title">ADMINISTRATION</h1>
    ${adminSubnav()}
    <p class="section-subtitle">Joueurs, du plus récent au plus ancien. Cherche par pseudo (une partie suffit), identifiant Discord ou identifiant de joueur.</p>
    <div class="admin-search">
      <input id="adm-query" type="search" maxlength="100" value="${esc(ADMIN.query)}" placeholder="Pseudo, id Discord ou id joueur">
      <button class="btn-primary soc-btn" data-adm="search">CHERCHER</button>
    </div>
    ${players.length ? `<div class="leaderboard-wrap"><table class="leaderboard-table admin-table">
      <thead><tr><th>Joueur</th><th>🪙</th><th>💎</th><th>Boosters</th><th>Public</th><th>Inscrit le</th></tr></thead>
      <tbody>${rows}</tbody></table></div>` : `<p class="placeholder-text">Aucun joueur trouvé.</p>`}
    <div class="admin-pager">
      <button class="btn-secondary soc-btn" data-adm="prev" ${offset > 0 ? "" : "disabled"}>← Précédents</button>
      <span class="soc-muted">${total ? `${offset + 1}–${offset + players.length} sur ${total}` : "0 joueur"}</span>
      <button class="btn-secondary soc-btn" data-adm="next" ${offset + players.length < total ? "" : "disabled"}>Suivants →</button>
    </div>`;
}

/* ---------- Fiche d'un joueur ---------- */
async function openAdminPlayer(id) {
  const r = await api("admin_player", { playerId: id });
  if (!r.ok || !adminIsAdmin()) return false;
  ADMIN.sheet = r.result;
  drawAdminSheet();
  return true;
}

function adminCardOptions() {
  return CARD_DATABASE.map(c => `<option value="${esc(c.id)}">${esc(c.id)} · ${esc(c.name)} (${esc(c.rarity)})</option>`).join("");
}

function drawAdminSheet() {
  const s = ADMIN.sheet, p = s.player;
  const collection = Object.entries(s.collection).sort(([a], [b]) => a.localeCompare(b));
  const owned = new Set(s.cosmetics.owned);
  const equipped = new Set(Object.values(s.cosmetics.equipped));

  const cardRows = collection.map(([id, quantity]) => `
    <div class="soc-row"><span class="soc-grow">${esc(adminCardName(id))}</span><b>× ${quantity}</b>
      <button class="btn-secondary soc-btn" data-adm-card="remove" data-card="${esc(id)}" data-qty="1">−1</button>
      <button class="btn-secondary soc-btn" data-adm-card="give" data-card="${esc(id)}" data-qty="1">+1</button>
    </div>`).join("");

  const slabRows = s.slabs.map(g => `
    <div class="soc-row"><span class="soc-grow">${esc(adminCardName(g.cardId))}</span>
      <b>${g.grade}${g.isBlackLabel ? " ⬛ Black Label" : ""}</b><small class="soc-muted">${esc(g.uid)}</small>
      <button class="btn-secondary soc-btn" data-adm-slab="remove" data-uid="${esc(g.uid)}">Retirer</button>
    </div>`).join("");

  const cosmeticSection = slot => {
    const items = s.cosmetics.catalog.filter(c => c.slot === slot).map(c => {
      const has = owned.has(c.id);
      return `<div class="shop-item ${equipped.has(c.id) ? "is-eq" : ""}">
        <strong>${esc(adminCosmeticName(c))}</strong>
        <small class="soc-muted">${esc(c.id)}${equipped.has(c.id) ? " · équipé" : ""}</small>
        <button class="${has ? "btn-secondary" : "btn-primary"} soc-btn" data-adm-cosmetic="${has ? "remove" : "give"}" data-id="${esc(c.id)}">${has ? "Retirer" : "Donner"}</button>
      </div>`;
    }).join("");
    return items ? `<h4 class="soc-h">${esc(SLOT_NAMES[slot] || slot)}</h4><div class="shop-grid">${items}</div>` : "";
  };

  adminRoot().innerHTML = `
    <h1 class="section-title">ADMINISTRATION</h1>
    ${adminSubnav()}
    <p><button class="btn-secondary soc-btn" data-adm="back">← Joueurs</button></p>
    <div class="admin-panel">
      <div class="admin-head">
        ${p.avatarUrl ? `<img class="pf-avatar sm" src="${esc(p.avatarUrl)}" alt="">` : `<div class="pf-avatar sm">${esc(p.username.charAt(0).toUpperCase())}</div>`}
        <div>
          <h2>${esc(p.username)}${adminBadges(p)}</h2>
          <p class="soc-muted">id ${esc(p.id)} · Discord ${esc(p.discordId || "—")} · inscrit le ${adminDate(p.createdAt)} · série quotidienne ${p.dailyStreak} j</p>
        </div>
      </div>
      <p class="soc-muted">Le rôle ne se change que depuis le dashboard Supabase.</p>
      <div class="pf-stats">${Object.entries(ADMIN_STATS).map(([key, label]) => `<div><b>${s.stats[key]}</b><span>${label}</span></div>`).join("")}</div>

      <h3 class="soc-h">Compte</h3>
      <div class="admin-form">
        <label>Pseudo <input id="adm-username" maxlength="24" value="${esc(p.username)}"></label>
        <label>🪙 Pièces <input id="adm-coins" type="number" min="0" step="1" value="${p.coins}"></label>
        <label>💎 Diamants <input id="adm-gems" type="number" min="0" step="1" value="${p.gems}"></label>
        <label>Boosters <input id="adm-packs" type="number" min="0" step="1" value="${p.packs}"></label>
        <label class="wide">Bio <textarea id="adm-bio" maxlength="200" rows="3">${esc(p.bio || "")}</textarea></label>
        <label class="pf-check wide"><input type="checkbox" id="adm-public" ${p.isPublic ? "checked" : ""}> Profil public</label>
        <label class="pf-check wide"><input type="checkbox" id="adm-hidden" ${p.leaderboardHidden ? "checked" : ""}> Masqué des classements</label>
        <p class="soc-muted wide">Un joueur masqué n'apparaît dans aucun classement et n'a droit à aucune récompense de classement : il ne prend pas de rang, ceux qui le suivent remontent. Son profil reste visible tant qu'il est public.</p>
        <div class="wide"><button class="btn-primary" data-adm="save">ENREGISTRER</button>
          <span class="soc-muted">Seuls les champs modifiés sont envoyés.</span></div>
      </div>

      <h3 class="soc-h">Cartes (${collection.length} différente${collection.length > 1 ? "s" : ""})</h3>
      <div class="admin-inline">
        <select id="adm-card">${adminCardOptions()}</select>
        <input id="adm-card-qty" type="number" min="1" max="1000" step="1" value="1">
        <button class="btn-primary soc-btn" data-adm-card="give">Donner</button>
        <button class="btn-secondary soc-btn" data-adm-card="remove">Retirer</button>
      </div>
      ${cardRows || `<p class="soc-muted">Aucune carte.</p>`}

      <h3 class="soc-h">Cartes gradées (${s.slabCount})</h3>
      <div class="admin-inline">
        <select id="adm-slab-card">${adminCardOptions()}</select>
        <select id="adm-slab-grade">${GRADES.slice().reverse().map(g => `<option value="${g}">${g} · ${GRADE_LABELS[g]}</option>`).join("")}</select>
        <label class="pf-check"><input type="checkbox" id="adm-slab-black"> Black Label (10 seulement)</label>
        <button class="btn-primary soc-btn" data-adm-slab="give">Donner</button>
      </div>
      ${slabRows || `<p class="soc-muted">Aucune carte gradée.</p>`}
      ${s.slabCount > s.slabs.length ? `<p class="soc-muted">Les ${s.slabs.length} plus récentes sont listées.</p>` : ""}

      <h3 class="soc-h">Cosmétiques</h3>
      ${["frame", "cardback", "banner", "title"].map(cosmeticSection).join("")}
    </div>`;
}

/* ---------- Catalogue des cartes ---------- */
async function loadAdminCards() {
  const r = await api("admin_catalog");
  if (!adminIsAdmin()) return;   // signed out while waiting
  if (!r.ok) { adminRoot().innerHTML = `<h1 class="section-title">ADMINISTRATION</h1>${adminSubnav()}<p class="placeholder-text">❌ Impossible de charger le catalogue.</p>`; return; }
  ADMIN.cards = r.result.cards;
  drawAdminCards();
}

const adminNextCardId = () => String(Math.max(0, ...ADMIN.cards.map(c => Number(c.id) || 0)) + 1).padStart(3, "0");
const adminGradient = (a, b) => `linear-gradient(135deg, ${a}, ${b})`;
const ADMIN_NEW_CARD = { name: "", rarity: "C", edition: "E1", handmade: false, emoji: "🃏", bg: adminGradient("#1e293b", "#334155") };

function adminCardForm() {
  const isNew = ADMIN.editing === "new";
  const c = isNew ? { ...ADMIN_NEW_CARD, id: adminNextCardId() } : ADMIN.cards.find(x => x.id === ADMIN.editing);
  const [color1, color2] = c.bg.match(/#[0-9a-f]{6}/gi);
  const options = (list, selected, label) => Object.entries(list).map(([key, v]) =>
    `<option value="${esc(key)}" ${key === selected ? "selected" : ""}>${esc(label(v))} (${esc(key)})</option>`).join("");
  return `
    <div class="admin-card-form" id="adm-card-form">
      <div class="admin-card-preview" id="adm-card-preview" style="background:${esc(c.bg)}">${esc(c.emoji)}</div>
      <div class="admin-form">
        <label>Identifiant <input id="adm-card-id" maxlength="3" value="${esc(c.id)}" ${isNew ? "" : "readonly"}></label>
        <label>Nom <input id="adm-card-name" maxlength="60" value="${esc(c.name)}"></label>
        <label>Rareté <select id="adm-card-rarity">${options(RARITY_CONFIG, c.rarity, v => v.label)}</select></label>
        <label>Édition <select id="adm-card-edition">${options(EDITIONS, c.edition, v => v.name)}</select></label>
        <label>Emoji <input id="adm-card-emoji" maxlength="32" value="${esc(c.emoji)}"></label>
        <label>Dégradé <span class="admin-colors"><input type="color" id="adm-card-bg1" value="${color1}"><input type="color" id="adm-card-bg2" value="${color2}"></span></label>
        <label class="wide">Illustration (facultative) <input type="file" id="adm-card-image" accept="image/*"></label>
        <label class="pf-check wide"><input type="checkbox" id="adm-card-handmade" ${c.handmade ? "checked" : ""} ${c.edition === "E4" ? "" : "disabled"}> Faite main (édition Isekaz seulement)</label>
        <div class="wide">
          <button class="btn-primary" data-adm="save-card">ENREGISTRER</button>
          <button class="btn-secondary" data-adm="cancel-card">ANNULER</button>
        </div>
        <p class="soc-muted wide">L'emoji et le dégradé sont dessinés tant que la carte n'a pas d'illustration. L'illustration peut être un WebP, un PNG ou un JPEG : elle est ramenée à un carré de 512 × 512 (un WebP animé de cette taille est gardé tel quel), et les extraits des mini-jeux Pixel et Zoom sont préparés ici, dans ce navigateur.</p>
      </div>
    </div>`;
}

function drawAdminCards() {
  // The card being edited may have just been deleted
  if (ADMIN.editing && ADMIN.editing !== "new" && !ADMIN.cards.some(c => c.id === ADMIN.editing)) ADMIN.editing = null;
  const rows = ADMIN.cards.map(c => `
    <tr>
      <td>${esc(c.id)}</td>
      <td>${adminSwatch(c)}</td>
      <td>${esc(c.name)}${c.series ? `<small class="admin-sub">${esc(c.series)}${c.handmade ? " · faite main" : ""}</small>` : ""}</td>
      <td>${esc(c.rarity)}</td><td>${esc(c.edition)}</td>
      <td>${c.hasImage ? "✅" : "—"}</td><td>${c.inUse ? "oui" : "non"}</td>
      <td class="admin-actions">
        <button class="btn-secondary soc-btn" data-adm-card-image="${esc(c.id)}">${c.hasImage ? "Changer l'image" : "Ajouter l'image"}</button>
        <button class="btn-secondary soc-btn" data-adm-card-edit="${esc(c.id)}">Modifier</button>
        <button class="btn-secondary soc-btn" data-adm-card-delete="${esc(c.id)}" ${c.inUse ? `disabled title="Des joueurs la possèdent"` : ""}>Supprimer</button>
      </td>
    </tr>`).join("");
  adminRoot().innerHTML = `
    <h1 class="section-title">ADMINISTRATION</h1>
    ${adminSubnav()}
    <p class="section-subtitle">Catalogue des ${ADMIN.cards.length} cartes. Les joueurs voient les changements au prochain chargement de leur page (au plus 10 minutes pour une page ouverte).</p>
    <input type="file" id="adm-image-file" accept="image/*" hidden>
    <input type="file" id="adm-image-files" accept="image/*" multiple hidden>
    <p class="admin-status" id="adm-upload-status" role="status">${esc(ADMIN.status)}</p>
    ${ADMIN.editing ? adminCardForm() : `<p class="admin-add"><button class="btn-primary soc-btn" data-adm="new-card">+ NOUVELLE CARTE</button>
      <button class="btn-secondary soc-btn" data-adm="many-images" title="Chaque fichier porte le numéro de sa carte : 107.webp">ENVOYER PLUSIEURS IMAGES</button></p>`}
    <div class="leaderboard-wrap"><table class="leaderboard-table admin-table">
      <thead><tr><th>#</th><th></th><th>Carte</th><th>Rareté</th><th>Édition</th><th>Image</th><th>Possédée</th><th></th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
  if (ADMIN.editing) document.getElementById("adm-card-form").scrollIntoView({ block: "center" });
}

function adminCardPreview() {
  const field = id => document.getElementById(id);
  const preview = field("adm-card-preview");
  if (!preview || preview.dataset.image) return;   // a picture was chosen: it stays
  preview.style.background = adminGradient(field("adm-card-bg1").value, field("adm-card-bg2").value);
  preview.textContent = field("adm-card-emoji").value;
}

function adminCardImagePreview(file) {
  const preview = document.getElementById("adm-card-preview");
  if (!preview) return;
  if (file) {
    preview.style.background = `center / cover url('${URL.createObjectURL(file)}')`;
    preview.textContent = "";
    preview.dataset.image = "1";
  } else {
    delete preview.dataset.image;
    adminCardPreview();
  }
}

async function adminSaveCard() {
  const field = id => document.getElementById(id);
  const isNew = ADMIN.editing === "new";
  const before = isNew ? null : ADMIN.cards.find(c => c.id === ADMIN.editing);
  const body = {
    id: field("adm-card-id").value.trim(), name: field("adm-card-name").value, rarity: field("adm-card-rarity").value,
    edition: field("adm-card-edition").value, emoji: field("adm-card-emoji").value,
    bg: adminGradient(field("adm-card-bg1").value, field("adm-card-bg2").value), handmade: field("adm-card-handmade").checked,
  };
  if (before && before.rarity !== body.rarity && !confirm("Changer la rareté modifie le score et le niveau de tous les joueurs qui possèdent cette carte. Continuer ?")) return;
  const image = field("adm-card-image").files[0];   // read before the form is drawn again
  const r = await api(isNew ? "admin_catalog_card_create" : "admin_catalog_card_update", body);
  if (!r.ok || !adminIsAdmin()) return;
  ADMIN.cards = r.result.cards;
  ADMIN.editing = null;
  await loadCatalog();   // this page follows at once
  if (!adminIsAdmin()) return;
  drawAdminCards();
  showToast(isNew ? "✅ Carte créée" : "✅ Carte enregistrée");
  if (image) await adminUploadImage(body.id, image);
}

async function adminDeleteCard(id) {
  const card = ADMIN.cards.find(c => c.id === id);
  if (!confirm(`Supprimer la carte ${card.id} · ${card.name} ? Son fichier d'illustration éventuel reste dans le stockage.`)) return;
  const r = await api("admin_catalog_card_delete", { id });
  if (!r.ok || !adminIsAdmin()) return;
  ADMIN.cards = r.result.cards;
  await loadCatalog();
  if (!adminIsAdmin()) return;
  drawAdminCards();
  showToast("✅ Carte supprimée");
}

/* ---------- Illustration d'une carte ---------- */
// La fonction ne traite aucune image : ce navigateur ramène l'illustration à 512 x 512, prépare les extraits des mini-jeux, et
// envoie le tout à Storage avec des adresses signées que la fonction ne donne qu'aux admins. Puis la fonction vérifie que tout est là
// et fait pointer la carte vers ces fichiers, en une seule fois.
const ADMIN_UPLOADS_AT_ONCE = 6;
const ADMIN_PIXEL_STEP = 8;   // a pixel crop is shrunk in two steps, so that each block is an average and not one sample
const adminSwatch = c => CARD_IMAGES[c.id] && c.hasImage
  ? `<span class="admin-swatch" style="background-image:url('${esc(CARD_IMAGES[c.id])}')"></span>`
  : `<span class="admin-swatch" style="background:${esc(c.bg)}">${esc(c.emoji)}</span>`;
const adminStatus = text => {
  ADMIN.status = text;
  const line = document.getElementById("adm-upload-status");
  if (line) line.textContent = text;
};

function adminCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d");
  context.imageSmoothingEnabled = true; context.imageSmoothingQuality = "high";
  return { canvas, context };
}
// Chrome and Firefox encode WebP from a canvas; Safari quietly answers with a PNG. There, an encoder (a WebAssembly build of libwebp,
// bundled with the site, see scripts/build.mjs) is loaded the first time it is needed.
let adminCanvasWebp;
const adminCanvasMakesWebp = () => adminCanvasWebp ??= new Promise(resolve => adminCanvas(1, 1).canvas.toBlob(blob => resolve(!!blob && blob.type === "image/webp"), "image/webp"));
let adminEncoder;
async function adminWebp(canvas, quality) {
  if (await adminCanvasMakesWebp()) {
    return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Impossible de produire un WebP.")), "image/webp", quality));
  }
  adminEncoder ??= import("./vendor/webp-encode.js");
  const { default: encode } = await adminEncoder.catch(() => { adminEncoder = null; throw new Error("Impossible de charger l'encodeur WebP."); });
  const pixels = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
  return new Blob([await encode(pixels, quality === 1 ? { lossless: 1 } : { quality: Math.round(quality * 100) })], { type: "image/webp" });
}

// The picture to send, and the one the crops are taken from. A 512 x 512 WebP goes as it is (an animated one keeps its animation:
// the crops come from its first frame); anything else becomes a still square, cropped around the centre.
async function adminImageSource(file, bitmap, size, maxBytes) {
  const head = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const tag = (from, to) => String.fromCharCode(...head.subarray(from, to));
  if (tag(0, 4) === "RIFF" && tag(8, 12) === "WEBP" && bitmap.width === size && bitmap.height === size) {
    if (file.size > maxBytes) throw new Error(`Cette image pèse plus de ${maxBytes / 1048576} Mo.`);
    return { main: file, pixels: bitmap };
  }
  const side = Math.min(bitmap.width, bitmap.height);
  const { canvas, context } = adminCanvas(size, size);
  context.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
  const main = await adminWebp(canvas, 0.92);
  if (main.size > maxBytes) throw new Error(`Cette image pèse plus de ${maxBytes / 1048576} Mo une fois convertie.`);
  return { main, pixels: canvas };
}

// Same crops as the script of supabase/scripts: a few colour blocks (Pixel), or a window at one of the fixed positions (Zoom)
function adminCropBlob(source, crop, cropSize) {
  if (crop.mode === "pixel") {
    const middle = Math.min(source.width, crop.cells * ADMIN_PIXEL_STEP);
    const step = adminCanvas(middle, middle);
    step.context.drawImage(source, 0, 0, middle, middle);
    const { canvas, context } = adminCanvas(crop.cells, crop.cells);
    context.drawImage(step.canvas, 0, 0, crop.cells, crop.cells);
    return adminWebp(canvas, 1);   // lossless where the browser can: a few blocks must stay exact
  }
  const side = crop.fraction * Math.min(source.width, source.height);
  const { canvas, context } = adminCanvas(cropSize, cropSize);
  context.drawImage(source, crop.x * (source.width - side), crop.y * (source.height - side), side, side, 0, 0, cropSize, cropSize);
  return adminWebp(canvas, 0.8);
}

// After a failure nothing new starts, and what is under way ends before this throws: it cannot run into the next card
async function adminPool(items, limit, work) {
  let next = 0;
  const ended = await Promise.allSettled(Array.from({ length: Math.min(limit, items.length) }, async () => {
    try {
      while (next < items.length) await work(items[next++]);
    } catch (e) {
      next = items.length;
      throw e;
    }
  }));
  const failure = ended.find(r => r.status === "rejected");
  if (failure) throw failure.reason;
}

// Sends one picture and points the card at it; throws, with the reason to show, when anything fails (the card is then left as it was)
async function adminSendImage(cardId, file, prefix = "") {
  const call = async (action, params) => {
    const r = await api(action, { cardId, ...params }, { silent: true });
    if (!r.ok) throw new Error(r.message || "Serveur indisponible, réessaie dans un instant.");
    if (!adminIsAdmin()) throw new Error("Session admin terminée.");
    return r.result;
  };
  adminStatus(`${prefix}Lecture de l'image…`);
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error("Image illisible (formats acceptés : WebP, PNG, JPEG)."); });
  adminStatus(`${prefix}Préparation de l'envoi…`);
  const plan = await call("admin_card_image_prepare");
  const { main, pixels } = await adminImageSource(file, bitmap, plan.imageSize, 5 * 1048576);

  adminStatus(`${prefix}Préparation des ${plan.crops.length} extraits des mini-jeux…`);
  const crops = [];
  for (const c of plan.crops) crops.push({ ...c, blob: await adminCropBlob(pixels, c.crop, plan.cropSize) });
  bitmap.close();

  const jobs = [{ ...plan.image, blob: main }, ...crops];
  let sent = 0;
  await adminPool(jobs, ADMIN_UPLOADS_AT_ONCE, async job => {
    const { error } = await sb.storage.from(job.bucket).uploadToSignedUrl(job.path, job.token, job.blob, { contentType: "image/webp", cacheControl: "31536000" });
    if (error) throw new Error("Envoi refusé : " + error.message);
    adminStatus(`${prefix}Envoi des fichiers… ${++sent}/${jobs.length}`);
  });

  adminStatus(`${prefix}Enregistrement…`);
  ADMIN.cards = (await call("admin_card_image_commit", { image: plan.image.path, crops: plan.crops.map(c => ({ variant: c.variant, path: c.path })) })).cards;
}

// Runs `work` as the only upload; the text it returns stays on the status line
async function adminUploading(work) {
  if (ADMIN.uploading) return;
  ADMIN.uploading = true;
  let summary = "";
  try {
    summary = await work() || "";
  } catch (e) {
    console.error(e);
    if (adminIsAdmin()) showToast("❌ " + (e.message || "Envoi impossible"));
  } finally {
    ADMIN.uploading = false;
    ADMIN.status = adminIsAdmin() ? summary : "";
    if (adminIsAdmin() && ADMIN.sub === "cards" && ADMIN.cards) drawAdminCards();
  }
}

const adminUploadImage = (cardId, file) => adminUploading(async () => {
  await adminSendImage(cardId, file);
  showToast("✅ Illustration en ligne");
});

// Several pictures at once: the file name says the card (107.webp). A card that already has its art is left alone, so that
// choosing the same folder again only sends what is missing.
function adminSortFiles(files) {
  const sorted = { jobs: [], already: [], ignored: [] };
  for (const file of files) {
    const id = (file.name.match(/^(\d{3})\.(webp|png|jpe?g)$/i) || [])[1];
    const card = id && ADMIN.cards.find(c => c.id === id);
    if (!card || sorted.jobs.some(j => j.id === id)) sorted.ignored.push(file.name);
    else if (card.hasImage) sorted.already.push(id);
    else sorted.jobs.push({ id, file });
  }
  sorted.jobs.sort((a, b) => a.id.localeCompare(b.id));
  return sorted;
}

const ADMIN_FAILURES_IN_A_ROW = 3;   // the connection or the server is down: no point in trying the rest

async function adminUploadMany(files) {
  if (ADMIN.uploading) return;
  const { jobs, already, ignored } = adminSortFiles(files);
  const plural = (n, word) => `${n} ${word}${n > 1 ? "s" : ""}`;
  const names = list => list.slice(0, 8).join(", ") + (list.length > 8 ? "…" : "");
  const notes = [
    already.length ? `${plural(already.length, "carte")} avec déjà une image` : "",
    ignored.length ? `${plural(ignored.length, "fichier")} sans carte à ce nom ou en double (${names(ignored)})` : "",
  ].filter(Boolean).join(", ");
  if (!jobs.length) { adminStatus(`Rien à envoyer${notes ? ` : ${notes}` : ""}. Un fichier porte le numéro de sa carte (107.webp).`); return; }
  if (!confirm(`Envoyer ${plural(jobs.length, "illustration")} (${names(jobs.map(j => j.id))}) ?${notes ? `\nLaissé de côté : ${notes}.` : ""}\nGarde cette page ouverte jusqu'à la fin.`)) return;

  await adminUploading(async () => {
    const failed = [];
    let done = 0, inARow = 0;
    for (const [i, { id, file }] of jobs.entries()) {
      try {
        await adminSendImage(id, file, `Carte ${id} (${i + 1}/${jobs.length}) · `);
        done++; inARow = 0;
      } catch (e) {
        console.error(id, e);
        failed.push(`${id} (${e.message || "envoi impossible"})`);
        if (!adminIsAdmin() || ++inARow === ADMIN_FAILURES_IN_A_ROW) break;
      }
    }
    const left = jobs.length - done - failed.length;
    showToast(done === jobs.length ? `✅ ${plural(done, "illustration")} en ligne` : `⚠️ ${done}/${jobs.length} illustrations en ligne`);
    return `${done}/${jobs.length} illustrations en ligne.`
      + (failed.length ? ` Échecs : ${failed.join(", ")}.` : "")
      + (left ? ` Envoi arrêté, ${left} non tentées.` : "")
      + (done < jobs.length ? " Choisis les mêmes fichiers pour reprendre." : "");
  });
}

/* ---------- Actions ---------- */
// Sends only what changed: a stale value (coins the player earned since the sheet was opened) is never written back
async function adminSavePlayer() {
  const p = ADMIN.sheet.player;
  const field = id => document.getElementById(id);
  const body = {};
  if (field("adm-username").value.trim() !== p.username) body.username = field("adm-username").value.trim();
  if (field("adm-bio").value !== (p.bio || "")) body.bio = field("adm-bio").value;
  if (field("adm-public").checked !== p.isPublic) body.isPublic = field("adm-public").checked;
  if (field("adm-hidden").checked !== p.leaderboardHidden) body.leaderboardHidden = field("adm-hidden").checked;
  for (const key of ["coins", "gems", "packs"]) {
    const raw = field("adm-" + key).value.trim();
    const value = raw === "" ? NaN : Number(raw);   // NaN travels as null, which the server refuses
    if (value !== p[key]) body[key] = value;
  }
  if (!Object.keys(body).length) return showToast("Rien à modifier.");
  await adminWrite("admin_player_update", body, "✅ Joueur enregistré");
}

async function adminWrite(action, body, done) {
  const r = await api(action, { playerId: ADMIN.sheet.player.id, ...body });
  if (!r.ok || !adminIsAdmin()) return;
  ADMIN.sheet = r.result;
  drawAdminSheet();
  showToast(done);
}

adminRoot().addEventListener("click", async e => {
  const row = e.target.closest("[data-adm-open]");
  if (row) { openAdminPlayer(row.dataset.admOpen); return; }
  const t = e.target.closest("button");
  if (!t) return;
  const field = id => document.getElementById(id);
  const cardAction = t.dataset.admCardEdit || t.dataset.admCardDelete || t.dataset.admCardImage || ["new-card", "save-card", "cancel-card", "many-images"].includes(t.dataset.adm);
  if (ADMIN.uploading && cardAction) { showToast("Un envoi est en cours."); return; }

  if (t.dataset.admSub) { ADMIN.sub = t.dataset.admSub; ADMIN.editing = null; if (ADMIN.sub === "players") ADMIN.sheet = null; renderAdmin(); return; }

  if (t.dataset.adm === "search") { ADMIN.query = field("adm-query").value.trim(); ADMIN.offset = 0; loadAdminList(); return; }
  if (t.dataset.adm === "prev") { ADMIN.offset = Math.max(0, ADMIN.offset - ADMIN.list.pageSize); loadAdminList(); return; }
  if (t.dataset.adm === "next") { ADMIN.offset += ADMIN.list.pageSize; loadAdminList(); return; }
  if (t.dataset.adm === "back") { ADMIN.sheet = null; loadAdminList(); return; }
  if (t.dataset.adm === "send-note") { adminSendNote(); return; }
  if (t.dataset.adm === "save") { adminSavePlayer(); return; }
  if (t.dataset.adm === "new-card") { ADMIN.editing = "new"; drawAdminCards(); return; }
  if (t.dataset.adm === "many-images") {
    const input = field("adm-image-files");
    input.value = "";   // the same files can be chosen again after a failure
    input.click();
    return;
  }
  if (t.dataset.adm === "cancel-card") { ADMIN.editing = null; drawAdminCards(); return; }
  if (t.dataset.adm === "save-card") { adminSaveCard(); return; }
  if (t.dataset.admCardImage) {
    if (ADMIN.uploading) { showToast("Un envoi est déjà en cours."); return; }
    ADMIN.imageFor = t.dataset.admCardImage;
    const input = field("adm-image-file");
    input.value = "";
    input.click();
    return;
  }
  if (t.dataset.admCardEdit) { ADMIN.editing = t.dataset.admCardEdit; drawAdminCards(); return; }
  if (t.dataset.admCardDelete) { adminDeleteCard(t.dataset.admCardDelete); return; }

  if (t.dataset.admCard) {
    const give = t.dataset.admCard === "give";
    const body = { cardId: t.dataset.card || field("adm-card").value, quantity: Number(t.dataset.qty || field("adm-card-qty").value) };
    adminWrite(give ? "admin_card_give" : "admin_card_remove", body, give ? "✅ Cartes données" : "✅ Cartes retirées");
    return;
  }
  if (t.dataset.admSlab === "give") {
    const grade = Number(field("adm-slab-grade").value);
    adminWrite("admin_slab_give", { cardId: field("adm-slab-card").value, grade, isBlackLabel: field("adm-slab-black").checked }, "✅ Carte gradée donnée");
    return;
  }
  if (t.dataset.admSlab === "remove") {
    if (confirm(`Retirer la carte gradée ${t.dataset.uid} à ${ADMIN.sheet.player.username} ?`)) adminWrite("admin_slab_remove", { uid: t.dataset.uid }, "✅ Carte gradée retirée");
    return;
  }
  if (t.dataset.admCosmetic) {
    const give = t.dataset.admCosmetic === "give";
    adminWrite(give ? "admin_cosmetic_give" : "admin_cosmetic_remove", { cosmeticId: t.dataset.id }, give ? "✅ Cosmétique donné" : "✅ Cosmétique retiré");
  }
});

adminRoot().addEventListener("keydown", e => {
  if (e.key === "Enter" && e.target.id === "adm-query") adminRoot().querySelector('[data-adm="search"]').click();
});

adminRoot().addEventListener("input", e => { if (e.target.id === "adm-note") { ADMIN.note = e.target.value; adminNoteInfo(); } });
adminRoot().addEventListener("input", e => { if (/^adm-card-(emoji|bg[12])$/.test(e.target.id)) adminCardPreview(); });
adminRoot().addEventListener("change", e => {
  if (e.target.id === "adm-image-file") {
    const file = e.target.files[0];
    if (file && ADMIN.imageFor) adminUploadImage(ADMIN.imageFor, file);
    return;
  }
  if (e.target.id === "adm-image-files") { adminUploadMany([...e.target.files]); return; }
  if (e.target.id === "adm-card-image") { adminCardImagePreview(e.target.files[0]); return; }
  if (e.target.id !== "adm-card-edition") return;
  const handmade = document.getElementById("adm-card-handmade");   // only the Isekaz edition has handmade cards
  const isekaz = e.target.value === "E4";
  handmade.disabled = !isekaz;
  if (!isekaz) handmade.checked = false;
});
