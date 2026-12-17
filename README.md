# SurveyPad — refonte (monorepo)

Application de relevé et de chiffrement pour Crown FM, reconstruite à partir du plan
`.omc/plans/refonte-surveypad.md` (étape 1 « Moteur » terminée, étape 2 « Socle » et
début des étapes 3 à 5 en place : dossiers, relevé, devis, révisions, approbation).

```
apps/api          API REST Fastify + Drizzle + PostgreSQL (prix qui fait foi, droits, SLA, révisions, audit)
apps/web          Interface React + Vite (tablette / PC, thème clair et sombre)
packages/engine   Moteur de prix, géométrie, pertes, SLA : fonctions pures, partagées API + web
scripts/dev.mjs   Lance l'API et le web ensemble
```

## Démarrer en local

Prérequis : Node 22+, PostgreSQL 16+ accessible. Par défaut l'API utilise
`postgres://postgres:admin@127.0.0.1:5432/surveypad` (surcharger avec `DATABASE_URL`).

```bash
npm install
npm run db:seed      # migrations + données de démo (barème, jours fériés gov.uk, comptes)
npm run dev          # API http://127.0.0.1:8787 + web http://127.0.0.1:5173
```

Comptes de démonstration (mot de passe `surveypad-demo`, surcharger avec `SEED_PASSWORD`) :

| Compte | Rôle | Branche |
|---|---|---|
| admin@surveypad.local | admin | South |
| manager@surveypad.local | manager | South |
| surveyor@surveypad.local | surveyor | South |
| surveyor2@surveypad.local | surveyor | North |

Variables : `DATABASE_URL`, `PORT` (8787), `HOST`, `SURVEYPAD_JWT_SECRET` (secret de session,
à définir hors développement), `SURVEYPAD_AUTO_MIGRATE=0` pour ne pas migrer au démarrage.

Tests : `npm test` (26 tests moteur + 9 tests API sur la base `surveypad_test`,
`TEST_DATABASE_URL` pour la changer). Vérification de types : `npm run typecheck`.

## Ce qui fonctionne

- **Socle** : comptes, rôles (surveyor / manager / admin), branches, session signée (JWT + cookie
  httpOnly, compte relu à chaque requête), journal d'audit en ajout seul, réglages versionnés,
  jours fériés officiels gov.uk pour l'Angleterre/Pays de Galles, l'Écosse et l'Irlande du Nord.
- **Dossiers** : demande, planification, annulation, clôture, suppression (jamais envoyé pour un
  surveyor/manager, toujours pour un admin), numérotation par séquence PostgreSQL, SLA calculé
  sur le premier envoi (heure de Londres, jours fériés par région), contrôle de version optimiste.
- **Relevé** : pièces et escaliers stockés avec numéro de version, conflits signalés sans
  écrasement silencieux, validation refusée tant qu'il manque un coût ou un état de support,
  passage automatique en « à revalider » si une pièce change après validation.
- **Devis** : chiffrage par le moteur partagé, 3 modes (standard, prix fixe sur modèle, devis
  Excel), approbation obligatoire sous le seuil de contribution **pour ce montant exact** (elle
  tombe si le prix change), envoi qui fige la révision et sa copie du relevé, acceptation,
  révisions (10 max) qui conservent les tarifs des tâches déjà chiffrées, suppression d'un
  brouillon qui remet le dossier dans son état précédent.
- **Tarifs** : books versionnés, import CSV avec aperçu (ajoutées / modifiées / retirées /
  tâches automatiques manquantes), création d'un brouillon puis activation ; un import ne
  remplace jamais le tarif actif.
- **Interface** : connexion, liste des dossiers avec SLA, fiche dossier (détails, relevé avec
  éditeur complet et aperçu de prix local, devis avec lignes/totaux/contribution/actions,
  historique + audit), tarifs, réglages et modèles à prix fixe.

## Ce qui reste à faire (plan §7)

- Étape 2 : déploiement Azure, CI, connexion Entra ID (l'authentification locale est un
  fournisseur de développement derrière la même interface), rôles vérifiés route par route
  (fait) et tests de droits exhaustifs.
- Étape 4 : croquis sur grille (l'éditeur gère largeur × longueur ; le champ `outline` et le
  solveur géométrique sont dans le moteur mais pas encore dessinés), photos et fichiers
  (table `files` non créée), mode hors ligne (IndexedDB + file d'envoi), import de plan, dictée,
  signature.
- Étape 5 : PDF du devis (Playwright), envoi réel des e-mails (Microsoft Graph — aujourd'hui
  l'envoi écrit dans `outbox` avec le mailer de développement), exports Acumatica (fonctions
  prêtes dans le moteur, pas encore exposées en route), portail d'acceptation client.
- Étape 6 : Job Sheet, Stock Sheet, paie des poseurs, RAMS, COSHH, archives.
- Étape 7 : alertes SLA, rapport hebdomadaire, SharePoint, API Acumatica, IA.
- Import Excel (`.xlsx`) : l'import de tarifs lit le CSV ; le classeur Crown devra être converti
  ou lu avec une bibliothèque xlsx.
- Reprise des sauvegardes JSON de l'ancien outil (`tools/legacy-import`).

## Décisions d'implémentation (écarts au plan)

Voir `docs/decisions.md`.
