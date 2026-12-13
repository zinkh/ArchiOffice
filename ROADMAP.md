# Roadmap & Feature Status

This page tracks what's actually implemented in ArchiOffice today versus what's planned or only partially wired up. It exists so users and integrators don't have to read `server.ts` to find out whether something works. There's no formal release process behind this — it reflects the state of the code, updated as things change.

Status legend: ✅ Implemented · 🟡 Partial / experimental · ⏳ Planned (UI placeholder only, no backend) · 🚫 Stubbed (calls fail on purpose)

## Core workflow

| Area | Status | Notes |
|---|---|---|
| Projects, milestones, Gantt, Kanban, Calendar | ✅ | Full CRUD, in daily use. |
| Tenders (*appels d'offres*) + RSS watch | ✅ | Includes RSS source polling and match → tender conversion. |
| Proposals (*devis*) with AI-assisted drafting | ✅ | Suggestion endpoint behind the provider-neutral LLM layer, gated by per-tenant AI credits. |
| Contracts (*contrats MOE*) | ✅ | Co-traitants/sous-traitants, status workflow. |
| CCTP (technical specifications) | ✅ | Lives in the same lot/chapitre/article tree as the DPGF (`cctpDescription`/`cctpOnly` fields, `/api/projects/:id/dpgf`) — no separate CCTP resource. The former `/api/specifications` table/route was removed. |
| DPGF (cost breakdown), XML import | ✅ | Import of existing DPGF XML files works. |
| DQE / BPU: framework agreement and subsequent contracts (*accord-cadre*, *marchés subséquents*) | 🟡 | A DQE chapter can belong to a subsequent contract (`msCode`, « Ms1 », « Ms2 »...), so a lot holds its framework-agreement chapters and its subsequent ones side by side (« Lot 01 - Gros œuvre - Ms1 Tranchée »). View filter (all / framework agreement / subsequent contracts), and an export perimeter by contract to send all subsequent contracts, or a single one, to the companies. Row checkboxes and select-all, chapter editing (pencil or double-click), and drag-and-drop of a spreadsheet onto the table to import it. **DQE chapters are now linked to the RDT tab** (`src/lib/dqeSubsequents.ts`, tested): the issuing dialog offers « Reprendre depuis le DQE » per code (« Ms1 »), which fills the lines with the DQE quantities **at the framework-agreement prices** (matched by article id, then number, then designation; unmatched lines are reported and dropped when the bordereau is frozen, kept as free lines otherwise; a quantity of the same article is added up), and the accord-cadre block shows what the DQE plans per code against the remaining ceiling, with a warning when it exceeds it. The ceiling itself is still enforced in the database at emission. Not built yet: importing a **PDF** bordereau (only Excel, ODS and CSV are read: a PDF has no reliable table structure, the realistic route is text extraction then AI reading as the planning import does, with credits and a review step before anything is written), and matching an emitted subsequent to its DQE code other than by the order the architect picks it. |
| Situations / progress billing (*états d'acompte*) | ✅ | Includes PDF export of the *état d'acompte*. |
| Invoicing (Factur-X / EN 16931) | ✅ | |
| Site reports, meeting minutes, ordres de service, observations, reserves | ✅ | Meeting minutes export to real DOCX via the `docx` library. |
| Document vault (versioning, diffusion/acknowledgement tracking) | ✅ | |
| Maps: cadastre, PLU/GPU zoning, Géorisques, historical monuments, BDNB | ✅ | Proxies to French government open-data APIs. |
| Internal feed, notifications, direct messaging | ✅ | |
| Project correspondence: editable drafts, personal signature, filing in the origin mailbox | ✅ | Linking an email to a project files it in a Gmail label / Outlook or IMAP folder `ArchiOffice/<project>` (best effort). Drafts are edited in place in the provider mailbox; there is no stored draft-to-project link, the tab matches drafts by client address and project name/code. |
| Team management, roles, multi-tenant join requests | ✅ | Roles: `admin`, `manager`, `pm`, `user`. |
| Time tracking, leave, profitability by phase | 🟡 | Clock-in/out and manual entries with project, **mission phase** and a billable flag; leave requests with manager approval and balances; weekly/monthly HR exports. Admins set a **loaded hourly cost per member** (stored on the cabinet membership), and the HONOS tab shows planned fees vs cost of time per phase (admin and manager only). Not built yet: the workload plan, FEC export and expense reports, see the three entries under Known gaps. |
| Company qualifications (Qualibat, Qualifelec, RGE...), search for building companies | 🟡 | Per-contact qualifications with validity status, an "expires soon" alert on consulted companies, import of RGE qualifications from the ADEME open data, and a company search (SIRENE directory + RGE badge) from the ACT consultation table. Qualibat itself is **not** queried: see the Qualibat entry under Integrations and the TODO under Known gaps. |
| Sharing a project with a co-contractor (*cotraitant*) with per-item edit rights | ⏳ | Not built, see "Project sharing with a co-contractor" below. Today a co-contractor can only be listed on the project (`project_cotraitants`) and in the contract; it has no access to the project in the application. |
| Billing & plan quotas | ✅ | Payment processing via **Stancer** (not Stripe), quota enforcement (`projects`, `users`, `documents`) tied to plan/trial status. |

## Document export

| Format | Status | Notes |
|---|---|---|
| PDF (invoices, MAF declarations, états d'acompte, etc.) | ✅ | jsPDF/autotable, works throughout. |
| Word/DOCX — meeting minutes | ✅ | Real export via `docx`. |
| Word/Excel — Specifications (CCTP) page | 🚫 | `generateWordDoc`/`generateExcelDoc` in `src/services/documentService.ts` are stubs that show an "not implemented yet" alert. **The Specifications export buttons don't produce a file today.** |

## Integrations (Paramètres → Intégrations)

| Integration | Status |
|---|---|
| Zoho Invoice | ✅ Active — OAuth + bidirectional sync |
| Zoho Books | ✅ Active — OAuth + bidirectional sync |
| Odoo | ✅ Active — JSON-RPC sync |
| Ragic | ✅ Active — sync + inbound webhook |
| Super PDP | ✅ Active — French e-invoicing (send, status, situation linking) |
| Chorus Pro | ✅ Active — French B2G e-invoicing portal |
| Déclaration MAF | ✅ Active — versioned `/api/maf/v1/*` sub-API, except: |
| MAF submission (`/api/maf/v1/submit`) | 🚫 Returns HTTP 501, marked "Enterprise only — contact sales" |
| Stripe | ⏳ Planned — listed in Settings, no backend |
| QuickBooks | ⏳ Planned — listed in Settings, no backend |
| Nextcloud | ✅ Active — WebDAV, documents and plans stored on the tenant's own server |
| kDrive (Infomaniak) | ✅ Active — same WebDAV adapter as Nextcloud |
| Google Drive | ✅ Active — OAuth (`drive.file` scope), documents and plans stored on the tenant's own Drive |
| Dropbox | ✅ Active — OAuth, documents and plans stored on the tenant's own Dropbox |
| Qualibat (API Entreprise, `certifications_batiment`) | ⏳ Blocked — the API is reserved for public administrations and needs a DataPass authorisation we don't hold; by SIRET only, no search. See the TODO below |
| Salesforce | ⏳ Planned — listed in Settings, no backend |
| Slack | ⏳ Planned — listed in Settings, no backend |
| Microsoft Teams | ⏳ Planned — listed in Settings, no backend |

## AI providers

Model calls go through one provider-neutral layer, `packages/archioffice-agents/src/server/llm/` — see the AI section of [CLAUDE.md](CLAUDE.md) for how it fits together.

| Area | Status | Notes |
|---|---|---|
| Gemini | ✅ | Default provider. `gemini-3-flash-preview`. |
| Claude (Anthropic) | ✅ | Adapter + pricing in place; set `ANTHROPIC_API_KEY` and `AI_PROVIDER=anthropic` to run the instance on it. Not yet exercised against real tenant traffic. |
| Mistral | ✅ | Same. French, EU-hosted — the relevant argument for tenants whose own clients impose GDPR or data-sovereignty constraints. |
| Per-model pricing | ✅ | `llm/pricing.ts`. A model absent from `MODEL_CATALOG` is refused rather than billed at an invented rate; `AI_PRICE_MARKUP` is the single margin lever. |
| Provider choice from the UI | ✅ | Platform operator picks the active provider **and a model per provider** in `/admin` (**Fournisseur IA**), stored in `platform_settings`, effective within ~30s with no restart. Each provider keeps its own model, so switching back restores the earlier choice instead of resetting to that provider's default. A provider with no API key configured can be pre-set but not activated. Still instance-wide: no per-tenant or per-agent picker. |
| "Latest" / "Default" model alias per provider (Gemini, Mistral, Claude) | ⏳ | Planned, not built. Today every selectable model is a pinned id in `MODEL_CATALOG`, so following a provider's new release means a code change. See "Latest and default model aliases" below. |
| BYOK (tenants bringing their own API key) | ⏳ | Designed, not built — see below. |
| Speech synthesis (TTS) native per provider | ⏳ | Always Gemini today, regardless of the tenant's active chat provider — see below. |
| Saved conversation history per agent | ✅ | "Nouvelle discussion" archives the conversation; `/agents/historique` lists past discussions filed by project (search, resume, reclassify, delete). See "Saved conversation history" below. Per-practice retention period built (`settings.agent_history_retention_days`, daily purge); tenant export/purge check still open. |

### Latest and default model aliases — planned

Goal: let the operator (and later a tenant) pick "Latest" or "Default" for Gemini, Mistral and Claude, so the newest model is reachable when a provider ships one, without waiting for a code release. Nothing is built; this records the constraints so they don't have to be re-derived.

- **Two aliases per provider.** `default` is the model we have validated and priced (what `describeLlmSelection()` falls back to today). `latest` follows the provider's own moving alias: `mistral-*-latest` (already used in `MODEL_CATALOG`), Gemini's `*-latest` ids, and the unpinned Claude aliases. The choice is stored per provider in `platform_settings` next to the current model, and per tenant later through `tenants.ai_model`.
- **The pricing invariant still holds.** A model absent from `MODEL_CATALOG` cannot run, because billing an unpriced model means inventing an amount. A moving alias can silently point to a model with a different price, so each alias needs a catalogue entry with a rate we maintain, and the resolved model id has to be recorded.
- **Record the resolved model.** `agent_token_usage` must store the concrete model id the provider answered with (not just "latest"), so a charge can be read back with the rate that produced it. Compare it with the priced model on each call and log a warning when they differ, so a price drift is visible.
- **Fallback.** If a `latest` alias is rejected by the provider (retired or renamed), fall back to that provider's `default` instead of failing the request, and report it in `/admin`.
- **Admin UI.** Add "Latest" and "Default" entries to the model picker of **Fournisseur IA** in `/admin`, with a short note that "Latest" can change behaviour and cost without a deployment.
- **Open question.** Whether `latest` should be allowed for a tenant-level choice, or stay a platform operator setting only, given its effect on billing.

### Saved conversation history — built (retention still open)

Goal: starting a "Nouvelle discussion" with an agent should keep the previous one, so the architect can find an earlier exchange (a proposal drafted, a decision, a figure) instead of losing it. Today there is one conversation per person and agent, and **"Nouvelle discussion" deletes it irreversibly** (`DELETE /api/agents/:id/conversation`, after a confirmation that says so). Built: archive, history screen, project filing, search, resume, delete (`supabase/migrate_agent_conversation_history.sql`, `server/conversationHistory.ts`, `AgentHistory.tsx`). Retention built too (per-practice setting, daily purge of archived discussions). Still open: the explicit tenant export/purge check. Original design notes:

- **Archive instead of delete.** Starting a new discussion closes the current conversation (an archived state, with a date and an automatic title taken from the first message) and opens an empty one. The confirmation dialog can then drop the "irreversible" warning.
- **A history screen.** A list of past discussions per agent in the chat panel and on `/agents/:id/chat` (date, title, number of messages), read-only by default, with "reprendre cette discussion" to continue one. Search by keyword across a person's own discussions.
- **Same rights as today.** A conversation stays private to the person who held it, within the active tenant (`X-Tenant-Id`); an agent never reads another person's history. Tools already called keep their own audit trail through the activity log.
- **Cost and context.** Only the resumed conversation is sent to the model; archived ones cost nothing. Resuming a very long one needs a cap or a summary so the context window and the prepaid AI credit (reserve, run, settle) stay predictable.
- **Retention and GDPR.** Define a retention period (and an owner-controlled "supprimer définitivement" per discussion). Archived conversations must be included in the tenant export and in the purge on tenant closure (`server/tenantExport.ts`, `server/tenantPurge.ts`).
- **To check before building.** How `agent_conversations` and `agent_messages` are keyed today (one row per person and agent, which this would replace by many), and how the offline cache and the draft saved in `localStorage` per agent behave across several conversations.

### MCP : édition des comptes-rendus de chantier — prévu

⏳ Demandé le 10 novembre 2026. Étendre les outils MCP dédiés aux comptes-rendus DET au-delà de la création de brouillons et de l'ajout de contenu.

- Lire et lister les comptes-rendus d'une affaire, puis lire le détail avec les identifiants stables des rubriques, observations, décisions et notes.
- Modifier les champs du compte-rendu : date, numéro (unique dans l'affaire), météo, prochaine réunion et convocations, entreprises et présences.
- Corriger une rubrique, une observation par lot, une décision ou une note existante ; modifier l'entreprise responsable, l'échéance et le statut. Ne changer que les champs explicitement fournis.
- Retirer une entrée identifiée avec confirmation explicite, traçabilité et possibilité de récupération ; gérer l'ajout et le retrait des photos avec les mêmes contrôles d'accès.
- Vérifier l'agence active, le projet, l'appartenance de chaque entrée au CR et les droits de la personne ; respecter les affaires archivées et les futurs droits des invités par atelier.
- Protéger les modifications concurrentes par révision et refuser les écritures obsolètes ; rendre les reprises idempotentes.
- Conserver la source, l'auteur et l'historique des changements ; présenter le résultat exact des champs modifiés.
- Séparer l'édition de la diffusion : aucune modification ne doit envoyer le CR automatiquement. Définir un circuit explicite de correction/version pour un CR déjà diffusé.
- Recette : correction ciblée sans perte des autres champs, refus inter-agences/inter-projets, conflits simultanés, numéros en doublon, suppression confirmée et récupération.

Évolution à réaliser : les outils MCP connectés permettent actuellement la création et l'enrichissement de brouillons, pas leur édition complète.

### Veille concurrentielle : sélecteur d'appel d'offres dans l'écran Groupement — prévu

⏳ Décidé le 10 décembre 2026, à faire seulement si le besoin se confirme. L'écran Groupement rédit l'argumentaire à partir de l'acheteur et du département saisis ; la route `POST /api/award-notices/group-proposal/argument` accepte déjà `tender_id` (outil `manage_award_notices` compris). Reste à ajouter dans l'écran un choix de l'appel d'offres, qui préremplit acheteur et département depuis la fiche et transmet `tender_id`.

### Veille concurrentielle : DECP — prévu

✅ Le BOAMP (lien et historique) et TED (avis étrangers, lien et historique par pays) sont lus par leurs API officielles. ⏳ Restent les DECP (données essentielles de la commande publique, data.gouv.fr) pour les montants, absents d'un avis de résultats : data.gouv.fr était inaccessible depuis l'environnement de développement, et une migration (colonnes de montants) sera nécessaire.

### Confrère invité : tous les ateliers du projet — prévu

⏳ Demandé le 10 novembre 2026. Permettre au confrère invité d'utiliser tous les ateliers de l'affaire partagée : **ESQ, APS, APD, PRO, ACT, chantier / DET, AOR et réception, GPA**.

- Droits configurables par affaire et par atelier : lecture, contribution, création et modification selon les autorisations du cabinet.
- Inclure la création et la modification des comptes-rendus de chantier, rubriques, observations et photos.
- Étendre l'espace partagé et les contrôles serveur ; préserver les droits par lot et le circuit de propositions/validation du CCTP et DPGF.
- Tracer l'auteur et protéger les modifications simultanées ; définir séparément les droits de validation, diffusion et signature.
- Aucun accès aux autres projets ni aux ateliers non accordés, y compris par API. Respecter la révocation, la lecture seule des affaires archivées et les limites commerciales existantes des invités.
- Recette : création/modification autorisées dans chaque atelier accordé et refus vérifié hors périmètre.

Évolution à réaliser ; ces accès ne sont pas encore disponibles.

### Project sharing with a co-contractor (first slice shipped)

Goal: share a project with a co-contractor (*cotraitant*) so they can work on it, and let the architect decide, item by item, what they may edit and what stays read-only.

**Commercial rule: free for the guest, within limits.** 3 guests per project and 10 per cabinet (`SHARE_LIMITS`, `server/projectShares/access.ts`), no AI, no invoicing, no project creation, and guests are not counted in the user quota. A guest who wants a cabinet of their own subscribes like anyone else.

**Shipped.** Tables `project_shares` and `project_share_grants` (`supabase/migrate_project_shares.sql`); invitation by email, grant editing and removal (`/api/projects/:id/shares`, administrators and managers only); a deny-by-default guard for guests without a cabinet (`server/guestAccessGuard.ts`); the guest space `/api/shared` and `/partages` (project, lots read, tasks read or write, every write logged); the panel in the project sheet (`ProjectSharesPanel.tsx`). Grants cover `lots` (read), `tasks` (read or write) and `documents` (read only, project documents, every download logged, off by default in the panel).

**Second slice shipped: CCTP and DPGF per lot, with comments.** The CCTP and the DPGF are one document (`dpgfs.data`), each lot carrying both texts and prices, so grants are per lot (`project_lot_id`) and a grant without a lot does not exist. Read-only views are built field by field from allow-lists (`server/projectShares/documentView.ts`): the CCTP view never carries a quantity or a price, the DPGF view carries them without the texts, and neither carries the document totals or internal fields. A third access level, `comment`, sits between read and write: a guest comments a lot, a chapter or an item they can see; the cabinet reads every thread (with the label of the targeted item), replies and marks it handled; a guest only reads their own threads. Migration `supabase/migrate_project_share_lots_comments.sql`.

**Third slice shipped: write access to the CCTP and DPGF, as change proposals.** Because the document is a single JSON blob that the PRO editor autosaves in full, a guest editing their lot directly could overwrite the cabinet's own edits. So the `write` level means *propose*: the guest's change is stored apart (`project_share_proposals`, one field of a lot, chapter or item), the cabinet approves it, and only then does the server write, after a snapshot (`dpgf_versions`) and with a conditional write on the exact state read. Proposable fields, closed list: item text, designation, quantity, unit price and unit; chapter text and title; lot title (which lives in `project_lots`). The right to propose is per lot and per kind (`cctp` for texts and titles, `dpgf` for figures). A quantity or price recomputes the item amount, the lot subtotal and the totals with the editor's own `recomputeLot`. Refused: an item with sub-items, a quantity split by building or by room (as in the editor), a negative or non-numeric number. A "pour mémoire" (PM) item can receive a quantity, a unit and a price: quantity and unit keep it PM (amount 0), a unit price above 0 prices it, so it leaves PM and enters the lot total; the cabinet is warned before approving, whatever the approval order gives the same result, and the snapshot before keeps the PM state. **No data loss by construction**: a proposal row is never deleted (replaced, withdrawn, declined or outdated, it keeps its starting and proposed values), the snapshot is kept even when the write fails, and an applied proposal later overwritten by a stale PRO tab is flagged to the cabinet. **The limit of 50 pending proposals per guest raises an alert**: explicit refusal to the guest (what they typed stays in the form), a system notification to administrators and managers, a line in the activity log, at most once an hour per share, and a warning in the sharing panel. Migration `supabase/migrate_project_share_proposals.sql`.

**Stale PRO tab: fixed.** A PRO tab opened before an approval used to keep the old content in memory and save it over the approved change. The document now carries a revision (`dpgfs.revision`, bumped by a SQL trigger on every real change, whoever writes: editor, agents, approval, restore; migration `supabase/migrate_dpgfs_revision.sql`). The editor sends the revision it read; if the stored document changed since, the server refuses with 409 `DOC_STALE` and writes nothing. The editor then stops autosaving, keeps the local copy, and shows a banner with two exits, "load the up-to-date version" or "save my version", each of which first sets the losing version aside in the file history, so neither can lose work. The same revision replaced a filter on the whole document in the approval's conditional write, which would not have fitted in a PostgREST URL on a large document. Still not done: a document loaded from the offline copy (API unavailable) has no revision and saves unconditionally.

**Figures from the CCTP (shipped).** On a shared lot, the guest's CCTP view carries each item's quantity, "pour mémoire" flag, unit price, amount and take-off (never the document totals or another lot's prices), and the guest proposes a price, a quantity or a whole take-off from there. **One grant per lot for the CCTP and the DPGF**: a lot is shared for both documents at the same level (the panel has one selector per lot; grants stored on one side only are read as the higher of the two, no data migration).

**Take-off, formulas and price in the CCTP (shipped).** A formula typed in a quantity used to vanish behind its result. Now: (1) the formula typed (`=10+20`) is remembered and shown again when the cell is edited; (2) an item has a **take-off** (`metré`), a list of labelled lines ("Façade Est 10", "Façade Ouest =4*5", "Déduction baie -2,4") whose calculations stay visible and whose sum is the quantity, reachable from the CCTP sheet, the DPGF and the estimate (it reuses `quantiteDetails`, no migration); (3) the unit price and the amount are editable from the CCTP sheet, as in the DPGF. An invalid calculation is now refused instead of silently becoming 0. **Guest side:** a guest proposes a whole take-off as ONE proposal that replaces the list (new proposable field `metre`, migration `supabase/migrate_project_share_proposals_metre.sql`, applied); the cabinet reads the current take-off against the proposed one, line by line, and approves or declines. A line kept as is keeps its identifier and the fields of an older per-room breakdown, so nothing is lost. Not done: guest file upload, meetings and observations, the privacy policy and subcontractor list update, and removing a guest when the contract ends or the project is archived.

**Still to do.** Document upload by the guest, a per-category filter on documents, meetings and observations, per-lot grants, the change-proposal mode, the privacy policy and subcontractor list update, and what happens to an access when the co-contractor leaves the contract or the project is archived. The bullets below remain the design reference.

- **Model.** An external collaborator is not a member of the tenant: reuse the `tenant_memberships` identity split rather than adding a second account system, with a dedicated restricted role, and scope the access to specific projects the way `project_members` already does for `pm`. An invitation by email follows the existing `POST /api/team` flow (single-use link, the person chooses their own password).
- **Per-item permissions.** A `project_shares` table (project, collaborator, status) plus `project_share_grants` (share, resource kind such as `lots`, `cctp`, `dpgf`, `tasks`, `documents`, `meetings`, `observations`, and optionally a lot or a chapter, with `read` or `write`). Default is no access: the architect grants explicitly, and anything not granted is invisible, not just read-only.
- **Server is the barrier.** Every route reached by a collaborator checks the grant on the server (as `server/invoiceAccess.ts` does for invoices), never only in the UI. Financial data (fees, invoices, notes d'honoraires of the agency) stays out of any grant by default.
- **Scope by lot.** Because a co-contractor usually owns a mission or a lot, grants should be expressible per lot (`projectLotId`) so they edit their own part of the CCTP/DPGF without seeing or touching the others.
- **Traceability.** Record who changed what (the activity log already exists), and consider a change proposal mode where the co-contractor's edits wait for the architect's approval, as an option per grant.
- **Cross-tenant references.** The shared project stays owned by one tenant; apply `assertTenantEntity` and `findMembership` checks so a collaborator can never reference or write outside the granted project.
- **Before shipping.** Update the privacy policy and the subcontractor list, and define what happens to the access when the co-contractor is removed from the contract or the project is archived.

### BYOK — planned

The remaining step of the multi-provider work. Nothing is built yet; this records the design so it doesn't have to be re-derived.

- **Storage**: a `tenant_ai_providers` table (`tenant_id`, `provider`, `api_key_encrypted`, `key_hint`, `default_model`, `is_active`), one row per provider so several can coexist. Encrypt with the existing `server/secretsCrypto.ts` (AES-256-GCM, `MAIL_ENCRYPTION_KEY`) — the same primitive already used for IMAP passwords and OAuth refresh tokens, no new crypto.
- **Never echo a key back**: follow the `SECRET_COLS` pattern in `server/routes/settings.ts`; return a masked hint (`sk-ant-...4f2a`), never the key.
- **Wiring**: `resolveLlmProvider()` already takes `{ provider, model, apiKey }` — the tenant lookup plugs in there, and no call site changes.
- **Billing**: on a BYOK call, skip `deductAiCredit` and the prepaid `NO_TOKENS` gate, but still write the `agent_token_usage` row with `cost_eur_cents = 0`, so the tenant keeps its consumption visible without being charged. The `plan !== 'enterprise'` gate on agent chat is worth revisiting at the same time: BYOK is precisely what would let agents open up to lower plans at no cost risk to the operator.
- **Open question**: tenant-wide only, or also per agent (`agents.provider` / `agents.model`)? Per-agent allows "Claude for drafting, Mistral for cheap classification" but doubles the config surface.
- **Already in place**: `resolveLlmProvider()` takes `{ provider, model, apiKey }` and those win over everything else, and `platform_settings` shows the pattern for a stored selection. The per-tenant lookup slots in where `getPlatformAiConfig()` is called today — in `routes.ts` and `aiSuggestions.ts` — with the tenant's decrypted key as `apiKey`.
- **Also required**: BYOK moves data processing to a provider the tenant picked, so the privacy policy (`src/pages/PrivacyPolicy.tsx`) and the subcontractor list need updating before it ships.

### External storage — not built

The storage layer itself is in place (`server/externalStorage/`, see CLAUDE.md's
"Stockage sur l'espace du cabinet"). These are the pieces deliberately left out,
recorded here so the reasoning doesn't have to be re-derived.

- **Migrating files uploaded before the connection.** Today the saving is
  gradual: old files stay on Supabase, new ones go to the tenant's space. A
  backfill job would copy the existing ones over, rewrite `file_url` and
  `storage_backend`, then delete the Supabase object. It is a bulk, hard-to-undo
  operation over a tenant's entire archive, which is why it wasn't bundled with
  the initial work — it deserves its own dry-run mode, per-file resumability and
  a verification pass before anything is deleted.
- **Widening the scope past `documents` and `plans`.** Mechanically easy —
  `storeBusinessFile()` takes a bucket — but meeting photos, chat/feed
  attachments and CVs don't weigh enough to justify it. `logos` and
  `support-attachments` must never move (see the gaps section above).
- **Google Shared Drives and Dropbox Business team spaces.** The Drive adapter
  already sends `supportsAllDrives` on every call and the connection table has a
  `drive_id` column reserved for it, but nothing selects a shared drive in the
  UI. Dropbox Business would need the `Dropbox-API-Path-Root` /
  `Dropbox-API-Select-User` headers. Both are additive.
- **Following folder renames.** If someone renames an affaire's folder from
  their own drive, the next upload recreates one under the canonical name next
  to it, rather than chasing the rename (which would mean guessing). Files
  already deposited are unaffected — they are addressed by their own id, never
  by their folder's path.
- **A local cache for the Electron client.** Offline mode serves files from the
  workstation's own disk and returns HTTP 503 with an explicit message for an
  externally stored file. Caching them locally is a feature in its own right.
- **Per-provider direct upload.** See the memory-pressure gap above.

### Inbound mail per tenant — partly built

The alias domain is now set per tenant (`settings.mail_inbox_domain`, Réglages > Agents IA > Courrier entrant; `AGENT_MAIL_INBOX_ALIAS_DOMAIN` is only an instance fallback). The IMAP mailbox that receives the mail is still one shared, instance-wide mailbox (`AGENT_MAIL_INBOX_HOST/PORT/USERNAME/PASSWORD`).

- **Per-tenant IMAP mailboxes — not built.** Each cabinet would store its own encrypted IMAP credentials and get its own poll, which removes the dependence on the operator wiring every tenant domain (MX or redirect) into one mailbox. Heavier: one poller per tenant, credential encryption like `email_connections`, and a failure mode per mailbox.
- **Domain not verified.** The app cannot check that the domain a tenant enters actually delivers to the shared mailbox; routing reads only the `agents+<slug>` part of the recipient. A DNS or test-message check would close that gap.

### TTS per provider — planned

`resolveSpeechProvider()` (`packages/archioffice-agents/src/server/llm/index.ts`) always returns Gemini today, whatever the tenant's active chat provider is — see CLAUDE.md's "Synthèse vocale". That's not an oversight to fix, it's a limit of what Anthropic and Mistral currently expose: neither publishes a public text-to-speech endpoint (Claude has none; Mistral's audio work, Voxtral, is speech-to-text only), so there is no Claude/Mistral adapter to route to yet.

- **Blocked on the providers, not on our code**: `LlmProvider.speak` is already optional per-adapter (see `gemini.ts`'s `speak()` and the interface in `llm/types.ts`) precisely so a provider without TTS just doesn't implement it — the plumbing for "native per provider" already exists, same shape as `supportsWebSearch` for the recently added web-search capability.
- **When a provider ships one**: add `speak()` to that adapter (mirroring `gemini.ts`'s `pcmToWav()`-style handling of whatever raw format it returns) and change `resolveSpeechProvider()` to prefer the active chat provider when it implements `speak`, falling back to Gemini otherwise — the same fallback shape already used by `resolveTranscriptionProvider()` for audio input.
- **Pricing**: a new entry in `llm/pricing.ts`'s `MODEL_CATALOG` for that provider's TTS model — the same invariant as everywhere else in the AI layer, a model absent from the catalog can't run because we can't bill it honestly.

### Native web search on Mistral (Conversations API) — planned

`mistral.ts` does not declare `supportsWebSearch`: Mistral's `web_search` / `web_search_premium` tools only work with the Conversations API (`/v1/conversations`) and the Agents API, not with Chat Completions (`/v1/chat/completions`), which the adapter calls, because Chat Completions responses carry none of the search-result references (docs.mistral.ai/studio/agents/agent-tools/websearch). A Mistral agent therefore has `fetch_url` only. The new-company contact sheet (CLAUDE.md, "Fiche d'un nouveau contact entreprise") works around it with the official company directory (`recherche-entreprises.api.gouv.fr`) and the company's own website, which gives SIRET, address, NAF code and what the site says, but no phone number or e-mail unless the site publishes them.

- **Do it only if that proves too thin.** Real web search on Mistral means a second call path in the adapter, not a flag: Conversations are stateful and server-side, whereas the whole agent layer holds the conversation itself (stateless providers, replayed `raw` blocks), so tool calling, history and the reserve → execute → settle billing would each need their own handling for that path.
- **Citations arrive as `tool_reference` chunks** interleaved with the text (title, URL, source), not as a separate field: the adapter would have to flatten them into the text the rest of the layer expects, so that "cite your sources" keeps working.
- **Domain filtering is silent.** An organisation admin can set an allow-list or block-list on Mistral's side; filtered results are dropped without any sign, and `open_url` on a blocked domain returns 451. An allow-list can leave a search empty, and the agent must say "nothing found" rather than guess.
- **Pricing**: web search and the premium news variant would need an entry in `llm/pricing.ts` before the capability can be turned on, like any model absent from `MODEL_CATALOG`. How Mistral bills them apart from tokens has not been checked.
- **When it ships**: set `supportsWebSearch: true` on the Mistral adapter for that path only, and `contactEnrichmentSection` needs no change (it already keys on `webSearchActive`). Keep the directory procedure as the fallback for tenants whose allow-list empties the search.

## Platform

| Area | Status | Notes |
|---|---|---|
| Web app (React/Vite/Express) | ✅ | Primary, most-tested target. |
| Electron desktop build (offline-first, local sync) | 🟡 | Fully scaffolded (`electron/`, embedded Postgres, `electron-builder.yml`) but less battle-tested than the web app. |
| Super-admin dashboard (`/admin`) | 🟡 | Functional platform-operator tools (tenant stats, plan/trial overrides), smaller and less polished than the main app. Gated by a single hardcoded `SUPER_ADMIN_EMAIL`, not a real role. |
| Public API for third-party integrators | ⏳ | No API-key or service-account auth exists yet — see [API.md](API.md#authentication) for what integrating today actually requires. |
| Rate limiting | 🟡 | In place on the sensitive endpoints most worth protecting (`server/rateLimit.ts`: public auth, local login, AI generation, outbound email, the billing webhook, the SMTP test) — not a blanket limiter on every route. |
| API versioning | ⏳ | Flat `/api/*` surface with no version prefix, except the self-contained `/api/maf/v1/*` namespace. |

## Known gaps worth knowing about before you rely on something

- **Qualibat: blocked on a decision outside the code.** Nothing can be built until Qualibat answers (DataPass is reserved to administrations); the application already records qualifications by hand, imports the RGE ones and reminds the architect to check the certificate on Qualibat's site. The only action left is the TODO below: write to Qualibat.
- **TODO: ask Qualibat for access to its API.** The cabinet has no DataPass access, so the [API Entreprise Qualibat endpoint](https://entreprise.api.gouv.fr/catalogue/qualibat/certifications_batiment) (reserved for administrations and local authorities) is out of reach. Write to Qualibat to ask whether it offers its own API or a partnership for private firms: checking a certificate by SIRET, and ideally searching its directory by trade and département, which the API Entreprise endpoint does not offer. In the meantime the cabinet records qualifications by hand (or imports the RGE ones from the ADEME open data) and checks the certificate on the Qualibat website. Two follow-ups once an answer is in: point `QUALIBAT_ANNUAIRE_URL` (`src/lib/qualifications.ts`) at the actual directory page, and add a `source = 'qualibat'` feed to `contact_qualifications` (the table already allows `api_entreprise` as a source; a Qualibat-specific one would need a CHECK update).
- **The ADEME RGE dataset was not exercised against the live service when it was integrated** (network access was filtered in the development environment). `server/rgeLookup.ts` reads its columns tolerantly and the dataset name can be overridden with `ADEME_RGE_DATASET`, but the first real import should be checked by hand on a known company.

- **No pagination on most list endpoints** (`/api/documents`, `/api/tasks`, `/api/contacts`, `/api/tenders`, `/api/rfis`, `/api/reserves`, `/api/meetings`, and others) — large tenants get full, unpaged arrays back. `/api/projects` and `/api/invoices` got opt-in cursor pagination (`?limit=&cursor=`, returning `{ data, nextCursor }`) and dropped their per-row relational fan-out (cotraitants/lots/stakeholders/categories, line items) down to a single per-item detail fetch — see CLAUDE.md's "Pagination et fan-out sur les listes" — but the remaining endpoints above still return everything, unpaged, on every call.
- **Uploads go through the server's memory**, not a direct signed upload to storage. Every route on the multer/`memoryStorage()` path (`server/documentUpload.ts`, `server/imageUpload.ts`) buffers the whole file (up to 50 Mo) in the Node process before it reaches storage — Supabase's, or the tenant's own space. Several concurrent large uploads can add up to real memory pressure. A direct-to-storage signed-upload flow (client asks the server for a short-lived signed upload URL, then uploads straight to the now-private storage bucket) would remove the server from that hot path entirely; not started, and it would have to be reworked per provider now that three of them exist.
- **External storage covers documents and plans only.** A tenant that connects
  its own space (Google Drive, Dropbox, Nextcloud, kDrive) gets its `documents`
  and `plans` files written there — including document versions and visa
  attachments, which live in the `documents` bucket. Meeting photos, chat and
  feed attachments and CVs stay on Supabase Storage: they don't weigh enough to
  be worth the extra moving part. `logos` is public by design, and
  `support-attachments` has to stay with us so the platform superadmin can still
  read them from `/admin/support` — a tenant's own drive would be unreachable to
  them.
- **Files uploaded before a tenant connects its space are not migrated.** They
  stay on Supabase and keep being served from there, which is why each row
  records where its own file lives (`storage_backend`, derived from `file_url`).
  The saving is therefore gradual, and a bulk migration of existing files is not
  built — see "External storage — not built" above.
- **Reads of externally stored files go through the server**, except on Dropbox,
  which can mint a short-lived per-bearer download link the read route redirects
  to. Google Drive and WebDAV have no equivalent that doesn't widen the file's
  sharing inside the tenant's own space, so their bytes are streamed through us
  (`Range` requests are passed upstream, so pdf.js still works on large plans).
  That puts external reads back on the same hot path as uploads.
- **`@tanstack/react-table` is pinned to v8.** v9 (dependabot PR #226, closed) rewrites the whole API — `useReactTable`, `getCoreRowModel` and `getFilteredRowModel` become `createCoreRowModel`-style factories, `VisibilityState` and the column `size` option are gone, and the generics changed — so `src/components/ObservationsTable.tsx` (the only consumer: resizable columns, filtering, column visibility) no longer compiles against it. TODO: either migrate that component to the v9 API, or replace the library with a lighter table for that one screen; until then the `^8` range in `package.json` is intentional.
- **Suspended tenants are not fully frozen for background jobs.** A tenant suspended by the platform superadmin (`tenants.suspended_at`, see CLAUDE.md « Suspension d'un cabinet ») is blocked for every member on every `/api` request, and the alert cycle, the lifecycle emails and the closure purge already skip it. Three jobs that run outside any request still touch it: the BOAMP/TED tender watch (`server/tenderRssPoller.ts`, inserts new tenders), the notification archiver (`server/notificationArchiver.ts`, archives old notifications) and the payment reminders (`server/dunning.ts`, emails the cabinet's admins). TODO: exclude suspended tenants from those three, the same way `agentAlerts.ts` does (`.is('suspended_at', null)` on the tenant list), and add a test per job.
- **The contract window (`/contrats`, `src/pages/Contrats.tsx`) closes without asking when it has unsaved edits.** Escape, the close button or a click on the backdrop discard whatever was typed in the MOE contract modal. TODO: compare the form with the last loaded or saved contract and confirm with `useConfirmDialog` before closing, the same guard the work-situation dialog now has (`SituationDialog.tsx`, `confirmDiscard`). The marché dialog of the RDT tab (`MarcheDialog.tsx`) has the same gap, less costly since it holds fewer fields.
- **Webhooks are inbound-only** (billing events from Stancer, sync notifications from Ragic) — there's no outbound event/webhook system for third parties wanting to react to changes in ArchiOffice.

Screenshots and a demo GIF are also still on the list — see the TODO in [README.md](README.md#screenshots) if you'd like to contribute some.

---

Don't see something you expected here, or know of a gap this page is missing? Open an issue or update this file in the same PR as the change that makes it stale.

### Workload plan (*plan de charge*): assignments per collaborator and per week

⏳ Planned. Time tracking only shows hours already worked (`TeamWeekSchedule`); nothing plans the future. Competitors (OOTI, Milient, Architek) all offer it.

- New table of assignments (tenant, user, project, phase, week or date range, planned hours), with the usual `tenant_id` scoping, `assertTenantEntity` checks on `project_id` and membership checks on `user_id`.
- A view per collaborator and per week: planned hours against capacity, overloads in red, planned vs actually worked hours (from `time_entries`).
- **Linked to leave already managed**: approved `leave_requests` (and public holidays) reduce a person's weekly capacity, so planning on a week of leave shows the overload instead of hiding it. `leave_requests.business_days` already gives the number of days.
- Planned hours per phase feed a forecast of the profitability by phase (planned hours x hourly cost vs fees), next to the actual figures that already exist.
- Out of scope for a first version: drag-and-drop on the Gantt, automatic levelling, skills matching.

### FEC export (*Fichier des Écritures Comptables*)

⏳ Planned. Only the Zoho and Odoo connectors exist today; Sage and Dext (common among French practices) are not connected, and no accounting file can be exported.

- Export of the invoices (and payments) of a fiscal year in the FEC layout required by the tax administration (18 mandatory columns, tab- or pipe-separated, `SIREN` + `FEC` + closing date in the file name).
- Needs a chart-of-accounts mapping per tenant (client, sales, VAT collected accounts), settings in `/settings`, and a validation pass (balanced entries, sequential numbering, no gap) before download. The sequential invoice numbering in `document_sequences` already guarantees the numbering rule.
- Frozen invoices (`invoice_accounting_sync.sync_status = 'synced'`) must come out unchanged between two exports of the same year.
- Follow-up: Sage and Dext import files built on the same journal lines.

### Expense reports (*notes de frais*) and supplier invoices

⏳ Planned, after the FEC export (their entries are what the FEC needs to be complete). No table, route or screen exists.

- Expense report per member: date, amount excl. VAT, VAT, category, receipt (stored through the existing document store), project and phase to charge it to, billable or not, validation circuit modelled on leave requests (`pending`, `approved`, `rejected`).
- Supplier quotes and invoices attachable to a project and a phase, so they count in the cost side of the profitability by phase.
- Export of approved expenses for payroll/accounting (Excel in the cabinet charter, then FEC lines).


### Co-contracting: several companies on the same lot (OS and FTM numbering)

⏳ Planned. Service orders (OS) and change order sheets (FTM) are numbered per company **and per lot** (`src/lib/numerotationEntreprise.ts`: `OS 04-001`, `FTM-04-01`). That assumes one company per lot number. Co-contracting (*cotraitance*, joint or several contractors on a single lot) breaks the assumption: two `marches_entreprises` rows share the same `lot_numero`.

- **What happens today**: each company keeps its own sequence, so both start at `04-001` / `FTM-04-01`. For OS nothing blocks it (no unique index), but two documents then carry the same visible number. For FTM, the unique index `(tenant_id, project_id, numero)` answers `409` ("two markets carry the same lot number") on the second company's first sheet.
- **To decide**: either one shared sequence per lot (the lot's `cle` instead of company + lot, simple but the number no longer says whose it is), or a company marker in the number (`FTM-04A-01` / `FTM-04B-01`, or the company's initials), the lot prefix staying the same.
- **To build**: model the co-contracting group on the lot (mandatary and co-contractors, joint or several liability), so an OS or FTM can address the whole group with a single number, as `marche_ids` already does for several companies; adapt the `key` (`cleEntrepriseLot`), the number formats (`formatNumeroOs`, `formatNumeroFtm`) and the unique index together, with a test on two companies sharing a lot.
- **Related**: the DOE workshop and the construction site panel also read one company per lot; they will need the same group notion.

### Document management (GED): general view, per-project view and folders under phases

🚧 Step 1 done: the "Mémoire technique collective" panel moved to `/settings` > Données et RGPD (`KnowledgeSharingSettings`), the Drive reader block lives in `/settings` > Mon profil (`DriveAccessPanel`) and, per project, in the new project tab **Documents** (`DOCS`, family "Documents", which mounts `Ged` with `projectId`). Step 2 done: `/documents` is now the general GED (`src/pages/Ged.tsx`, pure logic in `src/lib/gedView.ts`): navigation (all, recent, favourites, to classify, by project and phase, by phase, by type, by quality status), filters, accent-insensitive search with highlighting, list/details/thumbnail views, sortable columns, detail panel (properties with reclassification, versions, activity), import into the open project/phase. Favourites are stored per browser (`localStorage`). Not done yet: search inside file contents, offline and conflict entries (desktop-sync statuses are not read here), editable metadata beyond project and phase, permissions and workflow.

Step 3 done: **folders under phases** (`supabase/migrate_document_folders.sql`, applied on the production project; `server/routes/documentFolders.ts`; pure logic in `src/lib/gedFolders.ts`). Free folders belong to one project and one phase, up to 3 levels, unique names per place (case, accents and spaces ignored), names safe for Windows/macOS. A document sits in a folder of its own project and phase (`documents.folder_id`); changing its project or phase takes it out of the folder unless a new one is chosen. A non-empty folder (documents or sub-folders) cannot be deleted. Step 4 done: **folders mirrored at the storage provider and in desktop sync**. The file path becomes `<root>/<code> - <project>/<phase>/<folder>/<sub-folder>/<file>` (`buildDocumentFolderPath` takes the folder names, `loadFolderNames`): deposit, new version and classification (moving to another folder moves the file at the provider like a phase change does) follow it, and so does the migration to the readable local tree (`storageTreeMigration.ts`). Desktop sync gets a `fld:<id>` node under the phase or the parent folder (list, read, move with `PATCH`, deposit into a folder), a `scope` event on the project when a folder changes (`supabase/migrate_desktop_sync_folders.sql`, applied on the production project), and the contract documents it (section 4.2). Step 6 done: **renaming a folder moves its files at the provider** (the folder and its sub-folders; all files move before the new name is written, a provider refusal puts the moved files back and leaves the name unchanged; the old empty folder stays at the provider). Step 7 done: **a desktop move (phase or folder) moves the file at the provider** (`PATCH /nodes/doc:<id>`, provider refusal answers `STORAGE_MOVE_FAILED` and changes nothing, the move is undone if the database write fails). Step 8 done: **a desktop rename renames the file at the provider** (`relocateBusinessFile` takes an optional `newName`; Google Drive, WebDAV, Dropbox and the memory drive honour it). Step 9 done: **the desktop API creates, renames and deletes free folders** (`POST /api/desktop/v1/folders`, `PATCH`/`DELETE /nodes/fld:<id>`; logic shared with the screen in `createDocumentFolderService`; the native client itself still has to call it). Step 10 done: **a file named like a sibling folder gets a ` (2)` suffix in the desktop tree** (`uniqueSiblingNames` takes the reserved folder names). Step 11 done: **per-tenant folder template per phase** (`settings.ged_folder_template`, `supabase/migrate_ged_folder_template.sql` applied on the production project; `src/lib/gedFolderTemplate.ts`; Settings card `GedFolderTemplateCard`; `POST /api/projects/:id/document-folders/apply-template`, idempotent, button « Appliquer le modèle » in the project GED). Step 12 done: **restricted folders** (`document_folders.restricted`, `supabase/migrate_document_folders_restricted.sql` applied on the production project; `server/folderRestrictions.ts`; `PUT /api/document-folders/:id/restricted`, admin, manager and pm only; the folder, its sub-folders and their documents are hidden (404) from the other roles in the GED API, `/api/documents/:id/*` (so the MCP tools, which use that API) and the desktop sync). Step 13 done: **diffusion sent by e-mail** (`POST /api/documents/:id/diffusions` with `send: true`; `server/documentDiffusionMail.ts`: a file up to 10 MB is attached, a larger one goes as a signed link valid 7 days (provider ticket on `/api/storage/external/`, Supabase signed URL otherwise); sent from the person's default mailbox, else the cabinet SMTP; the diffusion is kept even if the mail fails and the response says so; the dialog has a « send by e-mail » box). Known gaps, to close before relying on restricted folders for sensitive files: the internal agents' chat context (`packages/archioffice-agents/src/server/context.ts`), the RAG/knowledge search index, project shares, and the file itself at the storage provider (anyone with access to the shared drive still sees it there).

Step 5 done: **per-project GED and controlled distribution**. The project tab **Documents** now mounts the same GED as `/documents`, limited to the project (`Ged` with `projectId`: tree by phase and folder, properties, versions, desktop drag and drop onto a phase or folder). "Diffusion maîtrisée" is a shared dialog (`src/components/documents/DiffusionDialog.tsx`) used by the project view and by the general GED (button **Diffuser** in the detail panel): recipients are picked among the firm's contacts, with a "Créer un nouveau contact" line (`ContactModal`) and several recipients at once. Rule recorded in `CLAUDE.md`: any contact detail (name, e-mail, phone) is picked from the contacts, with on-the-spot creation (`ContactAutocomplete`, `ContactRecipientPicker`). Applied so far to: distribution, GED sender, invoice sending, proposal signature request, DOE visa and archive sending. Also applied to the phone call caller. Client details on proposals and project sheets already fill from a contact picker; the team member invitation can also start from a contact (name, e-mail and job title are copied). The old simple view `Documents.tsx` was removed; its Explorer, open and ArchiOffice Drive actions now live in the `Ged` detail panel, and the Drive preview shows in the project tab.

Step 14 done: **translations and design tokens of the GED work**. `ContactAutocomplete` no longer uses `zinc` and `blue` utility classes: it uses `.tblr-input` and `var(--tblr-*)` tokens, and its default labels (add, search, no result) come from i18n (`contactauto_*`), which also replaces the English "Add New Client" on tenders and the hard-coded "Créer un nouveau contact" labels. `DiffusionDialog` (`diffusion_*`), the folder template card (`gedtpl_*`) and the folder, restriction, template and import messages of `Ged.tsx` (`gedf_*`) are translated in `src/locales/fr.ts` and `en.ts`. Still hard-coded in `Ged.tsx`: the labels that predate this work (filters, columns, detail panel, versions, sender editor).

Step 15 done: **restricted folders closed on the agent side**. Documents in a restricted folder (or one of its subfolders) never reach an agent, whoever asks, since agents have no role: they are left out of the conversation context and attached documents (`buildAgentContext`, `packages/archioffice-agents/src/server/restrictedFolders.ts`), out of the document search (`retrieveRag`, which drops their passages), out of the citation route `/api/rag/source/:chunkId` (404, even for management), out of the documents shared with an external collaborator (list and download, 404) and out of the document alerts. Agent tools and the MCP server already go through `/api/documents`, which applies the role rule. A failed read of the folders closes access instead of opening it. Still open: the file itself at the storage provider stays visible to anyone with access to the shared drive, and a management user cannot attach a restricted document to an agent chat on purpose.

The `/documents` screen is a simple list. It currently mixes two jobs and carries settings that do not belong to it. Mock-up: a three-pane GED inspired by ArchiOffice Drive and M-Files (published as a private artifact during design; nothing is coded yet).

- **Move settings to the global settings** (`/settings`): the "Mémoire technique collective" block (anonymous sharing consent, automatic sharing, analysed and shared documents, manual sharing, Mistral link check) and the "Lecteur A:" block (connection, projects added to the drive, open and disconnect). `/documents` keeps neither.
- **Per-project view**: today's simple documents view moves into each project file (project sheet), where it already fits the project context.
- **General view `/documents` as a real GED**:
  - Command bar: New, Open, Classify, Versions, Available offline, sync status, global search.
  - Left navigation: Home, Recent, Favourites, tree by project and phase (with folders), by phase, by type, To classify, Offline, Conflicts (with a count).
  - Central list: Phase, Type and Status filters; three display modes (list, details, thumbnails); columns Document, Project, Phase, Type, Index, State (synced, offline, conflict).
  - Right panel: preview; Properties, Versions and Activity tabs; "Open in ArchiOffice" and "View versions".
  - M-Files-inspired search: full-text with highlighted terms, faceted filters (metadata or file contents, class, extension, user, year), editable metadata, permissions and workflow.
  - Builds on the desktop-sync groundwork already on the server (`/api/desktop/v1`: versions, index, locks, conflicts, change journal).
- **Folders under phases**: not possible today, the project and phase folders are derived from the documents themselves and none can be created. Needs:
  - a folders table (tenant, project, phase, parent folder, name), with `tenant_id` scoping and `assertTenantEntity` on `project_id`; add it to `TABLES_RATTACHEES` so archived projects stay read-only;
  - a folder column on `documents` (and on `plans`/visas if they follow), moving a document between folders from the GED and from `PUT /api/documents/:id`;
  - creating the same folder at the external storage provider (Nextcloud, kDrive, Drive, Dropbox) under `<root>/<code> - <project>/<phase>/<folder>`, with the folder cache `external_storage_folders` and the "renamed on the drive" recovery already in place;
  - server-computed paths for desktop sync (`server/desktop/nodes.ts`), which only knows project and phase today, plus unique sibling names and Windows/macOS-safe names;
  - the readable local tree of the Electron client (`localTreePath.ts`) and its migration, which would need the folder segment too;
  - the CAD rule (no CAD, BIM or 3D bytes in Supabase Storage) still applies whatever the folder.
- **Open decisions**: free-form folders versus a per-tenant template of default folders per phase (Plans, Written documents, Structure...); whether a folder can exist across several phases; rights per folder.

### PRO workshop: linked quantities, associated items and library hygiene

🟡 Partly built. A line can follow another line's quantity (`Ligne.quantiteLiee`, `src/lib/quantitesLiees.ts`), copy, paste, duplicate and delete handle those links, and a library article carries associated items (`articles_type.associes`) that are offered at insertion. What remains:

- **Link created at insertion**: inserting an associated item from the library does not yet create the quantity link. The coefficient stored on the association (`associes[].coefficient`) is kept but not applied; today the link is set afterwards with « Lier la quantité à un poste ». To build: pass the source line and coefficient to the editors' `onInsert` (CCTP, DPGF, DQE) and call `lierPatch` on the inserted line, then run `propagerLiens`.
- **References inside formulas**: a quantity formula (`=10+20`, `src/lib/quantites.ts`, `calculerSaisie`) cannot refer to another line (`=L12*2`). Needs a reference syntax that survives renumbering (by line `id`, like the link), dependency and cycle detection shared with `propagerLiens`, and a clear display of the referenced line in the cell.
- **« Quantity recalculated from » in a journal**: the PRO tab has no change journal, so a recalculated quantity leaves no trace. Needs a place to write it first (the project activity log, or a per-document history) before the mention can be added.
- **Library cleanup**: 139 articles created from BPU imports have a price of 0 and no description, and every one is still referenced by lines through `articleTypeId`. Deleting them would break the link with the lines and the price feedback. To decide: a merge or hide action in the library, then clean up only the articles no line uses. Nothing has been deleted.
- **Not checked in a browser**: the link dialog, the read-only quantity cells, the copy and delete confirmation dialogs, the « Insérer avec les associés » dialog and the associated-items field on the article sheet (page Bibliothèque d'ouvrages).
- **Also open in the same workshop**: description and measurement (*métré*) from the DPGF mobile list, rich-text formatting in the description dialog, and on the co-contractor side the price in the CCTP view and per-lot rights (see `.claude/rules/pro-cctp-dpgf.md` and `equipe-tenants.md`).

### PRO workshop: snapshots, authorship and history for the BPU, authorship on approved proposals

🟡 Partly built. The CCTP / DPGF takes an automatic snapshot every 10 minutes (`dpgf_versions`, label « Instantané automatique », `src/lib/instantanes.ts`) and shows « Modifié le … à … par … » on every lot, chapter and article (`modifieLe` / `modifiePar`, `src/lib/modifications.ts`, stamped by the server when the document is saved). What remains:

- **BPU / DQE history and snapshots**: the BPU document (`bpu_data`) has no version history at all. Its `useAutosavedDoc` therefore runs without `snapshot`, `backupLocal` and `backupRemote`: no automatic snapshot every 10 minutes, nothing to restore from, and « Les mettre de côté » on a recovered draft deletes it for good instead of freezing it first. To build: a `bpu_versions` table (same shape as `dpgf_versions`, tenant isolation policy, applied through the Supabase MCP), routes `GET` / `POST .../bpu/versions` and `.../restore` (automatic snapshots capped like `server/routes/dpgf.ts`: one per 9 minutes, 48 kept, named versions never pruned), then pass `snapshot`, `backupLocal` and `backupRemote` to the BPU's `useAutosavedDoc` in `ProTab.tsx` and add a history entry to the BPU's « ⋯ » menu. The revision protection (`DOC_STALE`, conflict banner) is not wired for the BPU either: decide whether to add it at the same time.
- **Authorship on BPU lines**: `estamperModifications` only walks the CCTP / DPGF tree (lot, chapter, article). The BPU has its own tree (`BPULot`, `BPUChapitre`, `BPULigne`) and its own save route (`PUT /api/projects/:id/bpu`), so its lines carry no « modified by ». To build: generalise the helper to both trees, stamp on the server in the BPU route, display it in `BPUWorkspace`.
- **Approved co-contractor proposals**: approving a proposal (`server/routes/projectShareProposals.ts`, which applies it with `applyFieldToNode` from `server/projectShares/documentView.ts`) writes the document directly, so the lines it changes are not stamped. To build: run `estamperModifications` on the approval path. To decide: who is the author, the co-contractor who proposed (shown as external) or the person who approved. The first says who wrote the text, the second is who answers for it in the document. Either way the snapshot taken before an approval already keeps the previous state.
- **Not checked in a browser**: the recovered-draft and failing-save banners, the confirmation when closing the page, and the « modified by » mark in the tree (hidden below the `lg` breakpoint) and in the article sheet.

### Exports: apply the CCTP document rules to every document

🟡 Partly built. The CCTP PDF and Word export now follows four rules that the other exports do not yet share (`src/lib/cctpExport.ts`, `pageDeGarde.ts`, `pdfLetterhead.ts`, `pdfTexte.ts`, `pdfPolice.ts`):

- **Cover page identity**: the cover page prints the logo and contact details of the group's lead contractor (*mandataire*) when it is not the firm (`enteteDe`). This also applies to the DPGF, which shares `drawPageDeGardePdf`.
- **Footer**: the cover page has no footer line (its date block is in the body), and the following pages print the lead contractor's name, address, phone, email and SIRET (`piedDePageMandataire`, option `piedDePage` of `drawAgencyFooters`, `firstFooter` of `docxSectionChrome`). Every other document still prints the firm's footer line.
- **Font and symbols**: the CCTP body uses Liberation Sans embedded in the PDF (SIL OFL, Arial metrics), so `≤ ≥ ≈ ≠ →` print as they are; anything the font lacks goes through `textePdf`. Other jsPDF exports stay on Helvetica, where a single character outside WinAnsi spaces out the whole line and overflows the page.
- **Done for the PRO PDFs (DPGF, estimation, BPU / DQE)**:
  - **Footer**: `piedDePageDocument(settings, { pageDeGarde })` (`pdfLetterhead.ts`) is now the single place that says which identity the footer prints (the lead contractor's, see `piedDePageMandataire`; none on a cover page). The CCTP, DPGF, estimation and BPU / DQE PDFs all go through it.
  - **Font**: Liberation Sans is installed in these three PDFs and every `autoTable` goes through `optionsAvecPolice` (`pdfTexte.ts`: `styles.font` plus `textePdf` on every cell, then the table's own `didParseCell`), so `≤ ≥ ≈ ≠ →` print as they are. Liberation Sans has Arial's metrics, so columns and page breaks do not move; if the font cannot be loaded the PDF stays in Helvetica and the symbols become ASCII, as before. **The server bundle maps `.ttf` to an empty module** (`scripts/build-server.mjs` and `build-desktop.mjs`): `pdfPolice.ts` imports the fonts with Vite's `?url`, and shared code (`bpuImport` to `bpuExport`) reaches the server. A PDF built on the server therefore stays in Helvetica.
- What remains: roll it out to the other documents.
  - **Footer and cover**: the other PDF exports (ACT, meeting, site report, notes d'honoraires, OPR, DOE...) still print the firm's footer through `drawAgencyFooters` without `piedDePageDocument`, and only the PRO documents use the shared cover page. To do: pass `piedDePage: piedDePageDocument(settings)` where the document belongs to a grouped operation, and `docxSectionChrome` for Word. To decide first: which documents belong to the group (an invoice or a note d'honoraires is the firm's own and must keep the firm's identity).
  - **Font**: the same `optionsAvecPolice` wrapper applies to every other jsPDF table; the free text drawn with `doc.text` needs `textePdf` and the document's family. Check page counts on the dense ones (planning, observations). Word and Excel already render these symbols through the reader's fonts.
  - **Lead contractor's legal mentions**: a co-contractor's contact record has a SIRET but no VAT number or architects' board number, so those two are not printed in the lead contractor's footer. To decide: add the fields to the contact record, or leave the line as it is.
- **Not checked in a browser or on a real PDF**: the cover page with a lead contractor, the footer on pages 2 and after, and a CCTP line containing `≤`.

### ACT: received offers, what comes after the document preview

🟡 Partly built. Every received document opens in an in-app preview (`ApercuDocumentDialog`, logic in `src/lib/apercuDocument.ts`) from the portal deposits panel, from « Offres reçues hors plateforme » and from the GED (detail panel, versions, space bar on a row). PDF and images are shown by the browser, spreadsheets as a table, Word and OpenDocument as plain text (25 MB, 300 rows and 30 columns at most). Processed deposits and processed off-platform documents can be hidden (« Afficher les N traités »). What remains:

- **Done for the portal deposits (« Dépôts des entreprises »)**, logic in `src/lib/depotsSynthese.ts` (tested), screen in `DepotsRecusPanel.tsx`:
  - one **summary row per company** (pieces to process, late ones, next action: online entry, bordereau, deed of undertaking, then administrative pieces), details on demand, « Tout déplier / replier »;
  - **grouped marking** of administrative pieces (the `fichier` deposits, no integration): « Tout marquer comme traité » on the row, or tick pieces and « Marquer N comme traitées », with a confirmation and one reload at the end (`marquerPlusieurs`), a failing piece does not stop the others;
  - **filter bar**: « À traiter », « Hors délai », per lot, per company, « Réinitialiser » (state kept in the page); a piece with no lot (« tous lots ») passes a lot filter;
  - **older versions folded** under the latest per (lot, kind, and for a free file its comparable name): « N versions précédentes ». A version still `recu` (sealed ones included) is never folded.
- **Same four features for « Offres reçues hors plateforme »** (`OffresHorsPlateformePanel.tsx`, logic in `src/lib/offresHorsPlateformeSynthese.ts`, tested): summary row per company, filter bar (à traiter, lot, entreprise; no « hors délai », these pieces have no deadline), grouped marking in ONE update of the consultation (`marquerOffresRecues`, a series of single updates would overwrite each other), older versions folded (same lots and comparable file name, latest received kept; a version still to do is never folded). These pieces carry no kind, so « administrative » is guessed **from the file or folder name only** (kbis, attestation, assurance, urssaf, rib, certificat, qualibat... singular or plural), and any word of the offer itself (devis, offre, bpu, dpgf, dqe, bordereau...) wins over it. It is a shortcut for « Cocher les pièces administratives » and « Tout marquer comme traité »; any piece can still be ticked by hand. Limit: a scan named `scan001.pdf` stays to process by hand.
- **Decision on a server-side PDF conversion for the preview: not worth it for now.** PDF and images already render in the browser, spreadsheets as a table and Word as text cover what is received in practice. A conversion would need LibreOffice (or a paid service) in the Docker image: weight, memory per conversion, a security surface on files sent by third parties (macros are already refused by `verifierOctets` but a converter re-opens them), and an extra route to rate-limit. Revisit only if architects ask to see the layout of a `.docx` or `.xls`; the download button already covers it.
- **Not checked in a browser**: the preview window on the three screens, arrow-key browsing, the new summary rows, the filter bar and the grouped marking, the import of a bordereau opened from the preview, and the GED space-bar shortcut.

### PRO workshop: round DPGF quantities to two decimals

🟡 Partly built. **Decision: round when the value is saved** (« what you see is what you pay »: the stored quantity is the one every total is computed from). `arrondirQuantite` (`src/lib/quantites.ts`, half away from zero, `1,005` gives `1,01`) is the single rounding point, applied to:

- a typed quantity or formula (`quantitePatch`; `formuleCourante` compares the rounded result, so a formula such as `=10/3` stays remembered), the BPU/DQE quantity cell;
- a take-off (`appliquerMetre`): the lines keep their exact calculation, the quantity is the rounded sum; per building, each part is rounded and the quantity is the sum of the rounded parts;
- linked quantities (`lierPatch`, `propagerLiens`) and the quantity of one building (`fixerQuantiteBatiment`);
- a co-contractor's proposal: a quantity is proposed with two decimals at most (refused otherwise), and `applyFieldToNode` rounds on approval. Unit prices are **not** rounded (four decimals at most for a proposal, as before).

Tests: `src/lib/__tests__/quantites.test.ts`, `tests/projectShareProposalsPrices.test.ts`. What remains:

- **Existing documents** are not rewritten: a quantity with more than two decimals (`7,355`) keeps showing as stored (the display keeps up to six decimals, `quantiteFormat.ts`) until the line is edited again. A one-off migration, or a « round all quantities » action, is to decide.
- **Imports**: a quantity read from a spreadsheet (`bpuImport.ts`, `ajouterLignesAuDocument`) and pasted columns are not rounded yet.
- **ACT company quantities** (`OffrePostesDialog`, `quantitesEntreprise.ts`) still compare with the document quantity unrounded: round both sides the same way, or every rounded line would show as a difference.
- **Display**: once all stored quantities have two decimals, the display can drop to two decimals (`DECIMALES_QUANTITE` in `quantiteFormat.ts`).
- **Not checked in a browser**: the DPGF, CCTP and DQE quantity cells.
