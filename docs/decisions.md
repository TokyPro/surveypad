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

## Mails : outbox et mailer de développement

`send` vérifie tous les blocages, appelle `Mailer.send`, puis fige la révision et écrit une
ligne `outbox`. Le mailer de développement (`dev-outbox`) ne fait qu'enregistrer le message ;
brancher Microsoft Graph revient à fournir une autre implémentation de `Mailer` dans
`lib/deps.ts`. Une révision n'est marquée « envoyée » que si le mailer répond.

## Dates et jours fériés

Les délais sont calculés en `Europe/London` par le moteur (Luxon). Les jours fériés viennent du
fichier officiel gov.uk (`apps/api/src/db/data/bank-holidays.json`), pour les trois régions et
toutes les années publiées — l'Écosse est donc couverte, contrairement à l'ancien outil.

## Barème de démonstration

Le seed crée un barème « Demo rate book » avec des coûts d'exemple (5 £/m² main-d'œuvre,
2 £/m² consommables) pour que l'application soit utilisable dès l'installation. Il doit être
remplacé par le vrai barème Crown via l'import CSV avant tout usage réel.

## Import de tarifs en CSV

L'import lit un CSV (`task,unit,category,cost,basis,group,note`) avec aperçu avant création
d'un brouillon, puis activation. La lecture directe d'un `.xlsx` viendra avec une bibliothèque
dédiée ; le format de colonnes est prévu pour un export Excel en CSV.

## Numérotation et montants

Numéros de dossier par séquence PostgreSQL (`job_number_seq`, départ 1001). Les totaux,
lignes et coûts sont stockés en JSONB (valeurs numériques calculées par le moteur, arrondi
binaire reproduit à l'identique du plan §4) ; les colonnes de montants de premier niveau
(`approved_total`, `rate_items.cost`) sont en `numeric(14,2)`. Le passage au décimal exact
reste un choix séparé à valider par Crown.
