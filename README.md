# RS Time Injector

Extension Firefox (MV3) autonome : **ajoute du temps à Rosetta Stone Foundations** sans leçon ni validation.

## Comment ça marche

1. **Capture automatique** — le background script (`worker.js`) observe toutes les requêtes vers `tracking.rosettastone.com`. Dès qu'un POST `path_scores` passe (premier exercice/leçon lancé), il mémorise dans `storage.local` :
   - l'URL complète (uuid, user id, course, path_type, lesson_index…)
   - tous les headers (dont le session token)
   - le body XML `<path_score>`
2. **Envoi à la demande** — la popup rejoue ce template avec un `delta_time` qu'on choisit (le backend ne valide pas delta_time vs scores/challenges). Comme les grosses valeurs ne passent pas, le total est découpé en requêtes de 30000 ms max ; la dernière envoie le reste.
3. **Contournement du 403** — les requêtes d'extensions se font balayer (`{"error":"Requests from extensions are not allowed"}`) car l'Origin est `moz-extension://…`. Un listener webRequest **bloquant** réécrit l'Origin en `https://tracking.rosettastone.com/` pour toute requête de tabId -1.

> Constats : le backend lit `delta_time` en **ms bruts** (3000 min demandées via le sniffer en ÷100 → +30 min), mais au-delà de 30000 la requête ne passe plus. D'où le découpe automatique en tranches de 30000.

## Installation

1. Ouvre `about:debugging#/runtime/this-firefox`
2. **Load Temporary Add-on…** → sélectionne `manifest.json` dans ce dossier
3. Épingle l'icône ⏱ dans la barre d'outils

> ⚠ Une extension temporaire est désinstallée à chaque redémarrage de Firefox — il faut la recharger (ou passer par une version signée/auto-host pour du permanent).

## Utilisation

1. Lance **une fois** un exercice sur Rosetta Stone → le worker capture la requête `path_scores`
2. La popup affiche ✅ Template capturé (cours, user, type, token)
3. Entre les minutes, clique **Add Time**

Le template reste mémorisé **pour toujours** (storage.local) — plus qu'à recharger l'extension après un redémarrage de Firefox et à cliquer.

## Unités delta_time

- Le backend lit `delta_time` en **millisecondes brutes** (preuve : 3000 min demandées en ÷100 → +30 min, soit exactement la valeur envoyée lue en ms).
- L'extension envoie `minutes × 60000` au total → **ce que tu tapes = ce qui est ajouté**, découpé automatiquement en requêtes de 30000 ms max (constante `MAX_DELTA` dans popup.js).
- Borne empirique : > 30000 ne passe plus. La dernière requête porte le reste.

## Fichiers

| Fichier | Rôle |
|---|---|
| `manifest.json` | MV3 Firefox, permissions webRequest/webRequestBlocking/storage + host `<all_urls>` |
| `worker.js` | Capture du template path_scores + token de session, réécriture d'Origin bloquante |
| `popup/index.html` | UI : statut template, minutes, log |
| `popup/popup.js` | Rejeu fetch avec patch XML (delta_time, updated_at), découpe en tranches de 30000 |
| `popup/popup.css` | Style sombre |

## Notes techniques

- Les listeners webRequest sont enregistrés **synchrones au top level** du worker (les event pages MV3 se suspendent).
- Headers striés au replay : `host`, `content-length`, `connection`, pseudo-headers `:*`, tout `sec-fetch-*`. L'Origin est gérée par le listener bloquant.
- `updated_at` est remis à `Date.now()` à chaque envoi.