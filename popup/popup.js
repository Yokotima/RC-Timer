// ============================================================================
// RS Time Injector — popup
//
// Rôle de la popup : afficher l'état (template capturé ?) et demander l'envoi.
//
// ⚠ L'ENVOI N'EST PLUS ICI : il vit dans worker.js. Une popup se ferme dès
// qu'on clique ailleurs, ce qui tuait son contexte JS en plein envoi. Le
// worker survit : la popup lui envoie juste { type: "addTime", minutes } et
// affiche le journal tant qu'elle est ouverte (messages "progress").
//
// Le worker (worker.js) a mémorisé dans storage.local :
//   - "template" : { url, headers, body } de la dernière requête path_scores
//   - "meta"     : token de session, user id, cours
// ============================================================================

const api = globalThis.browser ?? globalThis.chrome;

const TEMPLATE_KEY = "template"; // écrit par worker.js
const META_KEY = "meta"; // écrit par worker.js (non utilisé ici, affiché via template)

// ----------------------------------------------------------------------------
// État et éléments DOM
// ----------------------------------------------------------------------------

let template = null; // { url, headers, body, capturedAt } — lu dans storage.local
let sending = false; // évite un double-clic pendant un envoi

const $ = (id) => document.getElementById(id);
const elStatus = $("tpl-status");
const elInfo = $("tpl-info");
const elDot = $("worker-dot");
const elLog = $("log");
const btnAdd = $("btn-add");
const inputMin = $("minutes");

// Ajoute une ligne horodatée au journal.
function log(line) {
  elLog.classList.remove("hidden");
  const t = new Date().toLocaleTimeString();
  elLog.textContent += `[${t}] ${line}\n`;
  elLog.scrollTop = elLog.scrollHeight;
}

// ----------------------------------------------------------------------------
// Affichage du template capturé
// ----------------------------------------------------------------------------

function renderTemplate() {
  if (template && template.url && template.body) {
    // Template dispo : on affiche ses infos et on active le bouton.
    elStatus.classList.remove("waiting");
    elStatus.classList.add("ok");
    elStatus.textContent = "✅ Template capturé";
    elInfo.classList.remove("hidden");

    const u = new URL(template.url);
    $("i-course").textContent = u.searchParams.get("course") ?? "—";
    const userMatch = u.pathname.match(/\/users\/(\d+)/);
    $("i-user").textContent = userMatch ? "#" + userMatch[1] : "—";
    $("i-type").textContent =
      (u.searchParams.get("path_type") ?? "?") +
      " · lesson " +
      (u.searchParams.get("lesson_index") ?? "?");
    $("i-date").textContent = new Date(template.capturedAt).toLocaleString();

    const tok = template.headers["x-rosettastone-session-token"];
    $("i-token").textContent = tok ? tok.slice(0, 12) + "…" : "(absent)";

    btnAdd.disabled = sending;
  } else {
    // Rien de capturé : on invite à lancer un exercice sur Rosetta Stone.
    elStatus.classList.add("waiting");
    elStatus.classList.remove("ok");
    elStatus.innerHTML =
      '⏳ En attente d\'une requête path_scores…<br /><small>Ouvre Rosetta Stone et lance un exercice (une seule fois) — la requête est mémorisée ensuite pour toujours.</small>';
    elInfo.classList.add("hidden");
    btnAdd.disabled = true;
  }
}

// (Re)lit le template depuis storage.local.
async function refresh() {
  const stored = await api.storage.local.get([TEMPLATE_KEY, META_KEY]);
  template = stored[TEMPLATE_KEY] ?? null;
  renderTemplate();
}

// Ping le worker pour le point vert + un tooltip avec ses stats.
async function pingWorker() {
  try {
    const res = await api.runtime.sendMessage({ type: "ping" });
    if (res?.ok) {
      elDot.classList.remove("off");
      elDot.title = `Worker OK — ${res.stats.captured} capture(s), ${res.stats.rewritten} Origin réécrite(s)`;
    }
  } catch (_e) {
    elDot.classList.add("off");
    elDot.title = "Worker injoignable";
  }
}

// ----------------------------------------------------------------------------
// Envoi (délégue au worker)
// ----------------------------------------------------------------------------

btnAdd.addEventListener("click", async () => {
  if (!template || sending) return;

  const minutes = Number(inputMin.value);
  if (!minutes || minutes <= 0) return log("⚠ Minutes invalides");

  elLog.textContent = "";
  sending = true;
  btnAdd.disabled = true;

  // Le worker prend le relais : il envoie même si la popup se ferme ensuite.
  const res = await api.runtime.sendMessage({ type: "addTime", minutes });
  if (!res?.ok) {
    log(`✗ ${res?.error ?? "Worker injoignable"}`);
    sending = false;
    renderTemplate();
  }
});

// Journal : suit la progression envoyée par le worker tant qu'on est là.
api.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== "progress") return;
  switch (msg.kind) {
    case "start":
      log(`▶ ${msg.minutes} min en ${msg.chunks} requête(s)`);
      break;
    case "request":
      log(
        `Requête ${msg.index}/${msg.total} → delta_time=${msg.delta}${msg.last ? " (reste)" : ""}`,
      );
      break;
    case "result":
      if (msg.ok) log(`  ✓ HTTP ${msg.status}`);
      else log(`  ✗ HTTP ${msg.status} — ${msg.text}`);
      break;
    case "done":
      log(`■ Terminé : ${msg.okCount}/${msg.total} requête(s) acceptée(s).`);
      sending = false;
      renderTemplate();
      break;
    case "error":
      log(`✗ ${msg.message}`);
      sending = false;
      renderTemplate();
      break;
  }
});

// ----------------------------------------------------------------------------
// Initialisation
// ----------------------------------------------------------------------------

// Rafraîchit l'affichage dès que le worker écrit un nouveau template.
api.storage.onChanged.addListener(() => refresh());
refresh();
pingWorker();