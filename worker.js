// ============================================================================
// RS Time Injector — background script (Firefox MV3)
//
// Deux rôles :
//
//  1. CAPTURE — mémorise la dernière requête POST path_scores (URL + headers
//     + body XML) dans storage.local, plus le token de session vu sur n'importe
//     quelle requête vers tracking.rosettastone.com. La popup n'a alors plus
//     besoin d'une leçon en cours : elle rejoue le template avec un delta_time
//     modifié pour ajouter du temps au compte.
//
//  2. RÉÉCRITURE D'ORIGIN — les requêtes envoyées depuis une extension portent
//     Origin: moz-extension://… et se font répondre :
//        403 {"error":"Requests from extensions are not allowed"}
//     Un listener webRequest BLOQUANT réécrit l'Origin en
//     https://tracking.rosettastone.com/ pour toute requête de tabId -1.
// ============================================================================

const api = globalThis.browser ?? globalThis.chrome;

const TRACKING_ORIGIN = "https://tracking.rosettastone.com";
const TEMPLATE_KEY = "template"; // { url, headers, body, capturedAt } — lu par la popup
const META_KEY = "meta"; // { token, userId, course, updatedAt } — infos pratiques

// Stats exposées à la popup via le message "ping" (point vert + tooltip).
const stats = {
  startedAt: Date.now(),
  captured: 0, // templates path_scores enregistrés
  lastStatus: null, // statut HTTP de la dernière capture
  rewritten: 0, // requêtes dont l'Origin a été réécrite
  lastError: null,
};

// Template en cours de construction : on attend d'avoir l'URL (onBeforeRequest),
// les headers (onBeforeSendHeaders) et le body avant de l'enregistrer.
let tplPending = null; // { requestId, url, headers:{}, body }
let lastToken = null; // dernier token de session vu (pour éviter les écritures inutiles)
let metaCache = { userId: null, course: null };

// ----------------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------------

// Décode le body binaire d'une requête en texte (le XML path_score).
function decodeRequestBody(details) {
  const rb = details.requestBody;
  if (!rb || !rb.raw || rb.raw.length === 0) return null;
  try {
    return new TextDecoder().decode(rb.raw[0].bytes);
  } catch (_e) {
    return null;
  }
}

// Convertit la liste de headers [{name, value}] en objet simple.
function headersToObject(headers) {
  const out = {};
  if (!headers) return out;
  for (const h of headers) out[h.name] = h.value;
  return out;
}

// Enregistre le template complet dans storage.local (lu par la popup).
async function saveTemplate() {
  if (!tplPending || !tplPending.body) return;
  const tpl = {
    url: tplPending.url,
    headers: tplPending.headers,
    body: tplPending.body,
    capturedAt: Date.now(),
  };
  tplPending = null;
  stats.captured++;
  try {
    await api.storage.local.set({ [TEMPLATE_KEY]: tpl });
  } catch (e) {
    stats.lastError = "saveTemplate: " + e.message;
  }
}

// Enregistre les infos de session (token, user id, cours).
async function saveMeta() {
  const meta = { ...metaCache, token: lastToken, updatedAt: Date.now() };
  try {
    await api.storage.local.set({ [META_KEY]: meta });
  } catch (e) {
    stats.lastError = "saveMeta: " + e.message;
  }
}

// ----------------------------------------------------------------------------
// Listeners de capture
//
// ⚠ ENREGISTREMENT SYNCHRONE AU TOP LEVEL : les event pages MV3 de Firefox se
// suspendent — un listener enregistré après un await peut ne jamais être vu.
// ----------------------------------------------------------------------------

function onBeforeRequest(details) {
  try {
    const url = details.url;

    // Infos génériques extraites de n'importe quelle URL tracking.
    const userMatch = url.match(/\/users\/(\d+)/);
    if (userMatch && userMatch[1] !== metaCache.userId) {
      metaCache.userId = userMatch[1];
      saveMeta();
    }
    const courseMatch = url.match(/[?&]course=([^&]+)/);
    if (courseMatch && courseMatch[1] !== metaCache.course) {
      metaCache.course = decodeURIComponent(courseMatch[1]);
      saveMeta();
    }

    // Début de capture d'un template : on récupère URL + body tout de suite,
    // les headers arriveront à l'étape suivante.
    if (details.method === "POST" && url.includes("/path_scores")) {
      tplPending = {
        requestId: details.requestId,
        url,
        headers: {},
        body: decodeRequestBody(details),
      };
    }
  } catch (e) {
    stats.lastError = "onBeforeRequest: " + e.message;
  }
}

function onBeforeSendHeaders(details) {
  try {
    const hdrs = details.requestHeaders ?? [];

    // Le token de session est présent sur TOUTES les requêtes tracking :
    // on le mémorise dès qu'il change.
    for (const h of hdrs) {
      if (h.name.toLowerCase() === "x-rosettastone-session-token") {
        if (h.value !== lastToken) {
          lastToken = h.value;
          saveMeta();
        }
        break;
      }
    }

    // Headers du template path_scores en cours de capture.
    if (tplPending && details.requestId === tplPending.requestId) {
      Object.assign(tplPending.headers, headersToObject(hdrs));
    }
  } catch (e) {
    stats.lastError = "onBeforeSendHeaders: " + e.message;
  }
}

function onResponseStarted(details) {
  try {
    if (tplPending && details.requestId === tplPending.requestId) {
      if (typeof details.status === "number" && details.status > 0) {
        stats.lastStatus = details.status;
      }
    }
  } catch (e) {
    stats.lastError = "onResponseStarted: " + e.message;
  }
}

// La requête est terminée : le template a tout ce qu'il faut, on l'enregistre.
function onCompleted(details) {
  try {
    if (tplPending && details.requestId === tplPending.requestId) {
      saveTemplate(); // async, fire-and-forget
    }
  } catch (e) {
    stats.lastError = "onCompleted: " + e.message;
  }
}

// Erreur réseau pendant la capture : on garde ce qu'on a quand même.
function onErrorFinished(details) {
  try {
    if (tplPending && details.requestId === tplPending.requestId) {
      saveTemplate();
    }
  } catch (e) {
    stats.lastError = "onErrorFinished: " + e.message;
  }
}

// ----------------------------------------------------------------------------
// Réécriture d'Origin (listener bloquant)
//
// Ne concerne que les requêtes D'EXTENSIONS (tabId -1) : couvre nos propres
// envois depuis la popup — et ceux de RosettaStonks si les deux extensions
// tournent en même temps.
// ----------------------------------------------------------------------------

function rewriteOriginListener(details) {
  try {
    if (details.method !== "POST" || details.tabId !== -1) return;
    if (!Array.isArray(details.requestHeaders)) return;
    const headers = details.requestHeaders.filter(
      (h) => h.name.toLowerCase() !== "origin",
    );
    headers.push({ name: "Origin", value: TRACKING_ORIGIN + "/" });
    stats.rewritten++;
    return { requestHeaders: headers };
  } catch (e) {
    stats.lastError = "rewriteOrigin: " + e.message;
  }
}

const captureFilter = { urls: ["*://tracking.rosettastone.com/*"] };

// Le listener bloquant est enregistré en premier, puis le listener de capture
// sur le même event (Firefox les appelle tous dans l'ordre).
api.webRequest.onBeforeSendHeaders.addListener(
  rewriteOriginListener,
  captureFilter,
  ["requestHeaders", "blocking"],
);
api.webRequest.onBeforeSendHeaders.addListener(
  onBeforeSendHeaders,
  captureFilter,
  ["requestHeaders"],
);
api.webRequest.onBeforeRequest.addListener(onBeforeRequest, captureFilter, [
  "requestBody",
]);
api.webRequest.onResponseStarted.addListener(
  onResponseStarted,
  captureFilter,
  ["responseHeaders"],
);
api.webRequest.onCompleted.addListener(onCompleted, captureFilter, []);
api.webRequest.onErrorFinished.addListener(onErrorFinished, captureFilter, []);

// ----------------------------------------------------------------------------
// Messages (ping de la popup)
// ----------------------------------------------------------------------------

api.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "ping") {
    sendResponse({ ok: true, stats: { ...stats } });
    return true;
  }
  return false;
});

console.info("RS Time Injector démarré — en attente de requêtes path_scores");