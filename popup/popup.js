// RosettaStonks Sniffer — popup
const api = globalThis.browser ?? globalThis.chrome;

/** @type {Array<object>} du plus récent au plus ancien */
let all = [];
let selectedId = null;
let paused = false;
let activeTab = "body";

const $list = document.getElementById("request-list");
const $empty = document.getElementById("empty");
const $count = document.getElementById("count");
const $workerStatus = document.getElementById("worker-status");
const $detail = document.getElementById("detail-pane");
const $content = document.getElementById("d-content");
const $replayOut = document.getElementById("replay-output");

// ---------------------------------------------------------------- init

async function init() {
  // snapshot initial depuis le worker (mémoire vive) ou le storage
  let res = null;
  try {
    res = await api.runtime.sendMessage({ type: "snapshot" });
  } catch (_e) {}
  if (res && Array.isArray(res.entries)) {
    all = res.entries;
    setWorkerStatus(res.stats, res.filter);
  } else {
    $workerStatus.textContent = "⚠ worker injoignable";
    $workerStatus.title =
      "Le background script n'a pas répondu. Vérifie qu'il est chargé :\n" +
      "about:debugging#/runtime/this-firefox → inspecter l'extension.";
    const stored = await api.storage.session.get("requests");
    if (Array.isArray(stored.requests)) all = stored.requests;
  }

  // restaurer le filtre de capture affiché
  const s = await api.storage.local.get("urlFilter");
  document.getElementById("filter-url").value =
    res?.filter ?? s.urlFilter ?? "*://*/*";

  render();
}

function setWorkerStatus(stats, filter) {
  if (!stats) return;
  const dot = stats.beforeRequest > 0 ? "🟢" : "🟡";
  $workerStatus.textContent = `${dot} ${stats.beforeRequest} vues / ${stats.completed} terminées`;
  $workerStatus.title =
    `Background script actif depuis ${new Date(stats.startedAt).toLocaleTimeString("fr-FR")}\n` +
    `Filtre de capture : ${filter}\n` +
    `Requêtes vues (onBeforeRequest) : ${stats.beforeRequest}\n` +
    `Terminées : ${stats.completed} — erreurs réseau : ${stats.errors}` +
    `\nOrigin réécrites (requêtes d'extensions) : ${stats.rewritten ?? 0}` +
    (stats.lastError ? `\nDernière erreur interne : ${stats.lastError}` : "");
}

// temps réel : le worker pousse chaque nouvelle requête terminée
api.runtime.onMessage.addListener((msg) => {
  if (msg?.type !== "entry") return;
  if (paused) return; // dégel au prochain refresh manuel
  all.unshift(msg.record);
  render();
});

// rafraîchit le diagnostic périodiquement (compteurs du worker)
setInterval(async () => {
  try {
    const res = await api.runtime.sendMessage({ type: "ping" });
    if (res) setWorkerStatus(res.stats, res.filter);
  } catch (_e) {}
}, 2000);

// ---------------------------------------------------------------- badges

function knownTags(rec) {
  const tags = [];
  const url = rec.url ?? "";
  let bodyOp = null;
  try {
    if (url.includes("gaia-server") && rec.requestBody?.startsWith("{")) {
      bodyOp = JSON.parse(rec.requestBody).operationName;
    }
  } catch (_e) {}

  // tabId -1 = requête émise par une extension (ex: replay de RosettaStonks)
  if (rec.tabId === -1) tags.push(["ext", "🧩 ext"]);

  if (url.includes("path_scores")) tags.push(["time", "temps"]);
  else if (url.includes("path_step_scores")) tags.push(["course", "scores"]);
  else if (bodyOp === "AddProgress") tags.push(["gql", "AddProgress"]);
  else if (bodyOp) tags.push(["gql", bodyOp]);
  return tags;
}

// ---------------------------------------------------------------- render

function matchesFilter(rec, text, method) {
  if (method && rec.method !== method) return false;
  if (!text) return true;
  const t = text.toLowerCase();
  if ((rec.url ?? "").toLowerCase().includes(t)) return true;
  if ((rec.requestBody ?? "").toLowerCase().includes(t)) return true;
  return Object.entries(rec.requestHeaders ?? {}).some(
    ([k, v]) => k.toLowerCase().includes(t) || String(v).toLowerCase().includes(t),
  );
}

function fmtTime(ts) {
  const d = new Date(ts);
  return (
    d.toLocaleTimeString("fr-FR", { hour12: false }) +
    "." +
    String(d.getMilliseconds()).padStart(3, "0")
  );
}

function render() {
  const text = document.getElementById("filter-text").value.trim();
  const method = document.getElementById("filter-method").value;
  const visible = all.filter((r) => matchesFilter(r, text, method));

  $count.textContent = `${visible.length} / ${all.length} requêtes`;
  $empty.classList.toggle("hidden", visible.length > 0);

  $list.innerHTML = "";
  for (const rec of visible) {
    const li = document.createElement("li");
    li.className = "req" + (rec.id === selectedId ? " selected" : "");
    li.dataset.id = rec.id;

    const m = document.createElement("span");
    m.className = "m " + (rec.method ?? "").toLowerCase();
    m.textContent = rec.method ?? "?";

    const s = document.createElement("span");
    const ok = rec.status >= 200 && rec.status < 400;
    s.className = "s " + (rec.status ? (ok ? "ok" : "bad") : "");
    s.textContent = rec.status || "…";

    const u = document.createElement("span");
    u.className = "u";
    u.title = rec.url;
    u.textContent = rec.url;

    li.append(m, s);
    for (const [cls, label] of knownTags(rec)) {
      const tag = document.createElement("span");
      tag.className = "tag " + cls;
      tag.textContent = label;
      li.appendChild(tag);
    }
    const t = document.createElement("span");
    t.className = "t";
    t.textContent = fmtTime(rec.startTime ?? Date.now());
    li.append(u, t);

    li.addEventListener("click", () => selectRequest(rec.id));
    $list.appendChild(li);
  }

  if (selectedId) renderDetail();
}

// ---------------------------------------------------------------- detail

function currentRecord() {
  return all.find((r) => r.id === selectedId) ?? null;
}

function selectRequest(id) {
  selectedId = id;
  $replayOut.classList.add("hidden");
  render();
}

function renderDetail() {
  const rec = currentRecord();
  if (!rec) {
    $detail.classList.add("hidden");
    return;
  }
  $detail.classList.remove("hidden");
  document.getElementById("d-method").textContent = rec.method ?? "?";
  const st = document.getElementById("d-status");
  const ok = rec.status >= 200 && rec.status < 400;
  st.textContent = rec.status ? `${rec.status} ${rec.statusText}` : "en cours…";
  st.className = "badge status " + (rec.status ? (ok ? "ok" : "bad") : "");
  document.getElementById("d-url").textContent = rec.url;

  // panneau « Add Time » uniquement sur les requêtes path_scores (temps)
  const isTimeReq = knownTags(rec).some(([cls]) => cls === "time");
  document.getElementById("add-time").classList.toggle("hidden", !isTimeReq);
  if (isTimeReq) {
    document.getElementById("at-status").textContent = "";
  }

  let content = "";
  if (activeTab === "body") {
    content = rec.requestBody ?? "(pas de body)";
  } else if (activeTab === "headers") {
    content = Object.entries(rec.requestHeaders ?? {})
      .map(([k, v]) => `${k}: ${v}`)
      .join("\n");
  } else if (activeTab === "response-headers") {
    content = Object.entries(rec.responseHeaders ?? {})
      .map(([k, v]) => `${k}: ${v}`)
      .join("\n");
  } else {
    content = JSON.stringify(
      { ...rec, requestBody: rec.requestBody?.slice(0, 4096) },
      null,
      2,
    );
  }
  $content.textContent = content;

  for (const b of document.querySelectorAll(".tabs button")) {
    b.classList.toggle("active", b.dataset.tab === activeTab);
  }
}

document.querySelector(".tabs").addEventListener("click", (e) => {
  if (e.target.dataset?.tab) {
    activeTab = e.target.dataset.tab;
    renderDetail();
  }
});

document.getElementById("btn-close-detail").addEventListener("click", () => {
  selectedId = null;
  $detail.classList.add("hidden");
  render();
});

// ---------------------------------------------------------------- actions

const FORBIDDEN_HEADERS = new Set([
  "host", "content-length", "connection", ":authority", ":method", ":path",
  ":scheme", ":status",
]);

function replayableHeaders(rec) {
  const h = {};
  for (const [k, v] of Object.entries(rec.requestHeaders ?? {})) {
    const lk = k.toLowerCase();
    if (FORBIDDEN_HEADERS.has(lk)) continue;
    // Sec-Fetch-* : headers interdits de toute façon, le navigateur les
    // réécrit — inutile de les rejouer en l'état.
    if (lk.startsWith("sec-fetch-")) continue;
    h[k] = v;
  }
  // Toggle « 🎭 Origin RS » : mimique la réécriture d'Origin de RosettaStonks
  // pour tester si le backend ne rejette que l'Origin moz-extension://.
  if (document.getElementById("chk-origin")?.checked) {
    h["Origin"] = "https://tracking.rosettastone.com/";
  }
  return h;
}

async function copyText(text) {
  await navigator.clipboard.writeText(text);
}

document.getElementById("btn-copy-fetch").addEventListener("click", async () => {
  const rec = currentRecord();
  if (!rec) return;
  const opts = { method: rec.method, headers: replayableHeaders(rec) };
  if (rec.requestBody && ["GET", "HEAD"].indexOf(rec.method) === -1) {
    opts.body = rec.requestBody;
  }
  await copyText(
    `fetch(${JSON.stringify(rec.url)}, ${JSON.stringify(opts, null, 2)})`,
  );
});

document.getElementById("btn-copy-curl").addEventListener("click", async () => {
  const rec = currentRecord();
  if (!rec) return;
  let cmd = `curl -X ${rec.method} ${shellQuote(rec.url)}`;
  for (const [k, v] of Object.entries(replayableHeaders(rec))) {
    cmd += ` \\\n  -H ${shellQuote(k + ": " + v)}`;
  }
  if (rec.requestBody && ["GET", "HEAD"].indexOf(rec.method) === -1) {
    cmd += ` \\\n  --data-raw ${shellQuote(rec.requestBody)}`;
  }
  await copyText(cmd);
});

function shellQuote(s) {
  return `'${String(s).replace(/'/g, "'\\''")}'`;
}

// ---------------------------------------------------------------- add time
// Reproduit le « Add Time » de RosettaStonks (FoundationsService.addTime) :
// la requête path_scores capturée est rejouée en N tranches ≤ 8 min, avec
// delta_time = taille de la tranche et updated_at = maintenant. L'Origin
// légitime est assuré par le listener bloquant du worker.

const MAX_CHUNK_MS = 8 * 60 * 1000; // 8 min — limite backend (cf. RosettaStonks)

function patchTimeXml(xml, timeMs) {
  const doc = new DOMParser().parseFromString(xml ?? "", "text/xml");
  if (doc.querySelector("parsererror")) throw new Error("body XML invalide");
  const rootTag = doc.documentElement.tagName;
  const delta = doc.documentElement.getElementsByTagName("delta_time")[0];
  const updated = doc.documentElement.getElementsByTagName("updated_at")[0];
  if (!delta || !updated) {
    throw new Error("<delta_time> / <updated_at> introuvables dans le body");
  }
  // ÷100 : conversion ms → décisecondes (version à tester).
  // Alternative sans division : delta_time en ms brutes (480000/tranche).
  delta.textContent = String(Math.round(timeMs / 100));
  updated.textContent = String(Date.now());
  return `<${rootTag}>${doc.documentElement.innerHTML}</${rootTag}>`;
}

function splitChunks(totalMs) {
  const chunks = [];
  let remaining = totalMs;
  while (remaining > MAX_CHUNK_MS) {
    chunks.push(MAX_CHUNK_MS);
    remaining -= MAX_CHUNK_MS;
  }
  if (remaining > 0) chunks.push(remaining);
  return chunks;
}

document.getElementById("btn-add-time").addEventListener("click", async () => {
  const rec = currentRecord();
  if (!rec) return;
  const $st = document.getElementById("at-status");
  const minutes = Number(document.getElementById("at-minutes").value);
  if (!(minutes > 0)) {
    $st.textContent = "⚠ indique des minutes";
    return;
  }

  let chunks;
  try {
    chunks = splitChunks(Math.round(minutes * 60 * 1000));
  } catch (e) {
    $st.textContent = "✗ " + e.message;
    return;
  }

  const headers = replayableHeaders(rec);
  $replayOut.classList.remove("hidden");
  $replayOut.textContent = `⏳ Add Time : ${minutes} min → ${chunks.length} tranche(s)…`;

  const results = [];
  let okCount = 0;
  for (let i = 0; i < chunks.length; i++) {
    try {
      const res = await fetch(rec.url, {
        method: rec.method,
        headers,
        body: patchTimeXml(rec.requestBody, chunks[i]),
      });
      results.push(res.status);
      if (res.ok) okCount++;
    } catch (_e) {
      results.push("✗ réseau");
    }
    $st.textContent = `⏳ ${i + 1}/${chunks.length} — [${results.join(", ")}]`;
  }

  const allOk = okCount === chunks.length;
  $replayOut.textContent =
    `Add Time : ${minutes} min en ${chunks.length} tranche(s) → ${okCount}/${chunks.length} OK\n` +
    `Statuts : [${results.join(", ")}]\n\n` +
    (allOk
      ? "✅ Temps envoyé. Rafraîchis Rosetta Stone pour vérifier les stats."
      : "⚠ Des tranches ont échoué. 403 = Origin refusé (le listener bloquant du worker n'a pas tourné — recharge l'extension) ; autre code = voir la réponse dans la liste.");
});

// ---------------------------------------------------------------- replay

document.getElementById("btn-replay").addEventListener("click", async () => {
  const rec = currentRecord();
  if (!rec) return;
  $replayOut.classList.remove("hidden");
  $replayOut.textContent = "⏳ Rejeu en cours…";
  try {
    const res = await fetch(rec.url, {
      method: rec.method,
      headers: replayableHeaders(rec),
      body:
        rec.requestBody && ["GET", "HEAD"].indexOf(rec.method) === -1
          ? rec.requestBody
          : undefined,
    });
    const text = (await res.text()).slice(0, 4000);
    $replayOut.textContent = `→ ${res.status} ${res.statusText}\n\n${text}`;
  } catch (e) {
    $replayOut.textContent = "✗ Erreur : " + e.message;
  }
});

// ---------------------------------------------------------------- toolbar

document.getElementById("btn-pause").addEventListener("click", (e) => {
  paused = !paused;
  e.target.textContent = paused ? "▶ Reprendre" : "⏸ Pause";
  if (!paused) render(); // rattrapage visuel
});

document.getElementById("btn-clear").addEventListener("click", async () => {
  all = [];
  selectedId = null;
  $detail.classList.add("hidden");
  try { await api.runtime.sendMessage({ type: "clear" }); } catch (_e) {}
  render();
});

document.getElementById("filter-text").addEventListener("input", render);
document.getElementById("filter-method").addEventListener("change", render);

document.getElementById("btn-apply-filter").addEventListener("click", async () => {
  const pattern = document.getElementById("filter-url").value.trim();
  if (!pattern) return;
  try {
    await api.runtime.sendMessage({ type: "setFilter", pattern });
  } catch (_e) {}
});

init();