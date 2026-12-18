# SurveyPad

Application de relevé et de chiffrage de chantiers de revêtements de sol : dossiers, relevé sur tablette
(y compris hors ligne), devis et révisions, tarifs, équipe et SLA.

```
apps/api          API REST Fastify + Drizzle + PostgreSQL
apps/web          Interface React + Vite (tablette et PC)
packages/engine   Moteur de prix, géométrie, pertes et SLA, partagé par l'API et l'interface
netlify/api.mts   L'API sous forme de fonction Netlify
scripts/          Lancement en local et build Netlify
```

L'interface est en anglais ; la documentation est en français.

## Démarrer en local

Prérequis : Node 22+ et PostgreSQL 16+.

```bash
npm install
npm run db:seed      # migrations + données de démonstration
npm run dev          # API http://127.0.0.1:8787 + interface http://127.0.0.1:5173
```

Les comptes de démonstration sont définis dans `apps/api/src/db/demo.ts`.

| Variable | Rôle |
|---|---|
| `DATABASE_URL` | Base PostgreSQL. |
| `SURVEYPAD_JWT_SECRET` | Secret qui signe les sessions. Obligatoire hors développement. |
| `PORT`, `HOST` | Adresse de l'API (8787 par défaut). |
| `FILES_DIR` | Dossier des photos et PDF (`.data/files` par défaut), à sauvegarder avec la base. |
| `SMTP_URL`, `MAIL_FROM` | Envoi des e-mails. Sans eux, l'envoi est enregistré mais aucun e-mail ne part. |
| `COMPANY_NAME`, `COMPANY_ADDRESS`, `COMPANY_PHONE`, `COMPANY_TERMS_URL` | En-tête et conditions du PDF de devis. |

`npm run build` puis `npm start` servent l'API et l'interface sur le même port.

Tests : `npm test` (base `surveypad_test`, ou `TEST_DATABASE_URL`). Types : `npm run typecheck`.

## Déployer sur Netlify

`netlify.toml` contient toute la configuration. L'interface est servie comme site statique et l'API
tourne dans une seule fonction, sur le chemin `/api/*`. Les photos et PDF sont stockés dans Netlify Blobs.

Variables d'environnement du site :

| Variable | Rôle |
|---|---|
| `DATABASE_URL` | URL **poolée** d'un PostgreSQL hébergé (par exemple Neon). |
| `SURVEYPAD_JWT_SECRET` | Obligatoire : longue chaîne aléatoire. |
| `SURVEYPAD_SEED_DEMO=1` | Charge les données de démonstration au build. À retirer dès qu'il y a de vrais comptes. |
| `SMTP_URL`, `MAIL_FROM`, `COMPANY_*` | Comme en local. |

À chaque build, `scripts/netlify-build.mjs` applique les migrations, construit l'interface puis
empaquette l'API avec esbuild. Le build échoue si la base ou le secret manquent.

Limites de Netlify : 6 Mo par requête et 10 secondes par appel de fonction sur l'offre gratuite.

Décisions d'implémentation : voir `docs/decisions.md`.
