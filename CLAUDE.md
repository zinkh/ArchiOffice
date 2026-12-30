# ArchiOffice — AI Assistant Guide

## Project Overview

**ArchiOffice** is a SaaS management platform for French architectural offices. It covers the full project lifecycle: proposals, tenders, invoices, CCTP/DPGF technical specifications, Gantt planning, meeting reports, cadastral maps, and PLU urban-planning zone queries. The app targets a **French-speaking audience** and uses French architectural terminology throughout.

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React 19, TypeScript 7, Vite 6, Tailwind CSS 4 |
| Backend | Express 4 (Node 22), served from `server.ts` |
| Database | Supabase (PostgreSQL), Dexie (IndexedDB for offline) |
| AI | Google Gemini (`@google/genai`) |
| Maps | MapLibre GL, IGN APICARTO, Géorisques API |
| Charts | Recharts, D3 |
| Exports | jsPDF, docx, xlsx, file-saver, fast-xml-parser |
| i18n | i18next + react-i18next |
| Auth | Supabase Auth (JWT), ProtectedRoute wrapper |
| Protocol | Remote MCP Streamable HTTP + OAuth (module d'agents, dépôt privé facultatif); see MCP.md |

## Repository Layout

```
/
├── server.ts            # Express backend (~5 000 lines) — API + static serving
├── mcp-server.ts        # Legacy stdio/SQLite prototype; remote connector is in packages/
├── index.html           # Vite HTML entry point
├── vite.config.ts       # Vite config (path alias @/*, HMR toggle)
├── tsconfig.json        # TypeScript config (ES2022, ESNext, react-jsx)
├── postcss.config.js
├── proxy.json           # Platform routing config (no active endpoints — the former
│                         # unauthenticated /api-proxy/** passthrough to Google's
│                         # Generative Language API was removed, 2026-08 compliance
│                         # pass: nothing in src/ ever called it, and all Gemini
│                         # calls already go through governed /api/ai/* endpoints)
├── Dockerfile
├── .env.example
├── supabase/
│   ├── schema.sql       # Full DB schema (655 lines)
│   └── migrate_*.sql    # Incremental migrations
└── src/
    ├── main.tsx         # React mount, auth interceptor
    ├── App.tsx          # Router, layout, sidebar, header (~573 lines)
    ├── UserContext.tsx  # Auth context + user state
    ├── i18n.ts          # All translations (FR/EN, ~52 KB)
    ├── types.ts         # Shared TypeScript interfaces (~16 KB)
    ├── index.css        # Global Tailwind + custom styles
    ├── db.ts            # Dexie schema
    ├── pages/           # One file per route (28 pages)
    ├── components/      # Reusable UI components (27 files)
    ├── components/pro/  # CCTP, DPGF, Lots editors
    ├── hooks/           # useCCTP, useDPGF, useSettings
    ├── lib/             # api.ts, supabase.ts, sync.ts, export helpers
    ├── services/        # documentService.ts, userService.ts
    └── types/           # cctp.ts, dpgf.ts
```

## Development Workflow

### Prerequisites

- Node.js 22+
- Environment variables set (copy `.env.example` → `.env`)

### Running Locally

```bash
npm install          # Install dependencies (uses legacy-peer-deps)
npm run dev          # Start server (tsx server.ts) — serves Vite dev + API
```

The single `server.ts` process:
1. Spawns Vite as a child process for frontend hot-reload
2. Proxies `/api-proxy/**` to the Google Generative Language API
3. Serves all `/api/**` REST endpoints
4. Falls back to the React SPA for all other routes

### Build

```bash
npm run build        # vite build → dist/, copies proxy.json, compiles the server → dist-api/ (scripts/build-server.mjs)
npm run start        # Production: node dist-api/server.mjs (serves dist/ as static; `start:tsx` runs the sources)
npm run preview      # Preview built output with Vite
```

### Type Checking (Lint)

```bash
npm run lint         # tsc --noEmit — TypeScript type check only
```

There is **no ESLint, no Prettier, no commit hooks**. Keep code consistent with surrounding style manually.

## Environment Variables

| Variable | Required | Purpose |
|---|---|---|
| `GEMINI_API_KEY` | One AI key required | Google Gemini (the default provider) |
| `ANTHROPIC_API_KEY` | Optional | Claude, when a tenant or the instance runs on Anthropic |
| `MISTRAL_API_KEY` | Optional | Mistral (French, EU-hosted) |
| `NOMIC_API_KEY` | Optional | Nomic Platform (`nk-…`) : lecture des plans/DCE (Nomic Parse) et génération du CCTP (Nomic Extract). Sans elle, seul le moteur local existe |
| `NOMIC_API_URL` / `DOCUMENT_PARSER` | Optional | Hôte de l'API Nomic (défaut `https://api-atlas.nomic.ai`) ; moteur de lecture par défaut de l'instance (`local` ou `nomic`), surclassé par le réglage `/admin` |
| `AI_PROVIDER` / `AI_MODEL` | Optional | Instance-wide provider/model default, overridable at runtime from `/admin` (`gemini` + `gemini-3-flash-preview` when unset) |
| `AI_PRICE_MARKUP` | Optional | Operator margin over each model's real cost (default `1.3333`) |
| `VITE_SUPABASE_URL` | Yes | Supabase URL (injected into frontend at build time) |
| `VITE_SUPABASE_ANON_KEY` | Yes | Supabase anon key (frontend) |
| `SUPABASE_URL` | Yes (backend) | Supabase URL for server-side calls |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes (backend) | Supabase service role key (bypasses RLS) |
| `APP_URL` | Yes | Deployed app base URL |
| `SMTP_HOST/PORT/USER/PASS` | Optional | Email via Nodemailer |
| `GEORISQUES_TOKEN` | Optional | French geological risk API |
| `ADEME_RGE_DATASET` | Optional | Nom du jeu de données ADEME des entreprises RGE (défaut `liste-des-entreprises-rge-2`), lu par l'import de qualifications |
| `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` | Optional | Web Push (PWA notifications). Generate once per instance with `node scripts/generate-vapid-keys.mjs`; unset means Web Push is off and nothing else breaks |
| `VAPID_SUBJECT` | Optional | Contact address the push service uses to reach the operator (`mailto:` or `https:`). Falls back to `APP_URL` |
| `AGENT_MAIL_INBOX_HOST/PORT/USERNAME/PASSWORD` | Optional | Shared IMAP mailbox for inbound "forward an email to an agent" (`server/agentMailInbox.ts`) — job inactive unless all four are set |
| `AGENT_MAIL_INBOX_ALIAS_DOMAIN` | Optional | Fallback domain for the `agents+<slug>@…` alias, used only by a tenant that has not set its own (`settings.mail_inbox_domain`, `/settings` > Agents IA) |
| `AGENT_MAIL_INBOX_FOLDER` / `AGENT_MAIL_INBOX_POLL_MINUTES` | Optional | IMAP folder polled (default `INBOX`) and poll cadence in minutes (default 3) |
| `DOE_REMINDERS_INTERVAL_HOURS` | Optional | Cadence du cycle des relances automatiques de l'atelier DOE (défaut 6 h) |
| `TIERS_REMINDERS_INTERVAL_HOURS` | Optional | Cadence des relances et alertes des pièces administratives des entreprises, sous-traitants et cotraitants (défaut 6 h ; `server/tiers/service.ts`, écran `/documents-entreprises`, portail `/pieces/:token`) |
| `VALIDATION_REMINDERS_INTERVAL_HOURS` | Optional | Cadence des relances des circuits de validation (étapes en retard, défaut 6 h ; `server/validationCircuits.ts`, voir `.claude/rules/chantier-visa.md`) |
| `COURRIER_REMINDERS_INTERVAL_HOURS` | Optional | Cadence des rappels d'accusés de réception non revenus 15 jours après le dépôt d'un recommandé (défaut 6 h ; `server/courrierReminders.ts`, voir `.claude/rules/courrier.md`) |
| `SYNC_LOG_RETENTION_DAYS` / `SYNC_LOG_RETENTION_INTERVAL_HOURS` | Optional | Rétention de `sync_log` (`server/syncLogRetention.ts`) : durée de conservation (défaut 30 jours) et cadence de la purge (défaut 24 h). Cloud et Postgres local d'Electron. Voir `.claude/rules/plateforme-pwa-electron.md` |
| `MEMBERSHIP_CACHE_TTL_MS` | Optional | Durée (ms) du cache des adhésions et rôles par personne (`server/tenantMemberships.ts`, défaut 30 000 ; `0` le désactive). Réduit les requêtes API Supabase, donc les journaux facturés. Un changement fait par CE processus vide le cache aussitôt ; un changement fait par une autre instance ou à la main en base s'applique au plus tard à l'expiration. Voir `.claude/rules/equipe-tenants.md` |
| `DESKTOP_MAX_UPLOAD_MB` / `DESKTOP_UPLOAD_DIR` | Optional | Synchronisation desktop : taille maximale d'un fichier déposé par morceaux (défaut 200 Mo, le fichier est relu en mémoire à la fin) et dossier temporaire des morceaux (défaut : dossier temporaire du système) |
| `VITE_TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | Optional | Cloudflare Turnstile sur connexion, inscription et mot de passe oublié. Clé de site (frontend, injectée au build) et clé secrète (backend, `server/turnstile.ts`). Sans elles, aucun captcha. La même clé secrète se saisit aussi dans Supabase (Authentication > Attack Protection) pour la connexion par mot de passe. Le client Electron (lien au cloud, reconnexion, bascule : `server/cloudLinkRoutes.ts`, `server/localCloudUpgrade.ts`) relaie le jeton du widget à Supabase : son build doit donc embarquer `VITE_TURNSTILE_SITE_KEY`, et le widget doit autoriser le nom d'hôte `127.0.0.1` |
| `VITE_UMAMI_WEBSITE_ID` | Optional | Identifiant du site dans Umami Cloud (région UE), injecté au build : mesure des pages publiques et des outils utilisés (`src/lib/analytics.ts`). Vide, aucune mesure. Jamais de mesure dans le client Electron hors ligne. N'envoyer que des noms fixes de la liste, jamais une adresse réelle, un jeton, un nom ni un identifiant ; toute nouvelle route à mesurer s'ajoute à `APP_TOOLS` |
| `MFA_REQUIRED_FOR_ADMINS` | Optional | Double authentification (TOTP) obligatoire pour les administrateurs du cabinet servi, facultative pour les autres rôles (`server/adminMfaPolicy.ts`, middleware `/api`) : active par défaut, `false` la coupe (interrupteur de secours). Un administrateur du cabinet actif sans facteur vérifié reçoit 403 `MFA_ENROLLMENT_REQUIRED` partout sauf `/api/me` et `/api/health`, et l'interface affiche l'inscription. Voir `.claude/rules/equipe-tenants.md` |
| `MFA_EMAIL_RECOVERY` | Optional | Récupération de la double authentification par code e-mail (`server/mfaEmailRecovery.ts`) : active par défaut, `false` la coupe (interrupteur de secours). Exige `SMTP_HOST/USER/PASS`. Voir `.claude/rules/equipe-tenants.md` |
| `REQUEST_WATCH_PER_MINUTE` / `REQUEST_WATCH_PER_HOUR` | Optional | Surveillance du volume de requêtes par personne ou jeton (`server/requestWatch.ts`, monté dans le middleware `/api` de `server.ts`) : plafonds par minute (défaut 600) et par heure (défaut 12 000), refus 429 `RATE_LIMITED_VOLUME` et alerte aux administrateurs de la plateforme et du cabinet (aussi dans `admin_audit_log`, action `security.*`). Une alerte « warning » part dès `REQUEST_WATCH_WARN_RATIO` du plafond (défaut 0,5), sans refus. Les appareils desktop ont un plafond multiplié par 5 |
| `REQUEST_WATCH_DISTINCT_IDS_10MIN` | Optional | Détection d'énumération : nombre d'identifiants (UUID) distincts visités en 10 minutes par une même personne (défaut 1 500) |
| `REQUEST_WATCH_AUTH_FAILURES` | Optional | Jetons invalides par IP en 15 minutes avant blocage 429 `AUTH_RATE_LIMITED` (défaut 30) |
| `INDEX_BTP_SYNC_JOUR` / `INSEE_BDM_URL` | Optional | Synchronisation mensuelle des index BTP de l'INSEE (révision et actualisation des prix, `server/indexBtpInsee.ts`) : jour de parution du mois, à 12 h (défaut 15, `0` la coupe ; retentée chaque jour tant que la nouvelle période manque) et base du service SDMX de la BDM (défaut `https://bdm.insee.fr/series/sdmx`, gratuit, sans clé). Voir `.claude/rules/chantier-det-rdt.md` |
| `AGENT_HISTORY_RETENTION_INTERVAL_HOURS` | Optional | Cadence (heures, défaut 24) de la purge des discussions d'agents archivées plus anciennes que la durée réglée par le cabinet (`settings.agent_history_retention_days`, sans limite par défaut ; `server/agentHistoryRetention.ts`, voir `.claude/rules/agents-mcp.md`) |
| `PORT` | Optional | Server port (default 8080 in Docker) |
| `DISABLE_HMR` | Optional | Set `true` to disable Vite HMR |

`VITE_SUPABASE_*` variables are embedded into the frontend bundle at build time via `vite.config.ts`.

## Database

### Supabase / PostgreSQL

The schema lives in `supabase/schema.sql`. Key tables:

| Table | Description |
|---|---|
| `tenants` | Multi-tenant root — each cabinet d'architecture is one tenant |
| `profiles` | User accounts linked to `auth.users` — l'identité (une ligne par personne) |
| `tenant_memberships` | Appartenance personne × cabinet et rôle tenu dans ce cabinet — un architecte peut exercer dans plusieurs structures |
| `projects` | Architectural projects |
| `proposals` | Client proposals (devis) |
| `tenders` | Market opportunities (appels d'offres) |
| `invoices` | Factures (Factur-X EN 16931 compliant) |
| `articles_type` | Bibliothèque d'ouvrages du cabinet (article, prix courant, classement, provenance) |
| `article_prix_observations` | Prix constatés par article, sans écraser le prix courant |
| `ref_sfb_elements`, `ref_corps_etat`, `ref_dtu`, `ref_dtu_corps_etat`, `ref_naf` | Nomenclatures publiques, **globales** et non multi-tenant |
| `documents` | Versioned document repository |
| `site_reports` | Construction site inspection reports |
| `meetings` | Meeting minutes (réunions de chantier) |
| `croquis` | Croquis d'une réunion ou d'un compte-rendu (scène jsonb, fond, aperçu), voir `.claude/rules/chantier-det-rdt.md` |
| `contacts` | CRM contacts |
| `tasks` | Milestone & Gantt tasks |
| `billing_events` | Payment tracking (Stancer/Stripe) |

All data is scoped to `tenant_id`. RLS policies enforce isolation. The backend uses `SUPABASE_SERVICE_ROLE_KEY` (bypasses RLS) for trusted operations. Le cabinet servi à une requête est celui de l'en-tête `X-Tenant-Id`, validé contre `tenant_memberships` (voir « Plusieurs cabinets pour une même personne »), à défaut le cabinet par défaut du profil.

Apply migrations sequentially in filename order when setting up a new instance.

### Offline / Local

- `src/db.ts` — Dexie (IndexedDB) schema for offline caching and sync
- `mcp-server.ts` — Uses `better-sqlite3` (`archimanager.db`) for local CLI tooling
- `electron/dataLocation.cjs` — lets the desktop client choose where the local Postgres data and uploaded documents live (see « Emplacement des données (client Electron) » below)

## Module d'agents (privé, facultatif)

**Désormais, les agents se modifient uniquement dans ArchiOffice-Agents.** Si ce dépôt n'est pas accessible dans la session, arrête-toi et demande-le : ne recrée rien ici.
Restent provisoirement dans ce dépôt, et s'y corrigent : `server/agent*.ts`, `server/mission*.ts`, leurs routes et leurs écrans. N'y ajoute pas de nouvelle fonction d'agent.

Les agents vivent dans le dépôt privé ArchiOffice-Agents, cloné dans `packages/archioffice-agents` (ignoré par Git).
Ce dépôt est public : n'y ajoute **jamais** un fichier du module. ArchiOffice doit rester constructible et testé sans lui
(`packages/agents-absent`). Modèles d'IA, OCR et lecture de documents : `packages/archioffice-ai`. Détail : `.claude/rules/agents-mcp.md`.

## Architecture Conventions

### Frontend Routing

Routes are defined in `src/App.tsx`. Each top-level page has its own file under `src/pages/`. All routes are wrapped in `<ProtectedRoute>` (checks Supabase session).

### Auth

- `src/UserContext.tsx` — `useUser()` hook provides `{ user, tenant, profile }`.
- `src/lib/authInterceptor.ts` — Adds the Supabase JWT to all Axios requests.
- Supabase client is in `src/lib/supabase.ts`.

### API Calls

- Frontend HTTP calls use Axios, configured in `src/lib/api.ts`.
- Server API endpoints are in `server.ts` under `/api/**`.
- Supabase JS client is also used directly from the frontend for reads.

### Internationalization

All UI strings must use i18next. Translations live in `src/i18n.ts`. The file is large (~52 KB) — search for existing keys before adding new ones.

```tsx
import { useTranslation } from 'react-i18next';
const { t } = useTranslation();
// Usage: t('someKey')
```

### Types

Shared interfaces live in `src/types.ts`. CCTP-specific types are in `src/types/cctp.ts`, DPGF in `src/types/dpgf.ts`.

### Export / Document Generation

| Format | Library | Location |
|---|---|---|
| PDF | jsPDF + jspdf-autotable | Inline in pages or `src/lib/` |
| Word/DOCX | docx | `src/lib/meetingExport.ts`, inline in pages |
| Excel | exceljs (écriture, `src/lib/xlsxLetterhead.ts`), xlsx (lecture des imports) | `src/lib/` |
| XML (DPGF import) | fast-xml-parser | `src/lib/xmlHelper.ts` |

### Règles détaillées par domaine

Le détail des conventions de chaque domaine a été déplacé hors de ce fichier pour limiter le contexte chargé à chaque session. Rien n'a été supprimé : chaque section se retrouve dans le fichier indiqué.

| Domaine | Fichier | Chargement |
|---|---|---|
| Facturation, honoraires et connecteurs comptables | `.claude/rules/facturation.md` | automatique, selon les fichiers lus |
| Chantier : AOR, DOE, OPR, réserves, plans | `.claude/rules/chantier-aor.md` | automatique, selon les fichiers lus |
| Chantier : DET, RDT, comptes-rendus, planning, observations | `.claude/rules/chantier-det-rdt.md` | automatique, selon les fichiers lus |
| Chantier : suivi VISA des documents d'exécution | `.claude/rules/chantier-visa.md` | automatique, selon les fichiers lus |
| ACT, consultation, offres, marchés, qualifications | `.claude/rules/act-marches.md` | automatique, selon les fichiers lus |
| Onglet PRO : CCTP, DPGF, bibliothèque d'ouvrages, lots, modèles | `.claude/rules/pro-cctp-dpgf.md` | automatique, selon les fichiers lus |
| Propositions, appels d'offres, faisabilité | `.claude/rules/propositions-ao.md` | automatique, selon les fichiers lus |
| E-mails, messagerie et calendriers | `.claude/rules/emails.md` | automatique, selon les fichiers lus |
| IA : fournisseurs, Nomic, OCR, suggestions | `.claude/rules/ia-nomic.md` | automatique, selon les fichiers lus |
| Agents IA et serveur MCP | `.claude/rules/agents-mcp.md` | automatique, selon les fichiers lus |
| Exports PDF, Excel, Word : charte du cabinet | `.claude/rules/exports-charte.md` | automatique, selon les fichiers lus |
| Aide : fiches et captures des écrans, mises à jour en PR groupée | `.claude/rules/aide.md` | automatique, selon les fichiers lus |
| Courrier postal : registre, recommandés AR | `.claude/rules/courrier.md` | automatique, selon les fichiers lus |
| Interface : fiche affaire, tableaux de bord, mouvement | `.claude/rules/ui-fiche-affaire.md` | automatique, selon les fichiers lus |
| Inspirations, planches, catalogue du cabinet | `.claude/rules/inspiration.md` | automatique, selon les fichiers lus |
| Équipe, cabinets, contacts, archivage, sécurité | `.claude/rules/equipe-tenants.md` | automatique, selon les fichiers lus |
| Plateforme : PWA et client Electron | `.claude/rules/plateforme-pwa-electron.md` | automatique, selon les fichiers lus |
| Stockage des fichiers ArchiOffice  | skill `archioffice-stockage-fichiers` | sur demande (Skill) |
| Messagerie utilisée par les agents ArchiOffice  | skill `archioffice-courrier-agents` | sur demande (Skill) |
| Documents PDF A0/A4 générés par Chromium (playwright-core) dans ArchiOffice  | skill `archioffice-pdf-chromium` | sur demande (Skill) |

### Maps

- `MapLibreCadastre.tsx` — Cadastral parcels via IGN WMTS tiles
- `LocationMaps.tsx` — General project location map
- `UrbanPlanningInfo.tsx` — Queries PLU zones via APICARTO GPU API
- `HistoricalMonuments.tsx` — Heritage monument data
- All map API calls are proxied or made directly to French government APIs

## Key Patterns

### Supabase Queries

```ts
import { supabase } from '@/lib/supabase';

const { data, error } = await supabase
  .from('projects')
  .select('*')
  .eq('tenant_id', tenantId);
```

### Server-side Supabase (with service role)

```ts
// In server.ts — already initialized as `supabaseAdmin`
const { data } = await supabaseAdmin
  .from('projects')
  .select('*');
```

### Path Aliases

The `@` alias maps to the repository root in both TypeScript and Vite:

```ts
import { supabase } from '@/src/lib/supabase';
import type { Project } from '@/src/types';
```

### Écran à enregistrement automatique (règle générale)

Tout écran ou hook qui lit un bloc entier (jsonb, document) puis le réécrit (autosave, démontage, bouton) respecte, depuis l'incident SELIA (consultation ACT écrasée à vide, 11/12/2026) :

1. **Rien n'est écrit tant que la lecture n'a pas réussi.** Utiliser `useLectureGarantie` ou `useAutosavedDoc`. Un échec de lecture = écran d'erreur + « Réessayer », autosave et « Sauvegarder » désactivés, jamais un état par défaut déclaré « chargé » (pas de `catch` vide, pas de `finally { setLoaded(true) }`). 404 ou `null` = première ouverture, distincte d'une erreur.
2. **Le serveur refuse de remplacer un contenu non vide par du vide** (`server/blockReplaceGuard.ts`, `refuseEmptyReplace` : 409 `EMPTY_REPLACE_REFUSED`, confirmation explicite `?confirmEmpty=1`).
3. **Concurrence optimiste** quand la table le permet (`updated_at` ou `revision` : 409 `DOC_STALE`), conflit = recharger ou mettre sa version de côté, jamais d'écrasement silencieux. Le BPU (empreinte `_rev` / `?baseRev=`, sans migration) et le planning de chantier (`?baseUpdatedAt=`) ont le même verrou.
3 bis. **Instantané avant remplacement** (`server/blockSnapshots.ts`, table `block_snapshots`, `supabase/migrate_block_snapshots.sql`) : une copie de l'ancien contenu est prise AVANT toute réduction forte (moins d'un cinquième, bloc de 10 éléments ou plus) ou tout vidage confirmé d'ACT, BPU, DPGF et planning ; si la copie échoue, 500 `SNAPSHOT_FAILED` et rien n'est écrit. Vingt copies conservées par bloc.
4. **Outils agents et MCP** en lecture, modification, réécriture : même règle, motif d'erreur distinct (accès refusé, introuvable, erreur, vide réel).
5. Un test par écran (lecture en échec puis écriture refusée) et un test serveur du refus et de la confirmation. Détail : `.claude/rules/act-marches.md`.

### Component Style

- **Toujours suivre `DESIGN.md` (racine) pour toute interface** : couleurs en `var(--tblr-*)` (jamais `bg-zinc-*`, `bg-blue-600`, hex en dur, ni classes shadcn comme `bg-primary` ou `bg-card`, qui n'existent pas ici), classes `.btn-*`, `.card`, `.tblr-input`, deux rayons seulement (4 px, 8 px), pas de `shadow-lg` sur une carte, texte 11 px minimum en `rem`. Le relire avant de toucher à un écran.
- **Coordonnées : toujours depuis les contacts.** Chaque fois qu'un écran demande un nom, un e-mail ou un téléphone (destinataire, diffusion, signataire, émetteur, participant...), le choix se fait dans les contacts du cabinet par une liste déroulante avec recherche, dont une ligne « Créer un nouveau contact » ouvre `ContactModal` sans quitter l'écran. Utiliser `ContactAutocomplete` (champ lié à un `contact_id`) ou `ContactRecipientPicker` (renseigne les champs de l'écran), jamais une saisie libre seule. Le champ reste modifiable après le choix.
- Tailwind utility classes for all styling
- `clsx` for conditional class merging
- Tabler Icons (`@tabler/icons-react`) for icons
- Recharts for dashboard charts
- No CSS modules — global styles in `src/index.css`

## French Architectural Domain Terms

| Term | Meaning |
|---|---|
| CCTP | Cahier des Clauses Techniques Particulières (technical specs) |
| DPGF | Décomposition du Prix Global et Forfaitaire (cost breakdown) |
| PLU | Plan Local d'Urbanisme (local zoning plan) |
| APS/APD | Avant-Projet Sommaire / Détaillé (design phases) |
| DCE | Dossier de Consultation des Entreprises (tender package) |
| DOE | Dossier des Ouvrages Exécutés (as-built file) |
| MOE | Maîtrise d'œuvre (project management) |
| MOA | Maîtrise d'ouvrage (project owner/client) |
| Lot | Market trade package (e.g., Gros œuvre, Charpente, Électricité) |
| Devis | Proposal / quotation |
| Facture | Invoice |
| Réunion de chantier | Site meeting / construction meeting |
| Ordre de service | Work order |

## Tests

There is a Vitest suite (`npm test`), run in CI (`.github/workflows/*.yml`, job `lint-and-build`) after `npm run lint` and before `npm run build` — a change is not done until all three pass. `tests/*.test.ts` cover server routes end-to-end through the real Express app against `tests/testServer.ts`'s in-memory `fakeSupabaseAdmin` (a small PostgREST-like emulator with `.select/.insert/.update/.delete/.upsert(rows, {onConflict})/.eq/.single/.maybeSingle`, `.seed(table, rows)`, `.getTable(table)`); `src/lib/__tests__/*.test.ts` cover pure frontend logic (import/rapprochement, ACT-versement, formulas). `npm run lint` (`tsc --noEmit`) still only type-checks — it does not run the tests.

**Routes : toujours vérifier avant de pousser.** La CI a une étape « Check API route documentation » qui échoue si l'inventaire des routes (`scripts/generate-api-routes.mjs`) n'est plus à jour. Dès qu'une route `/api/**` est ajoutée, renommée, déplacée ou supprimée (`server.ts`, `server/routes/*`), lancer `npm run docs:routes` pour régénérer l'inventaire et le commiter, puis `npm run test:docs` et `npm run docs:check` (doivent passer) en plus de `npm run lint` et `npm test`. Ne pas oublier non plus les routes côté écran (`src/App.tsx`) : un lien ou un `navigate()` doit viser une route qui existe.

## Docker

```dockerfile
# Build with Supabase env vars
docker build \
  --build-arg VITE_SUPABASE_URL=... \
  --build-arg VITE_SUPABASE_ANON_KEY=... \
  -t archioffice .

docker run -p 8080:8080 \
  -e GEMINI_API_KEY=... \
  -e SUPABASE_URL=... \
  -e SUPABASE_SERVICE_ROLE_KEY=... \
  archioffice
```

## Files to Know Well

| File | Why |
|---|---|
| `server.ts` | All backend API routes — changes here affect the entire API surface |
| `src/App.tsx` | All client-side routes and the main layout shell |
| `src/UserContext.tsx` | Auth and tenant context — used everywhere |
| `src/types.ts` | Shared data models — keep in sync with DB schema |
| `supabase/schema.sql` | Source of truth for the database structure |
| `src/i18n.ts` | All UI strings — always add translations for new UI text |
| `src/lib/api.ts` | Axios base config — change base URL or auth here |
| `src/pages/ProjectDetail.tsx` | Largest page (177 KB) — the main project workspace |
