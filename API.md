# API Reference

ArchiOffice's entire backend is a single Express app (`server.ts`) exposing a REST API under `/api/**`. This document covers what a third-party integrator needs to know: how to authenticate, what to expect from responses, and what's actually available, grouped by resource.

There is no separate public/partner API — this is the same API the React frontend uses. Treat it as an internal API you can also call directly, with the caveats in [Limitations](#limitations-for-integrators) below.

Pour les assistants externes, voir [MCP.md](MCP.md). Pour retrouver une route
et son implémentation exacte, voir [l’inventaire issu du code](docs/api-routes.md).

## Authentication

For an interactive integration, routes under `/api/**` (except the exemptions below) accept a **Supabase Auth JWT**:

```
Authorization: Bearer <supabase-access-token>
```

The server verifies a user JWT with `supabaseAdmin.auth.getUser(token)`. Authenticate
as a user and refresh that session as needed. A Supabase project API key or
service-role credential is not a user access token for this middleware.

### Automation API keys (n8n / HTTP clients)

A tenant administrator can issue a revocable `auto_at_` key from Settings or
`POST /api/automation/api-keys` with `{ "name": "n8n" }`. The response is
`{ id, key, name }` (HTTP 200). The clear key is shown **only once**; keep it in
the integration’s secret store and send it as `Authorization: Bearer <key>`.
`GET /api/automation/api-keys` returns redacted metadata;
`DELETE /api/automation/api-keys/:id` revokes it.

These keys bind the issuing user and tenant; they are not independent service
accounts or scoped read-only credentials. Do not use `X-Tenant-Id` to attempt to
move an automation key to another cabinet. The issuing user's role checks and
the tenant suspension guard still apply. Source: `server/automationApiKeys.ts`
and the authentication middleware in `server.ts`.

The middleware also recognises MCP (`mcp_at_`), Telegram (`tg_at_`), temporary
mail-relay (`mail_at_`) and desktop-device (`ds_at_`) tokens. These are issued
by their respective connection flows, not interchangeable integration keys.
Device tokens are restricted to `/api/desktop/v1`; see
[desktop sync contract](docs/desktop-sync-contract.md). For MCP use the
[OAuth connection flow](MCP.md), not a manually copied browser token.

### Multi-tenancy

A user belongs to **one or more** tenants (`tenant_memberships`; an architect practising in two firms is one account with two memberships). Every request is served by exactly one of them:

```
X-Tenant-Id: <tenant-uuid>     # optional
```

Omit the header and the server serves the user's **default** tenant (`profiles.tenant_id`, mirrored by `tenant_memberships.is_default`). Send it and the server serves that tenant instead — after checking the membership: a tenant the caller doesn't belong to is refused with `403 { error, code: "TENANT_NOT_MEMBER" }`, never silently swapped for another. The resolved tenant scopes every query and every role check (`system_role` is held per membership: admin in one firm, plain member in the other).

`GET /api/tenants/mine` lists the caller's tenants and says which one is serving the request. A token for a user with no tenant at all gets a `409 { error, code: "NO_TENANT" }` until the account completes `/api/agency-setup/*`.

### Routes reachable without a token

`/api/health`, `/api/public/*` (registration, password reset, tenant lookup), `POST /api/billing/webhook` (Stancer payment events), and the offline-mode local-auth routes.

## Conventions

- **Success responses** are raw JSON, not wrapped in an envelope: list endpoints return a plain array (`res.json(data || [])`), single-resource fetches return the object directly, creates return `{ id }` with `201`, and most updates/deletes return `{ success: true }`.
- **Errors** generally contain `{ "error": "message" }` with one of these status codes:
  | Code | Meaning |
  |---|---|
  | 400 | Validation error (missing/invalid fields) |
  | 404 | Resource not found or not visible |
  | 413 | Request or file too large |
  | 429 | Rate limit reached; respect retry headers |
  | 401 | Missing or invalid bearer token |
  | 402 | Plan quota exceeded or trial expired (`checkQuota`) |
  | 403 | Role/permission check failed |
  | 409 | Conflict — duplicate slug, no tenant attached, etc. |
  | 500 | Unhandled server error (message usually includes the underlying cause) |
  | 503 | A required integration isn't configured (e.g. `GEMINI_API_KEY` unset) |
- **Pagination depends on the route.** Many list endpoints return the full tenant-scoped table. For example, `GET /api/projects` and `GET /api/invoices`, which accept optional `limit` + `cursor` and then answer `{ data, nextCursor }` instead of a bare array; pass neither and they behave exactly as before. Don't assume any other list endpoint takes them.
- **No uniform API versioning.** Some namespaces have their own version, notably `/api/maf/v1/*` and `/api/desktop/v1/*`.
- **File uploads** use `multipart/form-data` with a `file` field (50 MB limit), handled by `multer` in memory. Used by the visas, plans, documents, proposal import, meeting photos, profile CV/avatar, and chat-attachment endpoints. Most land in Supabase Storage; documents, document versions, visa attachments and plans instead go to the tenant's **own** storage space when it has connected one (see *Storage* below).
- **A stored file reference is not a fetchable URL.** Whatever `file_url` / `document_url` / `attachment_url` a response returns is an opaque reference the server resolves — a private Supabase object, or an object on the tenant's own Drive. Exchange it for a link with `GET /api/storage/signed-url?url=<reference>`; never fetch it directly.

## Webhooks sortants : contrat de livraison

Créer un abonnement avec `POST /api/webhooks` :
`{ "name": "n8n", "targetUrl": "https://example.com/webhook", "eventTypes": ["invoice.created"] }`.
Choisir les codes réellement rendus par `GET /api/webhooks/event-types` ; l’exemple
ne remplace pas cette découverte. Le secret `secret` est rendu à la création
uniquement. Les routes de gestion sont réservées aux administrateurs du cabinet.

Chaque requête sortante est un POST JSON contenant `event`, `deliveryId`,
`occurredAt`, `tenantId`, `data`. Les en-têtes sont `X-ArchiOffice-Event`,
`X-ArchiOffice-Delivery` et `X-ArchiOffice-Signature: sha256=<hex>`.
Vérifier ce dernier avec HMAC-SHA256 sur les **octets bruts du corps**, avec le
secret de l’abonnement, et une comparaison en temps constant. Dédupliquer selon
l’identifiant de livraison, sans supposer qu’un événement ne sera reçu qu’une fois.

`POST /api/webhooks/:id/test` envoie un ping ;
`GET /api/webhooks/:id/deliveries` donne l’historique ;
`POST /api/webhooks/:id/deliveries/:deliveryId/retry` relance une livraison.
Un échec de livraison ne fait pas échouer l’action métier ; ne pas supposer une
livraison garantie ni une relance automatique. Source : `server/webhookDispatch.ts`.

## Endpoint catalog

Endpoints are grouped by resource. Most resources follow a standard `GET (list) / GET :id / POST / PUT :id / DELETE :id` shape — those are collapsed into one line; anything with non-standard behavior is called out separately.

### Onboarding & account
- `POST /api/public/register`, `POST /api/public/resend-confirmation`, `POST /api/public/forgot-password`, `GET /api/public/tenant/:slug` — signup flow, no auth required. When `TURNSTILE_SECRET_KEY` is set, the three `POST` routes also require a Cloudflare Turnstile token in the body (`captchaToken`): `400` if it is missing or rejected, `503` if Cloudflare cannot be reached. Without the variable, no token is checked.
- `POST /api/auth/google/token` — exchange a Google OAuth code for a session.
- `GET /api/me` — current user's profile.
- `GET /api/agency-setup/status`, `GET /api/agency-setup/search`, `POST /api/agency-setup/create`, `POST /api/agency-setup/join`, `DELETE /api/agency-setup/join` — attach an account to a new or existing agency. `create` and `join` also serve an account that already has one, to add a second.
- `GET /api/tenants/mine` — the caller's tenants, with the role held in each and which one serves this request.
- `GET /api/tenants/active` — just the tenant serving this request (name, plan, role).
- `POST /api/tenants/switch` `{ tenantId }` — record a tenant as the caller's default. The switch itself is the `X-Tenant-Id` header; this only decides where a fresh session opens.
- `DELETE /api/tenants/:tenantId/membership` — leave a tenant. Refused (`409`) for the caller's only tenant, or one where they are the last admin.

### Team & profiles
- `GET/POST /api/team`, `PUT /api/team/:id`, `PUT /api/team/:id/role`, `PUT /api/team/:id/manager` — team CRUD, role and manager assignment.
- `GET /api/team/join-requests`, `POST /api/team/join-requests/:id/approve`, `POST /api/team/join-requests/:id/reject`.
- `GET /api/project-members`, `GET/POST/DELETE /api/projects/:id/members(/:userId)` — per-project assignment.
- `GET/PUT /api/profile`, `GET /api/profile/:userId`, `POST/DELETE /api/profile/cv`, `POST/PUT/DELETE /api/profile/education(/:id)`, `POST/PUT/DELETE /api/profile/experience(/:id)`.

### Projects & planning
- `GET/POST /api/projects`, `PUT/DELETE /api/projects/:id`, `GET /api/projects/:id/full` (full project payload for the detail page; also records the opening in `project_recent_views`, which `GET /api/projects` reads back as a per-user `last_opened_at` — the default « ouverts récemment » order of the projects list).
- `GET/POST/DELETE /api/project_categories(/:id)`.
- `GET/POST/PUT/DELETE /api/project-templates(/:id)`.
- `GET/POST/PUT/DELETE /api/tasks(/:id)` — Gantt tasks.
- `GET/POST/PUT/DELETE /api/milestones(/:id)`.
- `GET/POST/PUT/DELETE /api/lots`, `GET /api/projects/:projectId/lots`, `DELETE /api/lots/:id`.
- `GET/PUT /api/projects/:projectId/act` — ACT-phase document.
- `GET/POST/PUT/DELETE /api/projects/:projectId/det(/:crId)` — DET-phase site-visit records.
- `POST /api/projects/:id/phase`, `GET /api/projects/:id/phase-history` — lifecycle phase transitions.
- `GET /api/projects/:id/notices` — list persisted study/regulatory notices.
- `PUT /api/projects/:id/notices/:kind/:phase` — save a notice draft.
- `POST /api/projects/:id/notices/:kind/:phase/generate-ai` — generate/update an Enterprise AI draft.

### Tenders
- `GET /api/tender-partner-solicitations?tender_id=:id&view=history` returns the active firm's submitted, won and lost bid counts by contact and specialty, including counts for the same buyer and category. The current tender and drafts are excluded.
- `PUT /api/tender-partner-solicitations/:id` accepts `other_team` with values `unknown`, `free`, `same_lot`, `other_lot` or `unspecified_lot`. This is a partner declaration about this consultation only. Requires [the commitment migration](supabase/migrate_tender_partner_commitment.sql).
- `GET/POST/PUT/DELETE /api/tenders(/:id)`.
- `PUT /api/tender-assessments/:id` replaces only the active firm's bid assessment. Send `{"decision":"pending","ratings":{"margin":4},"reason":""}`. Allowed decisions are `pending`, `bid`, `pass`. Ratings are integers 0–5 keyed by [factor](shared/tenderDecision.ts). Omit a factor to restore its live suggestion. Reasons are limited to 1,000 characters. Returns the saved assessment, 400 on invalid input or 404 for an inaccessible tender. Requires [the assessment migration](supabase/migrate_tender_bid_assessment.sql).
- `GET/POST/PUT/DELETE /api/tender-rss-sources(/:id)`, `POST /api/tender-rss-sources/poll-now`.
- `GET/PUT /api/tender-rss-matches(/:id)`, `POST /api/tender-rss-matches/:id/convert` — promote an RSS match to a real tender.

- `POST /api/tenders/:id/analyze-dce` (Enterprise) analyzes attached documents using the firm's AI credit. The response includes `inserted`, `total_detected`, `partner_analysis` and `dce_review`. The latter contains the analysis timestamp, verified excerpts by topic with document ID, filename and nullable PDF page, unread and partial filenames and discarded excerpt count. Review the original text before acting. Install [the DCE migration](supabase/migrate_tender_dce_review.sql) before rollout.

#### Classification and award notices

- `PUT /api/tenders/:id/bid-costs` replaces the active firm’s bid review. Send all five fields, e.g. `{"hours":10,"rate":45,"expenses":0,"fees":null,"reason":"price"}`. Use null for unknowns. Hours and loaded hourly cost are capped at 100000, expenses and awarded firm fees at 1 billion euros excluding VAT. Values are nonnegative with up to two decimals. Reasons are price, technical, references, team or other. Only wins contribute fees and only losses contribute reasons. Invalid input returns 400, an inaccessible bid returns 404.
- `PUT /api/tenders/:id/category` and `PUT /api/award-notices/:id/category` accept `{"category":"education"}` or `{"category":null}` to restore automatic classification. Allowed keys are listed in [awardCategories.ts](shared/awardCategories.ts). An invalid category returns 400. Overrides belong to the active firm, including those for public notices.
- `GET /api/award-notices` and `GET /api/award-notices/stats` accept an optional `category` key, a single `department`, and `from` and `to` dates. The list returns the effective `category` and nullable override `project_category`. Statistics include `byCategory` rows with `key`, `label` and `count`.
- `POST /api/award-notices/history` accepts a BOAMP date range and optional department codes in one string, e.g. `{"from":"2025-01-01","to":"2025-12-31","department":"54,57,2A,971","dry_run":true}`. Omit `dry_run` to import. Repeat with the returned `next_offset` as `offset` until `done` is true.

- Both category endpoints also accept `{"facets":{"works":"extension","mission":"moe"}}` instead of a category. This replaces the firm's full override map. Send `{"facets":{}}` to restore automatic values. See [field definitions](shared/tenderFacets.ts).
- List and statistics routes accept `facets` as a URL-encoded JSON object. All selected criteria must match. Send a normalized `winner` key from `topWinners` to the statistics route for a filtered profile with `awards` and `partners`.

Apply [the facets migration](supabase/migrate_award_project_facets.sql) before enabling these filters. Award notice routes require Enterprise. Apply [the category migration](supabase/migrate_award_project_categories.sql) before deploying the updated routes.

### Proposals, contracts, fees
- `GET/POST/PUT/DELETE /api/proposals(/:id)`, `GET /api/proposals/:id/export`, `POST /api/proposals/import` (file upload).
- `GET/POST/PUT/DELETE /api/contrats_moe(/:id)`.
- `GET/POST/PUT/DELETE /api/notes_honoraires(/:id)`.

### Invoicing, DPGF, billing situations
- `GET/POST/PUT/DELETE /api/invoices(/:id)`.
- `GET /api/dpgf/:projectId`, `POST/PUT/DELETE /api/dpgf(/:id)` **and** `POST/PUT/DELETE /api/dpgfs(/:id)` — two parallel CRUD sets exist; see [ROADMAP.md](ROADMAP.md#core-workflow) before integrating against either.
- `GET /api/situations/:projectId`, `GET /api/situations/:situationId/details`, `GET /api/situations/:situationId/details-enhanced`, `POST/PUT/DELETE /api/situations(/:id)`.
- `POST/PUT/DELETE /api/detail-situations(/:id)`, `POST /api/situations/:situationId/detail-bulk`.
- `PUT /api/situations/:id/etat-acompte`, `GET /api/situations/:situationId/etat-acompte-pdf`.
- `GET /api/situations/:projectId/avec-marche`.
- `GET/POST/PUT/DELETE /api/marches-entreprises(/:id)`.

### CCTP
CCTP is not a separate resource — it's the `cctpDescription`/`cctpOnly` fields carried by the same lot/chapitre/article tree as the DPGF. See `GET/POST /api/projects/:projectId/dpgf` above. The former `/api/specifications` route (an older, no-longer-displayed CCTP model) and its table were removed.

### Site supervision
- `GET/POST/PUT/DELETE /api/ordres_de_service(/:id)`, `PATCH /api/ordres_de_service/:id/status`, `GET /api/ordres_de_service/next-number`.
- `GET/POST/PUT/DELETE /api/visas(/:id)` (file upload on create/update).
- `GET/POST/PUT/DELETE /api/receptions(/:id)`.
- `GET/POST/PUT/DELETE /api/reserves(/:id)`, `GET/POST/PUT/DELETE /api/gpa-reserves(/:id)` (1-year warranty period). Each listed reserve carries its `photos` and a free-text `description`.
- `GET/POST /api/reserves/:id/photos`, `PATCH/DELETE /api/reserves/:id/photos/:photoId` (and the same under `/api/gpa-reserves`) — site photos of a reserve (multipart `file`, PNG/JPEG/WebP, private `reserve-photos` bucket).
- `GET/POST/PUT/DELETE /api/permits(/:id)`.
- `GET/POST/PUT/DELETE /api/rfis(/:id)`.
- `GET/POST /api/projects/:projectId/reports`, `PUT /api/reports/:reportId` — site-visit reports.
- `GET/POST /api/reports/:reportId/notes`, `PUT/DELETE /api/notes/:noteId`.
- `GET/POST/PUT/DELETE /api/projects/:projectId/observations`, `GET/PUT/DELETE /api/observations/:id`, `GET /api/reports/:reportId/observations`, `POST /api/observations/:id/link/:reportId`.

### Documents & plans
- `GET/POST /api/documents`, `PUT/DELETE /api/documents/:id` (file upload), `GET /api/documents/:id/versions`, `PATCH /api/documents/:id/statut`, `GET/POST /api/documents/:id/diffusions`, `PATCH /api/documents/:id/diffusions/:diffId/acknowledge`.
- `GET/POST/DELETE /api/plans(/:id)` (file upload).

### Inspiration boards
- `GET/POST /api/inspiration-boards`, `PUT/DELETE /api/inspiration-boards/:id` — project moodboards and presentation settings.
- `POST /api/inspiration-items`, `PUT/DELETE /api/inspiration-items/:id` — reusable inspiration images or source URLs.
- `POST /api/inspiration-boards/:id/items`, `PUT/DELETE /api/inspiration-boards/:id/items/:itemId` — place or remove a library item on a board without duplicating the image.

### Storage
- `GET /api/storage/signed-url?url=<reference>` — turns a stored file reference into a link valid for one hour. For a Supabase object it returns a signed Storage URL; for a file on the tenant's own space it returns an `/api/storage/external/<ticket>` URL on this same origin. Checks the caller's tenant owns the object (the `<tenantId>/` path prefix, or ownership of the storage connection) and answers `403` otherwise.
- `GET /api/storage/external/:ticket` — serves a file held on the tenant's own space. **No bearer token**: the signed ticket in the path authenticates, exactly as a Supabase signed URL does, because this URL is opened by `window.open()` or set as an `<img src>`. Honours `Range` and replays `206`. Redirects (`302`) to a short-lived provider link where the provider offers one (Dropbox), streams otherwise.
- `GET /api/external-storage/status` — the connected space, if any: provider, account, root folder, health. Never returns a token or password. Readable by any tenant member.
- `POST /api/external-storage/webdav` `{ flavor: 'nextcloud'|'kdrive', baseUrl, username, password, rootFolderPath }` — connects a WebDAV space. The connection is **probed before being saved**, so a bad configuration fails here (`400`) rather than at the first upload. The URL is checked against the SSRF guard (`403` for a private/internal address).
- `GET /api/external-storage/:provider/auth` — `google_drive` or `dropbox`. Returns `{ url }` for the consent screen; the client navigates there itself, since a bare navigation to this route would carry no JWT. `503` if the instance has no credentials for that provider.
- `GET /api/external-storage/callback` — the provider's redirect back. No auth (the tenant comes from a one-time state nonce).
- `GET /api/external-storage/callback-url?provider=` — the redirect URI to declare in the provider's console.
- `POST /api/external-storage/test` — re-probes the active connection.
- `POST /api/external-storage/:id/disable` — stops new writes; files already deposited stay readable.
- `DELETE /api/external-storage/:id` — **revokes the stored credentials**, keeping the row. Files already deposited stop being readable from ArchiOffice (they remain in the tenant's own space). Not the same thing as `disable`.

Writes on `/api/external-storage/*` require a tenant admin.

### Contacts
- `GET/POST/PUT/DELETE /api/contacts(/:id)`.
- `GET/POST/DELETE /api/contact-categories(/:id)`.
- `POST /api/sync/google-contacts`, `POST /api/sync/carddav`.
- `GET /api/qualifications` (all the cabinet's company qualifications; `?contact_id=` for one company), `POST /api/contacts/:contactId/qualifications`, `PUT/DELETE /api/qualifications/:id`, `POST /api/qualifications/:id/verify` (`{ verified: false }` withdraws it), `POST /api/contacts/:contactId/qualifications/rge-sync` (imports the RGE qualifications for the contact's SIRET from the ADEME open data; never overwrites a hand-entered row).
- `GET /api/entreprises/search?q=&departement=&batiment=1&rge=1&page=` — company search (SIRENE directory), each result enriched with its RGE qualifications, the NAF label and the matching contact id if the cabinet already has the SIRET. Rate-limited to 30 requests a minute per user.

### Meetings
- `GET/POST/PUT/DELETE /api/meetings(/:id)`.
- `POST /api/meetings/:id/photos` (file upload), `DELETE /api/meetings/:meetingId/photos/:photoId`, `PATCH /api/meetings/photos/:photoId/caption`.
- `GET/POST /api/meetings/:id/attendees`, `POST /api/meetings/:id/attendees/new-contact`, `PATCH/DELETE /api/meetings/:meetingId/attendees/:attendeeId`.

### Internal feed & messaging
- `GET /api/feed`, `POST /api/feed/posts` (file upload), `POST /api/feed/posts/:id/like`, `POST /api/feed/activities/:id/like`, `POST /api/feed/posts/:id/comments` (file upload).
- `GET /api/notifications/unread-count`, `POST /api/notifications/mark-read`.
- `GET/POST /api/conversations`, `GET/POST /api/conversations/:id/messages` (file upload), `POST /api/conversations/:id/read`, `GET /api/messages/unread-count`, `POST/DELETE /api/conversations/:id/participants(/:userId)`.
- `POST /api/send-email` — outbound email via the tenant's configured SMTP.

### Mail: drafts and linking to a record
- `GET /api/mail/drafts?account_id=` — the 20 most recent drafts of one connected mailbox (`[{ id, to, subject, snippet, date }]`). Read live from the provider, never stored.
- `GET /api/mail/drafts/:id?account_id=` — one draft's `{ id, to, cc, subject, text }`.
- `PUT /api/mail/drafts/:id` — body `{ account_id, to, cc?, subject, text }`. Rewrites the draft in place; never sends. On IMAP the draft is re-appended and the old one deleted, so the returned `id` may be `null` and the uid changes.
- `POST /api/mail/drafts` — create a draft (`{ to, cc?, subject, text, account_id? }`).
- `POST /api/mail/links` — attach an email to a `project`, `contact`, `tender` or `proposal`. For a **project** with a `connection_id`, the message is also filed in its origin mailbox (Gmail label / Outlook or IMAP folder `ArchiOffice/<code> - <name>`, created on demand); pass `file_in_mailbox: false` to skip. The response carries the stored `external_message_id` (Outlook and IMAP renumber a moved message) and `filing: { status: 'filed' | 'failed' | 'skipped', folder?, error? }`. A filing failure never fails the link.
- `PUT /api/team/:id` and `GET /api/me` also carry `mailSignature` (personal email signature, ≤ 2000 characters).

### Push notifications
- `GET /api/push/config` — `{ configured, publicKey }`. The VAPID public key the browser needs to subscribe; `configured: false` on an instance with no VAPID keys, in which case Web Push is off and nothing else here fails.
- `POST /api/push/subscribe` — body is a `PushSubscription` (`{ endpoint, keys: { p256dh, auth } }`). Idempotent on `endpoint`; rejects a non-`https` endpoint with `400`.
- `POST /api/push/unsubscribe` — `{ endpoint }`, scoped to the caller's own subscriptions.
- `GET/PUT /api/push/preferences` — per-user, not per-tenant: `{ muted: string[] }` lists the activity categories this person has silenced. `GET` also returns `devices` (subscription count) and `configured`.
- `POST /api/push/test` — sends a test notification to the caller.
- `GET /api/notifications/pending` — the desktop client's pull channel (Electron has no push service). Returns up to 10 undelivered notifications from the last 24 h **and marks them delivered in the same call**, so a caller that drops the response drops those notifications; the durable record stays in `/api/feed`.

### Settings
- `GET/PUT /api/settings`.
- `POST /api/upload/logo`, `POST /api/upload/avatar` (file uploads).
- `POST /api/test-smtp`.

### AI
- `POST /api/ai/suggest-articles` — Gemini-backed drafting assistance. Meters and deducts from a per-tenant AI credit balance; returns `503` if `GEMINI_API_KEY` is unset.

### Billing & plans
- `GET /api/billing/status`, `POST /api/billing/checkout`, `POST /api/billing/webhook` (Stancer, no auth), `GET /api/billing/history`, `GET /api/billing/credits/packs`, `POST /api/billing/credits/checkout`.

### Automation and MCP connections
- `GET/POST /api/automation/api-keys`, `DELETE /api/automation/api-keys/:id` — tenant admin key management.
- `GET /api/webhooks/event-types`, `GET/POST /api/webhooks` — outgoing event subscriptions; see the generated inventory for delivery, update, test and revoke routes.
- `POST /api/mcp/authorize`, `GET /api/mcp/connections`, `DELETE /api/mcp/connections/:id` — MCP consent and connection management. The transport itself is `POST /mcp`, outside `/api`.

### External integrations
Connection status endpoints are available to every tenant member. Tenant-wide administration (`auth`/connect, `disconnect`, `sync`, credential `test`, and configuration through `PUT /api/settings`) is restricted to users whose tenant role is `admin`. Operational invoice submission and status lookup keep their domain-specific permissions.

Each of these follows roughly the same shape (`status`, `disconnect`, and OAuth `auth`/`callback` where the provider uses OAuth):
- **Zoho CRM**: `GET /api/zoho/status`, `GET /api/zoho/callback-url`, `GET /api/zoho/auth`, `GET /api/zoho/callback`, `DELETE /api/zoho/disconnect`, `POST /api/zoho/sync`.
- **Zoho Books**: `GET /api/zoho-books/status`, `GET /api/zoho-books/auth`, `GET /api/zoho-books/callback`, `DELETE /api/zoho-books/disconnect`, `POST /api/zoho-books/sync`.
- **Ragic**: `GET /api/ragic/status`, `DELETE /api/ragic/disconnect`, `POST /api/ragic/sync`, `POST /api/ragic/webhook` (inbound).
- **Odoo**: `GET /api/odoo/status`, `DELETE /api/odoo/disconnect`, `POST /api/odoo/sync`, `POST /api/odoo/test`.
- **Super PDP** (French e-invoicing): `GET /api/superpdp/status`, `DELETE /api/superpdp/disconnect`, `POST /api/superpdp/test`, `POST /api/superpdp/send/:invoiceId`, `GET /api/superpdp/events/:invoiceId`, `GET /api/superpdp/invoices`, `POST /api/superpdp/search-situation-facture/:situationId`, `POST /api/superpdp/link-situation/:situationId`, `POST /api/superpdp/attach-etat-acompte/:situationId`, `GET /api/superpdp/situation-status/:situationId`, `GET /api/superpdp/situations`.
- **Chorus Pro** (French B2G e-invoicing): same shape as Super PDP under `/api/chorus-pro/*`.

### MAF declaration
- `GET/PUT /api/maf/v1/config`.
- `GET/POST/PUT/DELETE /api/maf/v1/entries(/:id)`, `PATCH /api/maf/v1/entries/:id/statut`.
- `GET /api/maf/v1/summary`, `GET /api/maf/v1/export-pdf`, `GET /api/maf/v1/situations-cumul`, `GET /api/maf/v1/suivi`, `GET /api/maf/v1/spec`.
- `POST /api/maf/v1/submit` — returns `501 { error: "not_implemented" }` today (enterprise-only, unbuilt).

### Reference data
- `GET/POST/PUT/DELETE /api/references/custom(/:id)`, `POST /api/references/custom/bulk`.

### Geo & open-data lookups (French government APIs)
- `GET /api/rnb-buildings` — Répertoire National des Bâtiments.
- `GET /api/georisques` — geological/technological risk data.
- `GET /api/urbanisme`, `GET /api/urban-planning/documents`, `GET /api/urban-planning/details/:id` — PLU/GPU zoning.
- `GET /api/bdnb-geocode`, `GET /api/bdnb` — Base de Données Nationale des Bâtiments.
- `GET /api/address-search` — address autocomplete.
- `GET /api/weather`.
- `GET /api/historical-monuments`.
- `GET /api/cadastre/parcel`.
- `GET /api/search` — cross-entity search within your tenant's data.

### Super-admin (platform operator only, not tenant-scoped)
- `GET /api/admin/is-admin`, `GET /api/admin/stats`, `GET /api/admin/tenants`, `POST /api/admin/tenants`, `PATCH /api/admin/tenants/:id/plan`, `PATCH /api/admin/tenants/:id/trial`, `PATCH /api/admin/tenants/:id/ai-credit`, `DELETE /api/admin/tenants/:id`. Gated by a hardcoded `SUPER_ADMIN_EMAIL` match, not a `profiles` role — irrelevant to normal tenant integrations.

## Limitations for integrators

- **No independent service-account auth or universal read-only scope.** Automation keys exist (see Authentication) and act as their issuing user in their bound tenant. Refresh interactive user sessions; revoke and replace automation keys when needed.
- **CORS is an allow-list of known ArchiOffice origins** (`server.ts`, shared with the Host-header redirect check), not a blanket reflect-any-origin — a browser-based third-party integration running from its own origin won't get a CORS grant at all, and only `Content-Type`/`Authorization` are permitted as custom request headers regardless.
- **Rate limiting exists only on specific endpoints**, not as a blanket policy — see `server/rateLimit.ts` (public auth, local login, AI generation, outbound email, the billing webhook, the SMTP test). Self-throttle everywhere else; the server won't do it for you.
- **Outbound webhooks exist.** Configure subscriptions via `/api/webhooks` and discover supported events with `/api/webhooks/event-types`. Delivery history, tests and manual retries are available. Do not assume every table change emits an event; see `server/webhookEvents.ts`.
- **Pagination is not uniform.** `/api/projects` and `/api/invoices` support opt-in `?limit=&cursor=` and return `{ data, nextCursor }`; other namespaces, including desktop sync, have their own contracts. Inspect each route rather than applying one list format globally.
- **Duplicated data model in one spot**: `/api/dpgf` vs `/api/dpgfs` (per-field CRUD vs. a whole-document JSON blob, same underlying `dpgfs` table) reflects an in-progress consolidation, not two supported alternatives — check [ROADMAP.md](ROADMAP.md) or ask before building against either.

See [ROADMAP.md](ROADMAP.md) for what's implemented vs. planned at a feature level, and the main [README](README.md) for local setup and the end-to-end product workflow.

## Exemples REST vérifiés dans les routes

```bash
# Session utilisateur : lister les cabinets accessibles.
curl --fail-with-body "$BASE_URL/api/tenants/mine" \
  -H "Authorization: Bearer $ACCESS_TOKEN"

# Première page : limit entre 1 et 500 ; réponse { data, nextCursor }.
curl --fail-with-body "$BASE_URL/api/projects?limit=20" \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H "X-Tenant-Id: $TENANT_ID"

# La lecture détaillée enregistre aussi l’ouverture dans les vues récentes.
curl --fail-with-body "$BASE_URL/api/projects/$PROJECT_ID/full" \
  -H "Authorization: Bearer $ACCESS_TOKEN" -H "X-Tenant-Id: $TENANT_ID"
```

Définir `BASE_URL` sur l’origine de l’instance et fournir les secrets depuis un
gestionnaire de secrets. Les identifiants proviennent des lectures précédentes.
Avec une clé d’automatisation, employer la clé comme Bearer et son cabinet lié.

Pour la page suivante, envoyer le `nextCursor` opaque dans le paramètre `cursor`
(URL-encodé), avec le même cabinet et le même `limit`. Ne pas traiter cette
réponse comme un tableau simple. Sans `limit`, `/api/projects` renvoie un tableau.
Les objets et statuts de réponse varient selon les routes : lire leur gestionnaire
avant de généraliser une convention.

Pour les pièces jointes REST, utiliser `FormData` avec `file`, sans fixer soi-même
le boundary `Content-Type`. Pour les références de stockage, obtenir un lien signé
via `/api/storage/signed-url` avec le paramètre `url` encodé. Les liens peuvent
expirer ; conserver la référence plutôt que le lien temporaire.

## Maintenir cette référence

`npm run docs:routes` régénère l’inventaire des déclarations de routes ;
`npm run docs:check` vérifie qu’il correspond au code. L’inventaire indique ses
limites et les sources : il ne prétend pas décrire les corps JSON, les droits ou
les branches activées à l’exécution. Aucun schéma OpenAPI exhaustif n’est annoncé.
