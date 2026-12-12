# RS Timer

Extension Firefox qui ajoute du temps sur **Rosetta Stone Foundations**.

## C'est quoi ?

Rosetta Stone limite le nombre de leçons/jours selon ton plan. L'extension capture la requête `path_scores` que l'app envoie à `tracking.rosettastone.com` (avec le score, les bonnes/mauvaises réponses et un `delta_time` en millisecondes), puis rejoue cette requête avec du **temps ajouté** — sans passer par une leçon ni validation.

## À quoi ça sert ?

Tu entres un nombre de minutes dans le popup → l'extension découpe le temps en tranches de 30 000 ms (limite acceptée par le serveur) et envoie les requêtes directement. Le compteur de temps de ton compte augmente comme si tu avais fait la leçon.

## Installation sur Firefox

1. Récupère le fichier **`rs-timer.xpi`**
2. Ouvre Firefox → `about:addons`
3. Clique sur l'engrenage ⚙ en haut à gauche → **« Installer un module depuis un fichier… »**
4. Sélectionne `rs-timer.xpi`
5. Redémarre Firefox

> Le .xpi est signé par Mozilla (canal *unlisted*), donc aucune manipulation
> de `about:config` n'est nécessaire.

## Utilisation

1. Lance une session Rosetta Stone et fais au moins une leçon (pour que l'extension capture la requête modèle)
2. Ouvre le popup de l'extension → le statut doit afficher « template capturé »
3. Entre le nombre de minutes → **Add Time**

> **PS :** L'envoi tourne dans le background : tu peux fermer la popup juste après
> avoir cliqué sur Add Time, elle continue jusqu'au bout. L'ajout peut se faire
> n'importe où dans l'application — je recommande de le faire depuis le menu principal,
> pour voir le temps ajouté en direct (rafraîchis avec F5).