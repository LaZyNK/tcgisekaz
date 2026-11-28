/* =====================================================================
   TCG ISEKAZ — Salle de jeux : Pixel, Zoom, Pari + bonus connexion Discord
   Dépend de app.js : state, saveState, showToast, todayKey, CARD_DATABASE, currentUser
   ===================================================================== */
const SERVER_BONUS = 400;       // cadeau unique pour avoir rejoint le serveur Discord
const DISCORD_INVITE = "https://discord.gg/GQARqAEC7T";
const GAME_DAILY_PLAYS = 3;     // parties par jour et par mode (Pixel / Zoom)
const DISCORD_BONUS = 300;
const DISCORD_GEMS = 50;        // diamants offerts avec la connexion Discord
const SERVER_GEMS = 100;        // diamants offerts pour avoir rejoint le serveur
const COMPLETE_GEMS = 25;       // diamants par carte complète (12 versions), une fois par carte
const BET_OPTIONS = [10, 25, 50, 100, 250];
const BET_MULT = 2.7;           // gain si on trouve la bonne carte (1 chance sur 3 => 90 % de retour)

let gameTab = "pixel";
let gRound = null;              // manche en cours (Pixel / Zoom)
let gBet = 50;
let gBetState = null;           // { bet, mults, picked, done }

/* ---------- Bonus de première connexion Discord ---------- */
async function grantDiscordBonus() {
  if (!currentUser || state.discordBonus || !serverMode()) return;
  const r = await api("claim_discord_bonus", {}, { silent: true });
  if (r.ok && r.result && r.result.status === "ok") {
    showToast(`🎉 Bienvenue ! Bonus de connexion Discord : +🪙 ${DISCORD_BONUS} +💎 ${DISCORD_GEMS}`);
  }
  renderBonusCard();
}

/* ---------- Parties du jour ---------- */
function gamesState() {
  const t = todayKey();
  if (!state.games || state.games.day !== t) state.games = { day: t, pixel: 0, zoom: 0 };
  return state.games;
}
const playsLeft = mode => Math.max(0, GAME_DAILY_PLAYS - gamesState()[mode]);

/* ---------- Dessin des images ---------- */
function loadImg(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
// L'image d'une manche est un cadrage prêt à l'emploi fourni par le serveur (Pixel : quelques blocs de couleur,
// agrandis sans lissage ; Zoom : un détail de l'illustration). La carte entière n'est dessinée qu'une fois la manche
// finie, et seulement si le joueur y a droit : jouer ne révèle pas les cartes qu'il n'a pas découvertes.
function drawImage(canvas, img, smooth) {
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingEnabled = smooth;
  ctx.drawImage(img, 0, 0, img.naturalWidth, img.naturalHeight, 0, 0, canvas.width, canvas.height);
}
async function paintRound() {
  const canvas = document.getElementById("game-canvas");
  if (!canvas || !gRound) return;
  const card = gRound.answered && CARD_BY_ID[gRound.correctId];
  const full = card && cardImage(card);
  const img = await loadImg(full || gRound.crop).catch(() => null);
  if (!img || !document.getElementById("game-canvas")) return;
  drawImage(canvas, img, !!full || gRound.mode === "zoom");
}

/* ---------- Manche Pixel / Zoom ---------- */
let gBusy = false;
async function startRound(mode) {
  if (gBusy || blocked()) return;
  if (!serverMode()) return showToast("🔒 Connecte-toi avec Discord pour jouer à ce jeu.");
  if (playsLeft(mode) <= 0) return showToast("⏳ Plus de parties aujourd'hui pour ce jeu, reviens demain !");
  gBusy = true;
  const r = await api("game_start", { mode });
  gBusy = false;
  if (!r.ok) return renderGames();
  const q = r.result;
  gRound = { mode, crop: q.crop, options: q.options, reward: q.reward, answered: false, picked: null, roundId: q.roundId };
  renderGames();
}
async function answerRound(cardId) {
  if (!gRound || gRound.answered || gBusy) return;
  gBusy = true;
  const r = await api("game_answer", { mode: gRound.mode, roundId: gRound.roundId, cardId });
  gBusy = false;
  if (!r.ok) { if (r.error === "no_round") gRound = null; return renderGames(); }
  const res = r.result;
  gRound.answered = true; gRound.picked = cardId; gRound.correctId = res.correctId;
  if (res.ok) showToast(`✅ Bravo ! C'était bien ${res.name} : +🪙 ${res.reward}${res.gems ? ` +💎 ${res.gems}` : ""}`);
  else showToast(`❌ Raté ! C'était ${res.name}.`);
  renderGames();
}

/* ---------- Pari des 3 cartes ---------- */
async function startBet(index) {
  if (gBetState && !gBetState.done || gBusy || blocked()) return;
  if (serverMode()) {
    if (state.coins < gBet) return showToast("❌ Pas assez de pièces pour cette mise.");
    gBusy = true;
    const r = await api("bet", { bet: gBet, pick: index });
    gBusy = false;
    if (!r.ok) return renderGames();
    const b = r.result;
    gBetState = { bet: b.bet, win: b.win, picked: b.picked, done: true, gain: b.gain };
    renderGames();
    return showToast(b.gain ? `🍀 Gagné ! +🪙 ${b.gain} (mise ${b.bet})` : `💸 Perdu… −🪙 ${b.bet}`);
  }
  if (state.coins < gBet) return showToast("❌ Pas assez de pièces pour cette mise.");
  state.coins -= gBet;
  const win = Math.floor(Math.random() * 3);
  gBetState = { bet: gBet, win, picked: index, done: true };
  const gain = index === win ? Math.round(gBet * BET_MULT) : 0;
  if (gain) state.coins += gain;
  gBetState.gain = gain;
  saveState();
  renderGames();
  if (gain) showToast(`🍀 Gagné ! +🪙 ${gain} (mise ${gBet})`);
  else showToast(`💸 Perdu… −🪙 ${gBet}`);
}

/* ---------- Rendu ---------- */
function renderGames() {
  const root = document.getElementById("games-root");
  if (!root) return;
  const tabs = [["pixel", "🔳 PIXEL"], ["zoom", "🔍 ZOOM"], ["bet", "🎲 PARI"]];
  let html = `<div class="game-tabs">${tabs.map(([k, l]) =>
    `<button class="game-tab${gameTab === k ? " active" : ""}" data-game="${k}">${l}</button>`).join("")}</div>`;

  if (gameTab === "bet") html += renderBetHTML();
  else html += renderGuessHTML(gameTab);
  root.innerHTML = html;
  if (gameTab !== "bet") paintRound();
}

function renderGuessHTML(mode) {
  const left = playsLeft(mode);
  const title = mode === "pixel" ? "Devine la carte pixelisée" : "Devine la carte zoomée";
  const desc = mode === "pixel"
    ? "L'image est pixelisée de façon aléatoire : plus c'est flou, plus la récompense est grosse."
    : "Un détail aléatoire de l'illustration est agrandi : plus le détail est petit, plus la récompense est grosse.";
  let html = `<div class="game-panel"><h2 class="game-title">${title}</h2><p class="game-desc">${desc}<br>
    <strong>${left}/${GAME_DAILY_PLAYS}</strong> partie${left > 1 ? "s" : ""} restante${left > 1 ? "s" : ""} aujourd'hui.</p>`;

  if (gRound && gRound.mode === mode) {
    html += `<div class="game-canvas-wrap${gRound.answered ? " revealed" : ""}"><canvas id="game-canvas" width="384" height="384"></canvas></div>
      <p class="game-reward">Récompense : 🪙 ${gRound.reward}</p>
      <div class="game-options">${gRound.options.map(o => {
        let cls = "game-option";
        if (gRound.answered) {
          if (o.id === gRound.correctId) cls += " correct";
          else if (o.id === gRound.picked) cls += " wrong";
        }
        return `<button class="${cls}" data-answer="${o.id}" ${gRound.answered ? "disabled" : ""}>${o.name}</button>`;
      }).join("")}</div>`;
    if (gRound.answered) {
      html += left > 0
        ? `<button class="btn-primary" data-next="${mode}">CARTE SUIVANTE</button>`
        : `<p class="game-desc">C'était la dernière partie du jour. À demain !</p>`;
    }
  } else {
    html += left > 0
      ? `<button class="btn-primary" data-next="${mode}">JOUER</button>`
      : `<p class="game-desc">Plus de partie aujourd'hui. Reviens demain !</p>`;
  }
  return html + `</div>`;
}

function renderBetHTML() {
  const done = gBetState && gBetState.done;
  let html = `<div class="game-panel"><h2 class="game-title">Pari des 3 cartes</h2>
    <p class="game-desc">Choisis ta mise, puis une carte face cachée : une seule cache la victoire et rapporte <strong>×${BET_MULT}</strong> ta mise. Les autres ne rapportent rien. Pièces virtuelles, pour le fun !</p>
    <div class="bet-options">${BET_OPTIONS.map(b =>
      `<button class="bet-chip${b === gBet ? " active" : ""}" data-bet="${b}">🪙 ${b}</button>`).join("")}</div>
    <div class="bet-cards">`;
  for (let i = 0; i < 3; i++) {
    let cls = "bet-card", face = "?";
    if (done) {
      cls += " flipped";
      if (i === gBetState.win) { cls += " win"; face = `×${BET_MULT}`; }
      else { cls += " lose"; face = "✕"; }
      if (i === gBetState.picked) cls += " picked";
    }
    html += `<button class="${cls}" data-pick="${i}" ${done ? "disabled" : ""}><span>${face}</span></button>`;
  }
  html += `</div>`;
  if (done) {
    html += `<p class="game-reward ${gBetState.gain ? "good" : "bad"}">${gBetState.gain
      ? `Gagné : +🪙 ${gBetState.gain}` : `Perdu : −🪙 ${gBetState.bet}`}</p>
      <button class="btn-primary" data-again="1">REJOUER</button>`;
  } else {
    html += `<p class="game-desc">Mise : 🪙 ${gBet} — clique sur une carte pour parier.</p>`;
  }
  return html + `</div>`;
}

/* ---------- Événements ---------- */
document.addEventListener("click", e => {
  const root = document.getElementById("games-root");
  if (!root || !root.contains(e.target)) return;
  const t = e.target.closest("button");
  if (!t) return;
  if (t.dataset.game) { gameTab = t.dataset.game; renderGames(); }
  else if (t.dataset.next) startRound(t.dataset.next);
  else if (t.dataset.answer) answerRound(t.dataset.answer);
  else if (t.dataset.bet) { gBet = Number(t.dataset.bet); gBetState = null; renderGames(); }
  else if (t.dataset.pick !== undefined) startBet(Number(t.dataset.pick));
  else if (t.dataset.again) { gBetState = null; renderGames(); }
});
document.querySelectorAll('.nav-btn[data-tab="games"]').forEach(b => b.addEventListener("click", renderGames));
renderGames();


/* ---------- Missions bonus (accueil) ---------- */
let serverClaimBusy = false;
function renderBonusCard() {
  const el = document.getElementById("bonus-card");
  if (!el) return;
  const logged = !!currentUser;
  const rowLogin = `<div class="bonus-row"><div><strong>Se connecter avec Discord</strong><span>+🪙 ${DISCORD_BONUS} +💎 ${DISCORD_GEMS} • une seule fois</span></div>
    ${state.discordBonus ? '<em class="bonus-done">✅ Récupéré</em>' : '<em class="bonus-todo">Utilise le bouton Connexion en haut</em>'}</div>`;
  let action;
  if (state.serverBonus) action = '<em class="bonus-done">✅ Récupéré</em>';
  else action = `<div class="bonus-actions">
      <a class="btn-secondary" href="${DISCORD_INVITE}" target="_blank" rel="noopener">REJOINDRE</a>
      <button class="btn-primary" data-claim-server="1" ${serverClaimBusy ? "disabled" : ""}>${logged ? "J'AI REJOINT • RÉCUPÉRER" : "CONNEXION REQUISE"}</button></div>`;
  const rowServer = `<div class="bonus-row"><div><strong>Rejoindre le serveur Discord</strong><span>+🪙 ${SERVER_BONUS} +💎 ${SERVER_GEMS} • une seule fois</span></div>${action}</div>`;
  const rowGems = `<div class="bonus-row"><div><strong>Gagner des 💎 (booster Isekaz : 💎 ${ISEKAZ_COST})</strong><span>Bonus quotidien +💎 ${DAILY_GEMS} • carte complète (12 versions) +💎 ${COMPLETE_GEMS} • bonnes réponses aux mini-jeux : chance de 💎 1 à 3</span></div></div>`;
  el.innerHTML = `<h3 class="bonus-title">🎁 MISSIONS BONUS</h3>${rowLogin}${rowServer}${rowGems}`;
}

async function claimServerBonus() {
  if (!currentUser) return showToast("🔐 Connecte-toi d'abord avec Discord.");
  if (state.serverBonus || serverClaimBusy) return;
  if (blocked()) return;
  serverClaimBusy = true; renderBonusCard();
  try {
    const resp = await api("claim_server_bonus", {}, { silent: true });
    const data = resp.ok ? resp.result : (resp.message ? { status: "error", message: resp.message } : null);
    if (!data) { showToast("❌ Bonus indisponible pour le moment, réessaie plus tard."); return; }
    if (data.status === "ok") {
      showToast(`🎉 Merci d'avoir rejoint le serveur : +🪙 ${SERVER_BONUS} +💎 ${SERVER_GEMS}`);
    } else if (data.status === "already") {
      showToast("✅ Ce compte Discord a déjà récupéré ce bonus.");
    } else if (data.status === "not_member") {
      showToast("🤔 Tu n'as pas encore rejoint le serveur. Clique sur REJOINDRE puis réessaie.");
    } else {
      showToast("❌ " + (data.message || "Erreur, réessaie plus tard."));
    }
  } catch (e) {
    console.error(e);
    showToast("❌ Bonus indisponible pour le moment.");
  } finally {
    serverClaimBusy = false; renderBonusCard();
  }
}
document.addEventListener("click", e => {
  if (e.target.closest("[data-claim-server]")) claimServerBonus();
});
renderBonusCard();


/* ---------- Diamants : cartes complètes + rattrapage des anciens bonus ---------- */
function awardCompleteGems() {
  if (currentUser) return;    // connecté : c'est le serveur qui accorde ces diamants
  if (!state.completeGems) state.completeGems = {};
  const gm = buildGradeMap();
  let n = 0;
  for (const c of CARD_DATABASE) {
    if (state.completeGems[c.id]) continue;
    const grades = gm[c.id];
    if (grades && grades.size === GRADES.length && (state.collection[c.id] || 0) > 0) {
      state.completeGems[c.id] = true;
      n++;
    }
  }
  if (n > 0) {
    state.gems += n * COMPLETE_GEMS;
    setTimeout(() => showToast(`💎 Carte complète : +💎 ${n * COMPLETE_GEMS}`), 400);
  }
}

// Les joueurs qui avaient déjà pris les bonus Discord reçoivent aussi les diamants, une seule fois
function grantRetroGems() {
  if (currentUser) return;    // connecté : rattrapage fait par le serveur
  let gems = 0;
  if (state.discordBonus && !state.discordGems) { state.discordGems = true; gems += DISCORD_GEMS; }
  if (state.serverBonus && !state.serverGems) { state.serverGems = true; gems += SERVER_GEMS; }
  if (gems > 0) {
    state.gems += gems;
    saveState();
    showToast(`💎 Diamants de rattrapage pour tes bonus Discord : +💎 ${gems}`);
  }
}
grantRetroGems();
