# RosettaStonks Sniffer

Extension de débogage pour voir **visuellement** les requêtes réseau que
Rosetta Stone envoie (et que RosettaStonks intercepte) : URL, méthode, headers,
body, statut — avec filtres, replay et copie en `fetch()` / cURL.

Aucun build nécessaire : JS pur, chargement « unpacked ».

## Installation (Firefox)

1. Ouvre `about:debugging#/runtime/this-firefox`
2. **« Charger un module temporaire… »** → sélectionne `manifest.json`
   à la racine du dossier `rosettastonks-sniffer/`
3. Pour vérifier que le background tourne : clique **« Inspecter »** sur
   l'extension et regarde la console.

> Version permanente (non temporaire) : zippe le contenu du dossier, renomme
> `.zip` → `.xpi`, signe-le via AMO (non listé) ou passe `xpinstall.signatures.required`
> à `false` dans `about:config` (Firefox Developer Edition uniquement).

## Diagnostic « rien ne se capture »

La popup affiche un indicateur d'état du background en haut à droite :

- **⚠ worker injoignable** → le script de fond ne tourne pas : recharge le
  module temporaire, puis vérifie la console via `about:debugging`.
- **🟡 0 vues / 0 terminées** → les listeners webRequest sont enregistrés
  mais aucun événement n'arrive : le filtre de capture est trop étroit. Essaie
  `*://*/*`, navigue sur un site, et le compteur doit bouger.
- **🟢 N vues** → la capture fonctionne ; si la liste reste vide, c'est le
  filtre texte de la popup qui masque tout (vide-le).

Survole l'indicateur pour voir le détail : filtre actif, compteurs,
dernière erreur interne éventuelle.

## Utilisation

1. Ouvre Rosetta Stone dans un onglet (`totale.rosettastone.com` pour
   Foundations, `learn.rosettastone.com` pour Fluency Builder).
2. Fais **au moins une réponse / un exercice** — les requêtes partent vers
   `tracking.rosettastone.com` (Foundations) ou `gaia-server.rosettastone.com`
   (Fluency Builder).
3. Clique sur l'icône de l'extension : la liste se remplit en temps réel.

### Filtre de capture

Le champ en bas de la barre d'outils est un **pattern d'URL webRequest**
(persisté dans `storage.local`) :

| Pattern | Effet |
|---|---|
| `*://*/*` | défaut — tout le trafic du navigateur |
| `*://*.rosettastone.com/*` | tout Rosetta Stone |
| `https://tracking.rosettastone.com/*` | seulement Foundations |
| `https://gaia-server.rosettastone.com/*` | seulement Fluency Builder |

### Badges

- 🟢 `temps` — POST vers `path_scores` (la requête de temps de Foundations,
  celle que RosettaStonks falsifie pour « Add Time »)
- 🟡 `scores` — GET `path_step_scores` (les scores du cours, utilisés par
  « Validate lesson »)
- 🟣 `AddProgress` / nom d'opération — requête GraphQL de gaia-server
- 🧩 `ext` — la requête vient d'une **extension** (`tabId === -1`) : c'est un
  replay de RosettaStonks (ou du sniffer lui-même). Le statut affiché sur ces
  lignes dit directement si le backend accepte les replays (`200`) ou les
  rejette (`403 « Requests from extensions are not allowed »`).

### Détail d'une requête

Clique une ligne pour voir body / headers / réponse / JSON brut, et :

- **fetch** / **cURL** — copie la requête dans le presse-papier
- **▶ Replay** — rejoue la requête depuis la popup (les host permissions de
  l'extension contournent CORS) et affiche le statut + la réponse. Pratique
  pour voir ce que le backend répond vraiment (`200` ? `403` ? erreur
  GraphQL ?).
- **🎭 Origin RS** — force `Origin: https://tracking.rosettastone.com/` au
  replay (la réécriture que fait RosettaStonks). Sert à tester si le backend
  ne rejette que l'`Origin` ou autre chose.

> ⚠️ Un replay apparaît **une seconde fois** dans la liste : la requête
> rejouée repasse par webRequest et se re-capture (taguée 🧩 `ext`). C'est
> normal, pas un doublon côté site. Pareil pour le Add Time de RosettaStonks :
> il découpe le temps en tranches ≤ 8 min → plusieurs POST identiques en apparence.

## ➕ Add Time intégré

Pas besoin de RosettaStonks pour ajouter du temps : sélectionne une requête
taguée 🟢 `temps` dans la liste, le panneau **➕ Add Time** apparaît. Indique
un nombre de minutes et clique le bouton.

Ce que fait exactement le sniffer (même recette que `FoundationsService.addTime`
dans RosettaStonks) :

1. Le total est découpé en **tranches ≤ 8 min** (`delta_time` max accepté par
   le backend — c'est la limite de RosettaStonks aussi).
2. Pour chaque tranche, le body XML capturé est re-sérialisé avec
   `<delta_time>` = taille de la tranche et `<updated_at>` = maintenant.

   > ℹ️ **Unité de `delta_time` : millisecondes.** Vérifié empiriquement :
   > demander 300 min avec une conversion erronée ÷100 → +3 min au total
   > (exactement le dixième). Une tranche pleine = `480000` (8 min), la même
   > valeur que RosettaStonks. Attention aux faux amis : les requêtes
   > capturées en cours de leçon sont des mises à jour **incrémentales** —
   > une valeur comme `18570` ne couvre qu'un fragment, pas toute la session.
3. Les tranches sont envoyées **séquentiellement** (RosettaStonks envoie tout
   en parallèle ; ici on voit la progression tranche par tranche dans le
   panneau) avec les headers capturés de la requête d'origine.
4. Le statut affiché dit `N/M OK` et la liste des codes HTTP. Un `403` =
   l'Origin a été refusé (voir ci-dessous).

### Réécriture automatique de l'Origin

Le worker enregistre un **listener webRequest bloquant** indépendant du filtre
de capture : toute requête émise par une extension (`tabId === -1`) vers
`tracking.rosettastone.com` se voit remplacer son `Origin: moz-extension://…`
par `https://tracking.rosettastone.com/`. C'est exactement le contournement du
`403 « Requests from extensions are not allowed »` que RosettaStonks applique
à ses propres requêtes — et comme c'est global, ça couvre aussi :

- les **replays** depuis la popup du sniffer (sans avoir besoin du toggle 🎭) ;
- le **Add Time intégré** ci-dessus ;
- bonus : les replays de **RosettaStonks lui-même**, si son Add Time était mort
  à cause du 403.

Le compteur « Origin réécrites » est visible en survolant l'indicateur d'état
du background. Le toggle 🎭 Origin RS reste utile pour *tester* le comportement
sans ce listener (diagnostic).

> ⚠️ Ce listener exige la permission `webRequestBlocking` et un enregistrement
> **synchrone au top-level** du worker (sinon Firefox le désenregistre quand
> l'event page se suspend). Si tu changes le worker, ne le déplace pas dans une
> fonction appelée plus tard.

## Débogage « Add Time ne marche plus »

Le backend de Rosetta Stone rejette désormais les requêtes d'extensions :

```
403 {"error":"Requests from extensions are not allowed"}
```

RosettaStonks contourne ça en réécrivant l'`Origin` sur ses propres requêtes
(règle declarativeNetRequest sous Chrome, listener webRequest bloquant sous
Firefox) — et depuis la v0.4, **le sniffer fait de même** pour toutes les
requêtes d'extensions (voir « Réécriture automatique de l'Origin »). Pour
savoir si le contournement tient toujours :

1. **Le test décisif** : garde le sniffer ouvert et clique « Add Time » dans
   RosettaStonks. Les POST émis par l'extension apparaissent tagués 🧩 `ext`.
   - `200` → RosettaStonks fonctionne (le problème est ailleurs : affichage,
     body, etc.).
   - `403` → la réécriture d'Origin ne suffit plus (ou ne s'applique pas).
2. **Isoler le header coupable** : sélectionne une requête `temps` légitime
   (taguée 🟢), replaye-la une fois sans le toggle, puis une fois avec
   **🎭 Origin RS** :
   - 403 → 200 → c'est l'`Origin`, il faut juste la réécriture ;
   - 403 → 403 → le backend regarde autre chose (cookies de session, ordre /
     valeur des headers, fingerprint Cloudflare…).
3. Compare le body capturé avec ce que RosettaStonks renvoie (onglet **JSON
   brut**, ou la console du background via `about:debugging` → « Inspecter »,
   qui loggue les requêtes envoyées).

## Notes techniques

- Capture via `webRequest.onBeforeRequest` (+`requestBody`),
  `onBeforeSendHeaders`, `onResponseStarted`, `onCompleted`.
- Les requêtes terminées sont gardées en mémoire (500 max) et persistées dans
  `storage.session` (250 dernières, bodies tronqués à 128 Ko) — la popup les
  retrouve même après un redémarrage du service worker.
- Le body des **réponses** n'est pas capturable via webRequest ; c'est le rôle
  du bouton Replay.