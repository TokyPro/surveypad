# Décisions d'implémentation

Écarts par rapport au plan de refonte (`.omc/plans/refonte-surveypad.md`) et raisons.

## API : Fastify plutôt que NestJS

Le plan proposait NestJS. L'API est construite avec Fastify 5 + Zod, en TypeScript strict,
modules par domaine (auth, jobs, quotes, rates, settings, admin, templates). Raison : les
décorateurs NestJS demandent `emitDecoratorMetadata`, que `tsx`/esbuild ne produit pas, ce qui
impose une étape de build supplémentaire pour un gain nul ici. Les routes, les schémas et les
règles restent ceux du plan (REST, OpenAPI possible via les schémas Zod).

## Authentification : fournisseur local en attendant Entra ID

Le plan cible Entra ID. En attendant les accès Azure/Crown, l'API embarque une authentification
e-mail + mot de passe (scrypt, sel par compte) qui émet un JWT HS256 (cookie httpOnly
`sp_session`, aussi accepté en `Authorization: Bearer`). Le compte est relu en base à chaque
requête : désactivation ou changement de rôle immédiats. Le remplacement par Entra ID consiste
à échanger la vérification du mot de passe contre la validation du jeton Microsoft dans
`lib/auth.ts` — les routes et les droits ne changent pas.

## Pièces : un document JSONB versionné plutôt que quatre tables

`rooms.data` contient la pièce complète (schéma Zod du moteur), avec `version` pour la
détection de conflit. Le moteur lit et chiffre toujours la pièce entière ; aucune requête ne
porte sur un sous-élément. Les tables `room_openings`, `room_tasks`, `room_obstacles` du plan
seront ajoutées seulement si un besoin de requêtes ou de statistiques apparaît.

## Empreinte du relevé sur chaque révision

Chaque révision stocke `survey_hash` (empreinte SHA-256 des pièces + des réglages de prix au
moment du chiffrage). L'envoi refuse une révision si le relevé ou les réglages ont changé
depuis. C'est ce qui applique « un relevé modifié doit être validé de nouveau » sans dépendre
de la seule discipline de l'interface.

## Tarifs figés par révision

Chaque révision enregistre la table des tarifs utilisés (`pinned_rates`). À la création d'une
révision, seules les tâches déjà présentes dans les lignes de la révision précédente sont
figées ; les tâches ajoutées après prennent le tarif actif du jour. C'est la règle de
`rates.js:2012` du plan (§2).

## Approbation liée au montant

L'approbation enregistre le total approuvé (`approved_total`). Un recalcul qui change le total
efface l'approbation ; l'envoi compare le montant approuvé au total courant. Un accord donné
« pour ce prix exact » ne peut donc pas couvrir un prix différent.

## Mails : SMTP, ou simple enregistrement

`send` vérifie tous les blocages, produit le PDF, appelle `Mailer.send`, puis fige la révision et
écrit une ligne `outbox`. Avec `SMTP_URL`, le message part avec le PDF joint ; sans, le mailer
`dev-outbox` ne fait qu'enregistrer et l'écran l'indique. Une révision n'est marquée « envoyée »
que si le serveur de messagerie accepte le message. Microsoft Graph serait un autre `Mailer`.

## PDF : pdfkit plutôt que Playwright

Le plan prévoyait Playwright, qui impose un navigateur complet sur le serveur. Le devis est un
document simple : pdfkit suffit. Le fichier envoyé est conservé (`quote_revisions.pdf_key`) et
resservi tel quel ; il n'est jamais régénéré. Les conditions imprimées sont provisoires.

## Fichiers : disque local derrière une interface

Photos et PDF vont dans `FILES_DIR` par l'interface `Storage` ; Azure Blob en sera une autre
implémentation. Les noms sont générés par le serveur et le type est lu dans le contenu.

## Hors ligne : un seul chemin d'enregistrement

Une pièce s'enregistre toujours d'abord dans IndexedDB, puis la file l'envoie, avec ou sans réseau :
il n'y a pas de second code rarement essayé. La tablette choisit les identifiants (`version: 0` crée
la pièce), et renvoyer le même contenu ne crée ni doublon ni conflit. Les données en attente sont
liées au compte : elles restent sur l'appareil après déconnexion, les copies de lecture sont effacées.

## Dates et jours fériés

Les délais sont calculés en `Europe/London` par le moteur (Luxon). Les jours fériés viennent du
fichier officiel gov.uk (`apps/api/src/db/data/bank-holidays.json`), pour les trois régions et
toutes les années publiées — l'Écosse est donc couverte, contrairement à l'ancien outil.

## Données de démonstration

`db:seed` (`apps/api/src/db/demo.ts`) reprend les données de la page « SurveyPad demo » : comptes,
agences, tarifs, catalogue produits, modèle à prix fixe et 7 dossiers, datés par rapport au jour du
chargement. Tous ces prix sont inventés ; les vrais tarifs de Crown s'importent avant tout usage réel.
Le script n'ajoute que ce qui manque et archive le barème « Demo rate book » s'il est encore en place.
Les montants de J-24098, J-24114 et J-24117 sont ceux de la page, au centime ; un test le vérifie.
Comme dans la page, le type de support et le contrôle amiante manquent : à remplir avant un envoi.

Les produits (`products`) sont une simple liste de prix consultable : choisir un produit dans une pièce
recopie son coût. Il n'y a pas encore d'écran d'import pour eux.

## Marque

Le logo (`packages/engine/src/logo.ts`) est le tracé exact de la page, commun à l'interface et au PDF.
Les polices sont les mêmes : Barlow Condensed, IBM Plex Sans et IBM Plex Mono (Google Fonts). Le PDF
garde Helvetica pour son texte.

## Import de tarifs en Excel ou CSV

Le serveur lit le classeur (`lib/workbook.ts`, feuille contenant « Task or material ») et renvoie des
lignes ; l'interface les affiche dans le même éditeur que le CSV. Les lignes illisibles sont listées.
Le format a été essayé sur un classeur de test, pas encore sur le vrai classeur de Crown.

## Numérotation et montants

Numéros de dossier par séquence PostgreSQL (`job_number_seq`, départ 1001). Les totaux,
lignes et coûts sont stockés en JSONB (valeurs numériques calculées par le moteur, arrondi
binaire reproduit à l'identique du plan §4) ; les colonnes de montants de premier niveau
(`approved_total`, `rate_items.cost`) sont en `numeric(14,2)`. Le passage au décimal exact
reste un choix séparé à valider par Crown.
