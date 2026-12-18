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
npm run db:seed      # migrations + données de la démo + jours fériés gov.uk
npm run dev          # API http://127.0.0.1:8787 + web http://127.0.0.1:5173
```

`db:seed` charge les données de la page de démonstration et peut être relancé : il n'ajoute que ce qui manque.

| Compte | Rôle | Mot de passe |
|---|---|---|
| admin@surveypad.local | admin | `demo-admin` |
| dan.morris@surveypad.local | surveyor | `demo-surveyor` |
| kerry.walsh@surveypad.local | surveyor | `demo-surveyor` |
| lee.grant@surveypad.local | surveyor | `demo-surveyor` |

Il crée aussi 8 agences, 96 tarifs, 675 produits, un modèle à prix fixe et 7 dossiers (J-24098 à J-24120).
**Ces mots de passe sont connus : les changer avant d'ouvrir le serveur à d'autres.**
L'interface est entièrement en anglais ; la documentation reste en français.

Variables : `DATABASE_URL`, `PORT` (8787), `HOST`, `SURVEYPAD_JWT_SECRET` (secret de session,
à définir hors développement), `SURVEYPAD_AUTO_MIGRATE=0` pour ne pas migrer au démarrage.

| Variable | Rôle |
|---|---|
| `FILES_DIR` | Dossier des photos et des PDF envoyés (`.data/files` par défaut). **À sauvegarder avec la base.** |
| `SMTP_URL`, `MAIL_FROM` | Serveur d'envoi, ex. `smtps://compte:secret@smtp.exemple:465`. Sans lui, l'envoi est enregistré mais aucun e-mail ne part, et l'écran le signale. |
| `COMPANY_NAME`, `COMPANY_ADDRESS`, `COMPANY_PHONE`, `COMPANY_TERMS_URL` | En-tête et conditions du PDF (lignes d'adresse séparées par `\|`). |

Après `npm run build`, `npm start` sert l'API **et** l'interface sur le même port. Le mode hors
ligne complet (ouverture sans réseau) n'existe que sur cette version, en HTTPS ou sur `localhost` ;
`npm run dev` n'installe pas le service worker.

Tests : `npm test` (moteur et API, sur la base `surveypad_test`,
`TEST_DATABASE_URL` pour la changer). Vérification de types : `npm run typecheck`.

## Déployer sur Netlify

Le dépôt est prêt pour Netlify (`netlify.toml`) : l'interface est servie comme site statique et toute
l'API tourne dans une seule fonction (`netlify/functions/api.mts`, chemin `/api/*`), qui reprend
les routes Fastify sans les modifier. Les photos et PDF vont dans **Netlify Blobs** (store
`surveypad-files`). Il faut un PostgreSQL hébergé : **Netlify DB** (Neon) fournit `NETLIFY_DATABASE_URL`
tout seul. Sinon, renseigner `DATABASE_URL` avec l'URL *poolée* d'un autre fournisseur.

1. Créer le site depuis ce dépôt (Git) : base = racine, la commande et le dossier publié viennent de `netlify.toml`.
2. Variables d'environnement (portée build **et** functions) :

| Variable | Rôle |
|---|---|
| `SURVEYPAD_JWT_SECRET` | Obligatoire. Chaîne aléatoire longue, signe les sessions. |
| `DATABASE_URL` | Seulement sans Netlify DB. |
| `SURVEYPAD_SEED_DEMO=1` | Charge les données de démonstration au build. **À retirer** dès qu'il y a de vrais comptes : les mots de passe de démo sont publics. |
| `SMTP_URL`, `MAIL_FROM`, `COMPANY_*` | Comme en local. |
| `DB_POOL_MAX` | Connexions par instance de fonction (3 par défaut). |

3. Chaque build applique les migrations (`scripts/netlify-build.mjs`) avant de construire l'interface ; il
   échoue si la base ou le secret manquent.

Limites de Netlify à connaître : une requête ne peut pas dépasser 6 Mo (les photos sont réduites sur la
tablette, donc ça passe ; un fichier plus lourd (classeur de tarifs, devis Excel) sera refusé) et une fonction s'arrête
après 10 s par défaut (26 s sur demande au support / offres payantes) : surveiller le chiffrage et les PDF
des gros dossiers.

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
- **Tarifs** : books versionnés, import Excel (`.xlsx`) ou CSV avec aperçu (ajoutées / modifiées / retirées /
  tâches automatiques manquantes), création d'un brouillon puis activation ; un import ne
  remplace jamais le tarif actif.
- **Photos** : par pièce, réduites sur la tablette (2000 px, sans position GPS), refusées sur site
  sécurisé ; une photo retirée reste conservée pour les devis déjà envoyés.
- **Hors ligne** : dossiers ouverts consultables, relevé, nouvelles pièces et photos enregistrés sur
  l'appareil puis envoyés au retour du réseau ; conflit affiché champ par champ, rien n'est écrasé.
  Valider, chiffrer et envoyer exigent le réseau.
- **Documents** : PDF du devis joint à l'e-mail et conservé à l'identique, exports Acumatica
  (A, B, C, E, F, G, H et budget) en CSV.
- **Interface** : connexion, liste des dossiers avec SLA, fiche dossier (détails, relevé avec
  éditeur complet et aperçu de prix local, devis avec lignes/totaux/contribution/actions,
  historique + audit), tarifs, réglages et modèles à prix fixe.

## Ce qui reste à faire (plan §7)

- Étape 2 : déploiement Azure, CI, connexion Entra ID (l'authentification locale est un
  fournisseur de développement derrière la même interface), rôles vérifiés route par route
  (fait) et tests de droits exhaustifs.
- Étape 4 : croquis sur grille (l'éditeur gère largeur × longueur ; le champ `outline` et le
  solveur géométrique sont dans le moteur mais pas encore dessinés), perte proposée selon le format (`suggestWaste` existe dans le moteur,
  pas dans l'écran), import de plan, dictée, signature, essais sur une vraie tablette.
- Étape 5 : **conditions du PDF à remplacer par celles de Crown** (`apps/api/src/lib/quote-pdf.ts`),
  envoi par Microsoft Graph si SMTP ne convient pas, portail d'acceptation client.
- Étape 6 : Job Sheet, Stock Sheet, paie des poseurs, RAMS, COSHH, archives.
- Étape 7 : alertes SLA, rapport hebdomadaire, SharePoint, API Acumatica, IA.
- Reprise des sauvegardes JSON de l'ancien outil (`tools/legacy-import`).

## Décisions d'implémentation (écarts au plan)

Voir `docs/decisions.md`.
