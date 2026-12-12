# RS Timer

Extension Firefox qui ajoute du temps sur **Rosetta Stone Foundations**.

## C'est quoi ?

Rosetta Stone limite le nombre de leçons/jours selon ton plan. L'extension capture la requête `path_scores` que l'app envoie à `tracking.rosettastone.com`, puis rejoue cette requête avec du **temps ajouté** — sans passer par une leçon ni validation.

## Installation sur Firefox

1. Récupère le fichier **`rs-timer.xpi`**
2. Lance le fichier ensuite

> Le .xpi est signé par Mozilla (canal *unlisted*), donc aucune manipulation
> de `about:config` n'est nécessaire.

## Utilisation

1. Lance une session Rosetta Stone et fais au moins une leçon (pour que l'extension capture la requête modèle)
2. Ouvre le popup de l'extension → le statut doit afficher « template capturé »
3. Entre le nombre de minutes → **Add Time**

**PS :** Lors d'un ajout de temps, laisse la popup ouverte.
> L'ajout peut se faire n'importe où (y compris si rosetta n'est pas ouvert, tant que le token est présent sur l'extention). Je recommande de le faire depuis le menu principal,
> pour voir le temps ajouté en direct (rafraîchis avec F5).
