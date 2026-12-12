// RosettaStonks Sniffer — background script (Firefox MV3)
// Capture les requêtes réseau (body + headers + statut) via webRequest,
// les garde en mémoire et dans browser.storage.session pour la popup.

const api = globalThis.browser ?? globalThis.chrome;

const STORAGE_KEY = "requests";
const MAX_ENTRIES = 500; // ring buffer en mémoire
const MAX_PERSISTED = 250; // max persisté dans storage.session
const MAX_BODY_CHARS = 128 * 1024; // troncature des gros bodies

/** @type {Array<object>} records terminés, du plus récent au plus ancien */
let entries = [];
/** requestId -> record en cours de construction */
const pending = new Map();

let currentFilter = { urls: ["*://*/*"] };
let saveTimer = null;

const stats = {
  startedAt: Date.now(),
  beforeRequest: 0,
  completed: 0,
  errors: 0,
  rewritten: 0, // Origin réécrites (requêtes d'extensions)
  lastError: null,
};

// ---------------------------------------------------------------- helpers

function truncate(str) {
  if (typeof str !== "string") return str;
  if (str.length <= MAX_BODY_CHARS) return str;
  return (
    str.slice(0, MAX_BODY_CHARS) +
    `\n\n… [tronqué : ${str.length} caractères au total]`
  );
}

function decodeRequestBody(details) {
  const rb = details.requestBody;
  if (!rb) return null;
  if (rb.raw && rb.raw.length > 0) {
    try {
      return truncate(new TextDecoder().decode(rb.raw[0].bytes));
    } catch (_e) {
      return "[body binaire non décodable]";
    }
  }
  if (rb.formData) {
    const parts = [];
    for (const [name, values] of Object.entries(rb.formData)) {
      for (const v of values) {
        parts.push(
          typeof v === "string" ? `${name}=${v}` : `${name}=[fichier]`,
        );
      }
    }
    return truncate(parts.join("\n"));
  }
  return null;
}

function headersToObject(headers) {
  const out = {};
  if (!headers) return out;
  for (const h of headers) out[h.name] = h.value;
  return out;
}

function getRecord(requestId) {
  let rec = pending.get(requestId);
  if (!rec) {
    rec = {
      id: requestId,
      tabId: null,
      method: "?",
      url: "",
      requestHeaders: {},
      requestBody: null,
      responseHeaders: {},
      status: null,
      statusText: "",
      resourceType: "",
      startTime: Date.now(),
      endTime: null,
    };
    pending.set(requestId, rec);
  }
  return rec;
}

// ---------------------------------------------------------------- listeners

function onBeforeRequest(details) {
  stats.beforeRequest++;
  try {
    const rec = getRecord(details.requestId);
    rec.tabId = details.tabId;
    rec.method = details.method;
    rec.url = details.url;
    rec.resourceType = details.type ?? "";
    // NB: details.timeStamp est relatif au chargement de la page sous Chrome
    // (epoch seulement sous Firefox) → on utilise l'horloge locale.
    rec.startTime = Date.now();
    const body = decodeRequestBody(details);
    if (body !== null) rec.requestBody = body;
  } catch (e) {
    stats.lastError = "onBeforeRequest: " + e.message;
  }
}

function onBeforeSendHeaders(details) {
  try {
    const rec = getRecord(details.requestId);
    Object.assign(rec.requestHeaders, headersToObject(details.requestHeaders));
  } catch (e) {
    stats.lastError = "onBeforeSendHeaders: " + e.message;
  }
}

function onResponseStarted(details) {
  try {
    const rec = getRecord(details.requestId);
    Object.assign(rec.responseHeaders, headersToObject(details.responseHeaders));
    // Firefox ne fournit details.status QUE dans onResponseStarted
    // (pas dans onCompleted contrairement à Chrome) → on le capture ici.
    if (typeof details.status === "number" && details.status > 0) {
      rec.status = details.status;
      rec.statusText = details.statusLine ?? "";
    }
  } catch (e) {
    stats.lastError = "onResponseStarted: " + e.message;
  }
}

function finishRequest(requestId, status, statusText) {
  const rec = pending.get(requestId);
  if (!rec) return;
  pending.delete(requestId);
  // ne pas écraser un statut déjà connu via onResponseStarted
  if (typeof rec.status !== "number" || !rec.status) {
    rec.status = status ?? 0;
    rec.statusText = statusText ?? "";
  }
  rec.endTime = Date.now();

  entries.unshift(rec);
  if (entries.length > MAX_ENTRIES) entries.length = MAX_ENTRIES;

  scheduleSave();

  // notification temps réel vers la popup (ignorée si personne n'écoute)
  try {
    api.runtime.sendMessage({ type: "entry", record: rec }).catch(() => {});
  } catch (_e) {}
}

function onCompleted(details) {
  stats.completed++;
  finishRequest(details.requestId, details.status ?? 0, details.error ?? "");
}

function onErrorFinished(details) {
  stats.errors++;
  finishRequest(details.requestId, 0, details.error ?? "error");
}

// ---------------------------------------------------------------- storage

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    try {
      await api.storage.session.set({
        [STORAGE_KEY]: entries.slice(0, MAX_PERSISTED),
      });
    } catch (_e) {}
  }, 500);
}

// ---------------------------------------------------------------- filter

function applyFilter(pattern) {
  const next = { urls: [pattern] };
  if (JSON.stringify(next) === JSON.stringify(currentFilter)) return;
  currentFilter = next;
  for (const [name, fn, extra] of listeners) {
    try {
      api.webRequest[name].removeListener(fn);
    } catch (_e) {}
    try {
      api.webRequest[name].addListener(fn, currentFilter, extra);
    } catch (e) {
      stats.lastError = `re-register ${name}: ${e.message}`;
    }
  }
}

// ---------------------------------------------------------------- registration
// ENREGISTREMENT SYNCHRONE AU TOP LEVEL : les event pages MV3 de Firefox se
// suspendent quand il n'y a rien de synchrone en attente — un listener
// enregistré après un await peut ne jamais être vu.

const listeners = [
  ["onBeforeRequest", onBeforeRequest, ["requestBody"]],
  ["onBeforeSendHeaders", onBeforeSendHeaders, ["requestHeaders"]],
  ["onResponseStarted", onResponseStarted, ["responseHeaders"]],
  ["onCompleted", onCompleted, []],
  ["onErrorFinished", onErrorFinished, []],
];

// ---------------------------------------------------------------- réécriture d'Origin
// Le backend de Rosetta Stone rejette les requêtes d'extensions :
//   403 {"error":"Requests from extensions are not allowed"}
// RosettaStonks contourne ça en réécrivant l'Origin sur ses propres POST
// (tabId -1). On fait pareil — et même mieux : notre listener s'applique à
// TOUTES les requêtes d'extensions, donc nos replays ET ceux de
// RosettaStonks reçoivent un Origin légitime.
// ENREGISTREMENT SYNCHRONE AU TOP LEVEL (comme les listeners de capture).

function rewriteOriginListener(details) {
  try {
    if (details.method !== "POST" || details.tabId !== -1) return;
    if (!Array.isArray(details.requestHeaders)) return;
    const headers = details.requestHeaders.filter(
      (h) => h.name.toLowerCase() !== "origin",
    );
    headers.push({
      name: "Origin",
      value: "https://tracking.rosettastone.com/",
    });
    stats.rewritten++;
    return { requestHeaders: headers };
  } catch (e) {
    stats.lastError = "rewriteOrigin: " + e.message;
  }
}

try {
  api.webRequest.onBeforeSendHeaders.addListener(
    rewriteOriginListener,
    { urls: ["*://tracking.rosettastone.com/*"] },
    ["requestHeaders", "blocking"],
  );
} catch (e) {
  stats.lastError = `register rewriteOrigin: ${e.message}`;
}

// ---------------------------------------------------------------- messages

api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "snapshot") {
    sendResponse({
      entries: entries.slice(0, MAX_PERSISTED),
      filter: currentFilter.urls[0],
      stats: { ...stats },
    });
    return true;
  }
  if (msg?.type === "ping") {
    sendResponse({ ok: true, filter: currentFilter.urls[0], stats: { ...stats } });
    return true;
  }
  if (msg?.type === "clear") {
    entries = [];
    pending.clear();
    try {
      api.storage.session.remove(STORAGE_KEY).catch(() => {});
    } catch (_e) {}
    sendResponse({ ok: true });
    return true;
  }
  if (msg?.type === "setFilter" && typeof msg.pattern === "string" && msg.pattern) {
    applyFilter(msg.pattern);
    try {
      api.storage.local.set({ urlFilter: msg.pattern }).catch(() => {});
    } catch (_e) {}
    sendResponse({ ok: true, filter: currentFilter.urls[0] });
    return true;
  }
  return false;
});

// ---------------------------------------------------------------- boot (async, après l'enregistrement)

(async function boot() {
  // restaurer l'historique persisté (survit aux redémarrages du background)
  try {
    const stored = await api.storage.session.get(STORAGE_KEY);
    if (Array.isArray(stored[STORAGE_KEY])) entries = stored[STORAGE_KEY];
  } catch (_e) {}

  // restaurer le filtre personnalisé éventuel
  try {
    const s = await api.storage.local.get("urlFilter");
    if (s.urlFilter) applyFilter(s.urlFilter);
  } catch (_e) {}

  console.info(
    "RS Sniffer démarré — filtre:", currentFilter.urls[0],
    "| webRequest:", typeof api.webRequest,
  );
})();