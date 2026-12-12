// ============================================================================
// RS Time Injector — popup
//
// Rôle de la popup : rejouer la requête path_scores capturée par le worker,
// avec un delta_time qu'on choisit, pour ajouter du temps au compte Rosetta
// Stone sans passer par une leçon.
//
// Le worker (worker.js) a mémorisé dans storage.local :
//   - "template" : { url, headers, body } de la dernière requête path_scores
//   - "meta"     : token de session, user id, cours
//
// Ici on lit ce template, on patche le <delta_time> du XML, et on envoie.
// ============================================================================

const api = globalThis.browser ?? globalThis.chrome;

const TEMPLATE_KEY = "template"; // écrit par worker.js
const META_KEY = "meta"; // écrit par worker.js (non utilisé ici, affiché via template)

// ----------------------------------------------------------------------------
// Constantes
// ----------------------------------------------------------------------------

// Borne maximale de delta_time acceptée par le backend (testé empiriquement :
// au-delà, la requête ne passe plus). Le total est donc découpé en plusieurs
// requêtes de 30000 ms chacune ; seule la dernière peut être plus petite.
const MAX_DELTA = 30000;

// Pause entre deux requêtes (ms), pour ne pas marteler le tracking d'un coup.
const PAUSE_BETWEEN_REQUESTS_MS = 400;

// Headers à retirer avant de rejouer la requête : le navigateur les recalcule
// au moment du fetch, et les envoyer manuellement provoque des erreurs.
const FORBIDDEN_HEADERS = new Set([
  "host",
  "content-length",
  "connection",
  ":authority", // pseudo-headers HTTP/2
  ":method",
  ":path",
  ":scheme",
  ":status",
]);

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
// Préparation de la requête
// ----------------------------------------------------------------------------

// Renvoie le body XML du template avec delta_time et updated_at remplacés.
function patchTimeXml(body, deltaMs) {
  const doc = new DOMParser().parseFromString(body, "text/xml");
  doc.querySelector("delta_time").textContent = String(deltaMs);
  doc.querySelector("updated_at").textContent = String(Date.now());
  return new XMLSerializer().serializeToString(doc);
}

// Copie les headers du template en retirant ceux que fetch recalculera seul.
function replayableHeaders(headers) {
  const out = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (FORBIDDEN_HEADERS.has(lower)) continue;
    if (lower.startsWith("sec-fetch-")) continue; // sec-fetch-mode, -dest…
    out[name] = value;
  }
  return out;
}

// Découpe le total en tranches de MAX_DELTA ; la dernière tranche porte le reste.
function splitChunks(totalMs) {
  const chunks = [];
  let remaining = totalMs;
  while (remaining > 0) {
    chunks.push(Math.min(remaining, MAX_DELTA));
    remaining -= MAX_DELTA;
  }
  return chunks;
}

// Envoie une requête et renvoie { ok, status, text } (text tronqué pour le log).
async function sendRequest(url, headers, bodyXml) {
  const res = await fetch(url, { method: "POST", headers, body: bodyXml });
  let text = "";
  try {
    text = (await res.text()).slice(0, 200);
  } catch (_e) {}
  return { status: res.status, ok: res.ok, text };
}

// ----------------------------------------------------------------------------
// Envoi
// ----------------------------------------------------------------------------

btnAdd.addEventListener("click", async () => {
  if (!template || sending) return;

  const minutes = Number(inputMin.value);
  if (!minutes || minutes <= 0) return log("⚠ Minutes invalides");

  // Le backend lit delta_time en millisecondes : on convertit les minutes.
  const totalMs = Math.round(minutes * 60000);
  const chunks = splitChunks(totalMs);

  sending = true;
  btnAdd.disabled = true;
  elLog.textContent = "";

  log(`▶ ${minutes} min en ${chunks.length} requête(s) de ${MAX_DELTA} ms max`);

  const headers = replayableHeaders(template.headers);
  let okCount = 0;

  for (let i = 0; i < chunks.length; i++) {
    const isLast = i === chunks.length - 1;
    log(`Requête ${i + 1}/${chunks.length} → delta_time=${chunks[i]}${isLast ? " (reste)" : ""}`);
    try {
      const bodyXml = patchTimeXml(template.body, chunks[i]);
      const r = await sendRequest(template.url, headers, bodyXml);
      if (r.ok) {
        okCount++;
        log(`  ✓ HTTP ${r.status}`);
      } else {
        log(`  ✗ HTTP ${r.status} — ${r.text}`);
      }
    } catch (e) {
      log(`  ✗ Erreur réseau : ${e.message}`);
    }
    if (!isLast) await new Promise((res) => setTimeout(res, PAUSE_BETWEEN_REQUESTS_MS));
  }

  log(`■ Terminé : ${okCount}/${chunks.length} requête(s) acceptée(s).`);
  sending = false;
  renderTemplate();
});

// ----------------------------------------------------------------------------
// Initialisation
// ----------------------------------------------------------------------------

// Rafraîchit l'affichage dès que le worker écrit un nouveau template.
api.storage.onChanged.addListener(() => refresh());
refresh();
pingWorker();