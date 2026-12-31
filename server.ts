import { registerProposalFollowUpRoutes } from './server/routes/proposalFollowUp';
import { registerSignatureRoutes } from './server/routes/signatures';
import { registerZohoSignRoutes } from './server/routes/zohoSign';
import express from "express";
import path from "path";
import nodemailer from "nodemailer";
import dotenv from "dotenv";
import helmet from "helmet";
import { contentSecurityPolicy as helmetCsp } from "helmet";
import { captureWithContext } from "./server/sentryContext";
import { mcpOAuthLimiter, mcpToolLimiter } from "./server/rateLimit";
import { registerTelegramRoutes } from "./server/routes/telegram";
import { registerMcpUploadRoute, MCP_UPLOAD_MAX_BYTES } from "./server/routes/mcpUpload";
import { signMcpUploadTicket, MCP_UPLOAD_TICKET_TTL_SECONDS } from "./server/mcpUploadTicket";
import { createMcpAgencyDirectory } from "./server/mcpAgencyDirectory";
import { resolveAccessToken as resolveTelegramAccessToken } from "./server/telegramBot";
import { resolveMailRelayToken } from "./server/agentMailRelayTokens";
import { resolveDeviceToken } from "./server/desktop/deviceTokens";
import { resolveAutomationApiKey } from "./server/automationApiKeys";
import { registerProjectTemplateRoutes } from "./server/routes/projectTemplates";
import { registerActDataRoutes } from "./server/routes/actData";
import { registerDpgfRoutes } from "./server/routes/dpgf";
import { registerBpuRoutes } from "./server/routes/bpu";
import { registerBlockSnapshotRoutes } from "./server/routes/blockSnapshots";
import { registerPriceLibraryRoutes } from "./server/routes/priceLibrary";
import { registerReferentielRoutes } from "./server/routes/referentiels";
import { registerIndexBtpRoutes } from "./server/routes/indexBtp";
import { startIndexBtpSync } from "./server/indexBtpInsee";
import { registerSituationRoutes } from "./server/routes/situations";
import { registerCustomReferenceRoutes } from "./server/routes/customReferences";
import { registerReferencesDossierRoutes } from "./server/routes/referencesDossier";
import { registerPanneauxRoutes } from "./server/routes/panneaux";
import { registerProjectMemberRoutes } from "./server/routes/projectMembers";
import { registerProjectShareRoutes } from "./server/routes/projectShares";
import { registerProjectShareDocumentRoutes } from "./server/routes/projectShareDocuments";
import { registerProjectShareProposalRoutes } from "./server/routes/projectShareProposals";
import { registerProjectShareChantierRoutes } from "./server/routes/projectShareChantier";
import { registerProjectShareActProposalRoutes } from "./server/routes/projectShareActProposals";
import { guestAccessGuard } from "./server/guestAccessGuard";
import { registerProjectPhaseHistoryRoutes } from "./server/routes/projectPhaseHistory";
import { registerProjectPhaseNotesRoutes } from "./server/routes/projectPhaseNotes";
import { registerProjectArchiveRoutes } from "./server/routes/projectArchive";
import { archivedProjectGuard } from "./server/archivedProjectGuard";
import { taskSyncTrigger } from "./server/taskSync";
import { registerChantierDecoupageRoutes } from "./server/routes/chantierDecoupage";
import { extractProjectDocuments, registerProjectNoticeRoutes } from "./server/routes/projectNotices";
import { registerDiagReportRoutes } from "./server/routes/diagReports";
import { registerMailAiRoutes } from "./server/routes/mailAi";
import { registerProjectStakeholdersRoutes } from "./server/routes/projectStakeholders";
import { registerGlobalSearchRoutes } from "./server/routes/globalSearch";
import { registerObservationRoutes } from "./server/routes/observations";
import { registerCroquisRoutes } from "./server/routes/croquis";
import { registerMeetingRoutes } from "./server/routes/meetings";
import { registerMeetingNotesAiRoutes } from "./server/routes/meetingNotesAi";
import { registerMeetingAttendeeRoutes } from "./server/routes/meetingAttendees";
import { registerMeetingTaskAssigneeRoutes } from "./server/routes/meetingTaskAssignees";
import { registerDocumentTemplateRoutes } from "./server/routes/documentTemplates";
import { registerEmailTemplateRoutes } from "./server/routes/emailTemplates";
import { registerDocumentModelRoutes } from "./server/routes/documentModels";
import { registerContratsMoeRoutes } from "./server/routes/contratsMoe";
import { registerNotesHonorairesRoutes } from "./server/routes/notesHonoraires";
import { registerProfileRoutes } from "./server/routes/profile";
import { registerActivityFeedRoutes } from "./server/routes/activityFeed";
import { registerPushRoutes } from "./server/routes/push";
import { registerMessagingRoutes } from "./server/routes/messaging";
import { registerContactSyncRoutes } from "./server/routes/contactSync";
import { registerGeoProxyRoutes } from "./server/routes/geoProxy";
import { registerGeoTravelRoutes } from "./server/routes/geoTravel";
import { registerStreetViewRoutes } from "./server/routes/streetView";
import { registerMafRoutes } from "./server/routes/maf";
import { registerTimeTrackingRoutes } from "./server/routes/timeTracking";
import { registerLeaveRoutes } from "./server/routes/leave";
import { registerTenderRoutes } from "./server/routes/tenders";
import { registerTenderRssRoutes } from "./server/routes/tenderRss";
import { registerTenderCompetitorRoutes } from "./server/routes/tenderCompetitors";
import { registerAwardNoticeRoutes } from "./server/routes/awardNotices";
import { registerTenderRejectionLetterRoutes } from "./server/routes/tenderRejectionLetter";
import { registerAwardBoampRoutes } from "./server/routes/awardNoticesBoamp";
import { registerAwardGroupArgumentRoutes } from "./server/routes/awardGroupArgument";
import { registerTenderPieceRoutes } from "./server/routes/tenderPieces";
import { registerTenderReferenceRoutes } from "./server/routes/tenderReferences";
import { registerTenderMethodologyRoutes } from "./server/routes/tenderMethodology";
import { registerTenderActivityNoteRoutes } from "./server/routes/tenderActivityNotes";
import { registerTenderAiRoutes } from "./server/routes/tenderAi";
import { registerTenderRssAiRoutes } from "./server/routes/tenderRssAi";
import { registerConsultationDepotRoutes } from "./server/routes/consultationDepots";
import { registerOffresRecuesRoutes } from "./server/routes/offresRecues";
import { registerConsultationDepotPublicRoutes } from "./server/routes/consultationDepotPublic";
import { registerProposalFeasibilityRoutes } from "./server/routes/proposalFeasibility";
import { registerProposalFeasibilityAiRoutes } from "./server/routes/proposalFeasibilityAi";
import { registerProposalRevisionRoutes } from "./server/routes/proposalRevisions";
import { loadFeasibilitySiteData } from "./server/feasibilitySiteData";
import { registerCctpGenerationRoutes } from "./server/routes/cctpGeneration";
import { registerPlanningChantierRoutes } from "./server/routes/planningChantier";
import { registerStudyBoardRoutes } from "./server/routes/studyBoards";
import { registerTenderPartnerSolicitationRoutes } from "./server/routes/tenderPartnerSolicitations";
import { registerMilestoneRoutes } from "./server/routes/milestones";
import { registerContactRoutes } from "./server/routes/contacts";
import { registerContactMergeRoutes } from "./server/routes/contactMerge";
import { registerQualificationRoutes } from "./server/routes/qualifications";
import { registerEntrepriseSearchRoutes } from "./server/routes/entreprisesSearch";
import { registerSuperAdminRoutes } from "./server/routes/superAdmin";
import { registerAdminSupportRoutes } from "./server/routes/adminSupport";
import { registerSupportRoutes } from "./server/routes/support";
import { registerMarchesEntreprisesRoutes } from "./server/routes/marchesEntreprises";
import { registerMarcheSousTraitantsRoutes } from "./server/routes/marcheSousTraitants";
import { registerLotIntervenantsRoutes } from "./server/routes/lotIntervenants";
import { registerTravauxModificatifsRoutes } from "./server/routes/travauxModificatifs";
import { registerMarchesSubsequentsRoutes } from "./server/routes/marchesSubsequents";
import { registerAccordCadreConsultationsRoutes } from "./server/routes/accordCadreConsultations";
import { registerActJournalRoutes } from "./server/routes/actJournal";
import { registerActRegularisationsRoutes } from "./server/routes/actRegularisations";
import { registerActRaoIndicesRoutes } from "./server/routes/actRaoIndices";
import { registerActAppreciationRoutes } from "./server/routes/actAppreciation";
import { registerAccordCadreListingsRoutes } from "./server/routes/accordCadreListings";
import { registerActRecapitulatifRoutes } from "./server/routes/actRecapitulatif";
import { registerBillingRoutes } from "./server/routes/billing";
import { getZohoRedirectUri, registerZohoInvoiceRoutes } from "./server/routes/zohoInvoice";
import { initOAuthStateStore } from "./server/oauthState";
import { registerGoogleCalendarSyncRoutes } from "./server/routes/googleCalendarSync";
import { registerCalendarAccountRoutes } from "./server/routes/calendarAccounts";
import { registerGmailSyncRoutes } from "./server/routes/gmailSync";
import { registerOutlookSyncRoutes } from "./server/routes/outlookSync";
import { registerImapMailSyncRoutes } from "./server/routes/imapMailSync";
import { registerMailAccountRoutes } from "./server/routes/mailAccounts";
import { registerMailLinkRoutes } from "./server/mailLinks";
import { registerMailFolderLinkRoutes } from "./server/mailFolderLinks";
import { registerZohoBooksRoutes } from "./server/routes/zohoBooks";
import { registerRagicRoutes } from "./server/routes/ragic";
import { registerOdooRoutes } from "./server/routes/odoo";
import { registerSuperpdpRoutes } from "./server/routes/superpdp";
import { registerChorusProRoutes } from "./server/routes/chorusPro";
import { registerRegistrationRoutes } from "./server/routes/registration";
import { registerAgencySetupRoutes } from "./server/routes/agencySetup";
import { registerTeamRoutes } from "./server/routes/team";
import { registerStagiairesRoutes } from "./server/routes/stagiaires";
import { registerTenantMembershipRoutes } from "./server/routes/tenantMemberships";
import { runWithTenantContext, activeTenantFor, TENANT_HEADER } from "./server/tenantContext";
import { suspensionFor, TENANT_SUSPENDED_CODE, TENANT_SUSPENDED_MESSAGE } from "./server/tenantSuspension";
import { hasFeature, requireFeature } from './server/experimentalFeatures';
import { checkSessionAal, MFA_REQUIRED_CODE } from "./server/aalGuard";
import { isMfaRecoveryPath, registerMfaEmailRecoveryRoutes } from "./server/mfaEmailRecovery";
import { sanitizeRichHtml } from "./server/richHtml";
import { findMembership, getMemberRole, listMemberships, listTenantMemberIds, resolveActiveTenantId, tenantMembershipsByUser } from "./server/tenantMemberships";
import { registerProposalRoutes } from "./server/routes/proposals";
import { registerInvoiceRoutes } from "./server/routes/invoices";
import { registerInvoiceCancellationRoutes } from "./server/routes/invoiceCancellation";
import { registerOrdresDeServiceRoutes } from "./server/routes/ordresDeService";
import { registerAvenantsMoeRoutes } from "./server/routes/avenantsMoe";
import { registerVisaRoutes } from "./server/routes/visas";
import { registerVisaSuiviRoutes } from "./server/routes/visaSuivi";
import { registerMetreRoutes } from "./server/routes/metres";
import { registerValidationCircuitRoutes } from "./server/routes/validationCircuits";
import { startValidationReminders } from "./server/validationCircuits";
import { registerTvaRoutes } from "./server/routes/tva";
import { registerZohoExpenseRoutes } from "./server/routes/zohoExpense";
import { registerHonorairesEcheancesRoutes } from "./server/routes/honorairesEcheances";
import { registerHonorairesPrevisionnelRoutes } from "./server/routes/honorairesPrevisionnel";
import { registerReceptionRoutes } from "./server/routes/receptions";
import { registerDoeAtelierRoutes } from "./server/routes/doeAtelier";
import { registerDoeAtelierPublicRoutes } from "./server/routes/doeAtelierPublic";
import { startDoeReminders } from "./server/doe/relances";
import { startProposalCallbacks } from "./server/proposalCallbacks";
import { startReserveReminders } from "./server/reserveReminders";
import { registerReserveRoutes } from "./server/routes/reserves";
import { registerGpaReserveRoutes } from "./server/routes/gpaReserves";
import { registerReservePhotoRoutes } from "./server/reservePhotos";
import { registerPermitRoutes } from "./server/routes/permits";
import { registerRfiRoutes } from "./server/routes/rfis";
import { registerProjectRoutes } from "./server/routes/projects";
import { registerPlanRoutes } from "./server/routes/plans";
import { registerPlanQrRoutes } from "./server/routes/planQr";
import { registerDocumentRoutes } from "./server/routes/documents";
import { registerDocumentFolderRoutes } from "./server/routes/documentFolders";
import { registerKnowledgeBaseRoutes } from "./server/routes/knowledgeBase";
import { registerDesktopSyncRoutes } from "./server/routes/desktopSync";
import { registerDesktopAiRoutes } from "./server/routes/desktopAi";
import { registerKnowledgeSharingRoutes } from "./server/routes/knowledgeSharing";
import { registerInspirationRoutes } from "./server/routes/inspirations";
import { registerInspirationCatalogueRoutes } from "./server/routes/inspirationCatalogue";
import { registerInspirationPublicRoutes } from "./server/routes/inspirationPublic";
import { registerTaskRoutes } from "./server/routes/tasks";
import { registerProjectOpenItemsRoutes } from "./server/routes/projectOpenItems";
import { registerPhoneCallRoutes } from "./server/routes/phoneCalls";
import { registerCourrierRoutes } from "./server/routes/courriers";
import { startCourrierReminders } from "./server/courrierReminders";
import { registerPiecesTiersRoutes } from "./server/routes/piecesTiers";
import { registerPiecesTiersPublicRoutes } from "./server/routes/piecesTiersPublic";
import { startPiecesTiersReminders } from "./server/tiers/service";
import { registerProjectStudyRequestRoutes } from "./server/routes/projectStudyRequests";
import { registerSendEmailRoutes } from "./server/routes/sendEmail";
import { registerMailDraftRoutes } from "./server/routes/mailDrafts";
import { registerSiteReportRoutes } from "./server/routes/siteReports";
import { registerSiteReportDiffusionRoutes } from "./server/routes/siteReportDiffusion";
import { registerReserveExportRoutes } from "./server/routes/reserveExports";
import { registerSettingsRoutes } from "./server/routes/settings";
import { registerUploadRoutes } from "./server/routes/uploads";
import { registerStorageAccessRoutes } from "./server/routes/storageAccess";
import { registerExternalStorageRoutes } from "./server/routes/externalStorage";
import { objectPathFromRef } from "./server/storagePaths";
import { registerDesktopStorageRoutes } from "./server/routes/desktopStorage";
import { storageDir } from "./server/offlineAccount";
import { registerAutomationApiKeyRoutes } from "./server/routes/automationApiKeys";
import { registerWebhookRoutes } from "./server/routes/webhooks";
import { createBusinessFileStore } from "./server/externalStorage/storeBusinessFile";
import { registerStorageProviders } from "./server/externalStorage/providers";
import { parseExternalRef } from "./server/externalStorage/externalRef";
import { getConnectionById } from "./server/externalStorage/externalConnection";
import { createProvider } from "./server/externalStorage/providerFactory";
import { tenantSupabaseStorageBytes } from "./server/externalStorage/storageUsage";
import { registerLotRoutes } from "./server/routes/lots";
import { registerAiSuggestionRoutes } from "./server/routes/aiSuggestions";
import { registerCopilotSuggestionRoutes } from "./server/routes/copilotSuggestions";
import { getNextDocNumber as getNextDocNumberImpl } from "./server/getNextDocNumber";
import { getNextAffaireInvoiceNumber as getNextAffaireInvoiceNumberImpl } from "./server/getNextAffaireInvoiceNumber";
import { sanitizeFilename } from "./server/sanitizeFilename";
import { fetchWithTimeout } from "./server/fetchWithTimeout";
import multer from "multer";
import fs from "fs";
import { createClient } from "@supabase/supabase-js";
import * as Sentry from "@sentry/node";
import { startTenderRssPolling } from "./server/tenderRssPoller";
import { startAgentAlerts } from "./server/agentAlerts";
import { startAgentMailInbox } from "./server/agentMailInbox";
import { startAgentMailReview } from "./server/agentMailReview";
import { registerAgentMissionRoutes } from "./server/routes/agentMissions";
import { registerAgentChangeRoutes } from "./server/routes/agentChanges";
import { registerWhatsAppRoutes } from "./server/routes/whatsapp";
import { startAgentMissions } from "./server/agentMissions";
import { startRagIndexing } from "./server/rag/worker";
import { registerRagRoutes } from "./server/routes/rag";
import { registerAgentMailReviewRoutes } from "./server/routes/agentMailReview";
import { notifyTenantAdmins, notifyPlatformAdmins } from "./server/mailer";
import { createRequestWatch, describeAlert, type WatchAlert } from "./server/requestWatch";
import { logAdminAction } from "./server/adminAudit";
import { isMfaEnrollmentRequired, enrollmentAllowedPath, issuesPersistentCredential, MFA_ENROLLMENT_REQUIRED_CODE, MFA_ENROLLMENT_REQUIRED_MESSAGE } from "./server/adminMfaPolicy";
import { registerAgentAlertRoutes } from "./server/routes/agentAlerts";
import { startTenantPurge } from "./server/tenantPurge";
import { startTenantBackups } from "./server/tenantBackup";
import { startNotificationArchiver } from "./server/notificationArchiver";
import { startSyncLogRetention } from "./server/syncLogRetention";
import { startAgentHistoryRetention } from "./server/agentHistoryRetention";
import { startLifecycleEmails } from "./server/lifecycleEmails";
import { startPlanChanges } from "./server/planChanges";
import { startDunning } from "./server/dunning";
import { localizeManifest } from "./server/manifestLocale";
import { PLAN_LIMITS } from "./src/lib/billing";

// Memory storage — files are held in req.file.buffer, uploaded to Supabase Storage
const upload = multer({
  storage: multer.memoryStorage(),
  // Les navigateurs envoient le nom de fichier en UTF-8 ; le défaut latin1
  // de multer changerait « Général » en « GÃ©nÃ©ral ».
  defParamCharset: 'utf8',
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB max
});

// Keep /tmp/uploads only as a static fallback for legacy URLs already in the DB
const uploadDir = '/tmp/uploads';
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

dotenv.config();

// Relais IA du poste de bureau, branché au démarrage quand OFFLINE_MODE est actif.
let desktopAiRelay: { refreshCapabilities(): Promise<void> } | null = null;

// Builds and fully configures the Express app (all middleware + all ~340
// routes) without binding a port — the production entry point (startServer(),
// below) adds the .listen() call. Exported so Supertest can drive the app
// in-process; see tests/testServer.ts.
// Hostname allow-list shared by the CORS and Host-header-redirect middleware
// below — both used to trust whatever the client/proxy sent verbatim
// (reflected Origin, unchecked Host), which lets an arbitrary site get a CORS
// grant or poison a redirect target. archioffice.fr and any tenant subdomain
// (e.g. aacz.archioffice.fr) are legitimate; APP_URL covers non-default
// deployments; localhost/127.0.0.1 covers dev and the Electron desktop client
// (which loads this same server from http://127.0.0.1:<port>).
function isKnownAppHostname(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === 'archioffice.fr' || h.endsWith('.archioffice.fr')) return true;
  if (h === 'localhost' || h === '127.0.0.1') return true;
  if (process.env.APP_URL) {
    try {
      if (h === new URL(process.env.APP_URL).hostname.toLowerCase()) return true;
    } catch { /* malformed APP_URL — ignore */ }
  }
  return false;
}

export async function createApp() {
  const app = express();
  app.set('trust proxy', 1); // trust X-Forwarded-Proto/Host from reverse proxies

  // Baseline security headers (X-Content-Type-Options, HSTS, Referrer-Policy,
  // X-Frame-Options, etc.) — none of this app's own resource loading is
  // cross-origin, so these are safe to turn on wholesale. What's NOT safe to
  // turn on blind:
  //  - contentSecurityPolicy: the app talks to a wide, hard-to-fully-enumerate
  //    set of external hosts from the browser (MapLibre/IGN tiles,
  //    Géorisques, APICARTO, Supabase, the Stancer payment page, Zoho/Chorus
  //    Pro OAuth). A default-src-'self' CSP would break several of those
  //    without a careful per-host audit this pass didn't do — so CSP is left
  //    off except for the one directive that's safe in isolation and closes
  //    the actual finding (missing clickjacking protection): frame-ancestors.
  //  - crossOriginEmbedderPolicy: would block loading any cross-origin
  //    resource (map tiles, Supabase Storage images) that doesn't send back
  //    a matching CORP/CORS header — this app relies on exactly that kind of
  //    loading, so COEP stays off.
  //  - crossOriginOpenerPolicy: helmet's default ('same-origin') severs
  //    `window.opener` the moment a popup THIS app opened navigates to a
  //    different origin — exactly what the Google Contacts OAuth popup does
  //    (src/lib/googleAuth.ts opens a popup that goes to accounts.google.com
  //    and back). The popup's callback page then finds `window.opener` null
  //    and its postMessage back to the opener silently no-ops, so the sync
  //    never completes even though the popup itself reports success.
  //    'same-origin-allow-popups' keeps the isolation this header is for
  //    (protection from windows that open *this* page) while letting popups
  //    *we* open keep their opener reference.
  app.use(helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: { frameAncestors: ["'self'"], defaultSrc: helmetCsp.dangerouslyDisableDefaultSrc },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false,
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' },
  }));

  // CORS headers — must run before any redirect so that redirect responses also
  // carry Access-Control-Allow-Origin (browsers check CORS on redirect responses too).
  // Only grant CORS to known ArchiOffice origins (plus true same-origin callers,
  // e.g. the Electron client talking to its own loopback server) — reflecting
  // any Origin back with credentials:true previously let any site read
  // authenticated responses via a victim's browser.
  app.use((req: any, res: any, next: any) => {
    const origin = req.headers.origin as string | undefined;
    if (origin) {
      let allowed = `${req.protocol}://${req.headers.host}` === origin;
      if (!allowed) {
        try {
          const originUrl = new URL(origin);
          allowed = originUrl.protocol === 'https:' && isKnownAppHostname(originUrl.hostname);
        } catch { /* not a valid absolute origin — ignore */ }
      }
      if (allowed) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
      }
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  // Redirect HTTP → HTTPS so the HTML page and all its assets share the same origin.
  app.use((req, res, next) => {
    // req.headers.host is client/proxy-controlled — reject anything outside the
    // known hostnames before using it to build a redirect target, otherwise an
    // attacker-supplied Host (paired with a spoofed X-Forwarded-Proto: http)
    // could redirect victims to an arbitrary domain.
    const host = req.headers.host || '';
    const hostname = host.split(':')[0];
    if (!isKnownAppHostname(hostname)) {
      return res.status(400).send('Invalid host header');
    }
    if (req.headers['x-forwarded-proto'] === 'http') {
      return res.redirect(301, `https://${host}${req.url}`);
    }
    // Canonicalize bare apex → www so all assets and the HTML share the same origin.
    // Only the exact apex domain is redirected — tenant subdomains (e.g.
    // aacz.archioffice.fr) and www itself must pass through untouched.
    if (host === 'archioffice.fr') {
      return res.redirect(301, `https://www.archioffice.fr${req.url}`);
    }
    next();
  });


  // Serve legacy /uploads/ files (existing DB rows that still point to /tmp paths)
  app.use('/uploads', express.static(uploadDir));
  const PORT = parseInt(process.env.PORT || '3000', 10);

  // Offline desktop mode: SUPABASE_URL points back at this same server, so
  // supabaseAdmin's .from()/.auth/.storage calls loop back here instead of
  // reaching the real Supabase — see the offline-mode plan for why this is
  // additive only and never touches the routes/helpers below.
  if (process.env.OFFLINE_MODE === 'true') {
    const { createOfflineGateway } = await import('./server/offlineGateway');
    app.use(createOfflineGateway({
      postgrestUrl: process.env.OFFLINE_POSTGREST_URL || 'http://127.0.0.1:5555',
      pgUrl: process.env.OFFLINE_PG_URL,
      serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY!,
    }));
  }

  // Dépôt de fichier du serveur MCP (PUT d'octets bruts sur une URL signée) :
  // enregistré AVANT les analyseurs de corps ci-dessous, qui ne doivent jamais
  // voir ce corps (plafond de 10 Mo, et un PDF n'est pas du JSON).
  app.use('/mcp-upload', mcpToolLimiter);
  registerMcpUploadRoute(app, () => supabaseAdmin, `http://127.0.0.1:${PORT}`);

  // Envoi d'e-mail : les pièces jointes arrivent en base64 dans le JSON (25 Mo
  // décodés au plus, soit environ 34 Mo encodés). Le plafond général de 10 Mo
  // renvoyait un 413 dès quelques plans PDF. Plafond relevé pour cette seule
  // route, et seulement pour une requête portant un jeton (le contrôle
  // d'authentification complet intervient plus bas).
  const emailBodyParser = express.json({ limit: '40mb' });
  app.use('/api/send-email', (req, res, next) => {
    if (!req.headers.authorization) return next();
    return emailBodyParser(req, res, next);
  });
  // Même plafond pour un brouillon enregistré avec ses pièces jointes.
  app.use('/api/mail/drafts', (req, res, next) => {
    if (!req.headers.authorization) return next();
    return emailBodyParser(req, res, next);
  });

  app.use(express.json({ limit: '10mb' }));
  app.use(express.urlencoded({ limit: '10mb', extended: true }));

  // Debug middleware for API routes — logs the path only, never the query
  // string: OAuth callbacks (Zoho, Gmail, Outlook, Google Calendar) arrive as
  // /api/.../callback?code=...&state=..., and logging req.originalUrl as-is
  // put that authorization code and state nonce in plaintext server logs.
  // req.path can't replace it here: this middleware mounts on "/api/*", and
  // Express strips the matched prefix from req.path for a path-mounted
  // app.use (see the AUTH_EXEMPT matching below for the same caveat) — it
  // would log "/zoho/callback", not "/api/zoho/callback". Splitting
  // req.originalUrl on "?" keeps the full path without the query string.
  app.use("/api/*", (req, res, next) => {
    console.log(`[API DEBUG] ${req.method} ${req.originalUrl.split("?")[0]}`);
    next();
  });

  // Supabase auth middleware — vérifie le JWT sur toutes les routes /api sauf /api/health
  const supabaseAdmin = createClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  // OAuth `state` nonces are shared across instances via the oauth_states table
  // rather than a per-process Map — the consent redirect can land on a different
  // container than the one that minted the nonce. See server/oauthState.ts.
  initOAuthStateStore(supabaseAdmin);

  // Ensure Supabase Storage buckets exist at startup (after supabaseAdmin is initialized).
  // In offline mode this call loops back into this same server's /storage/v1 shim
  // (see server/offlineGateway.ts), so it must wait until app.listen() below is
  // actually accepting connections — otherwise the loopback request fails outright.
  if (process.env.OFFLINE_MODE !== 'true') {
    await ensureStorageBuckets();
  } else {
    // Application-level local login (distinct from the /auth/v1 shim, which only
    // satisfies supabaseAdmin's own internal calls) — see server/localAuthRoutes.ts.
    const { createLocalAuthRouter } = await import('./server/localAuthRoutes');
    app.use('/api/auth', createLocalAuthRouter(supabaseAdmin));

    // IA réservée aux abonnés payants : le poste ne détient aucune clé, ses appels
    // de modèle sont relayés vers le serveur en ligne qui vérifie l'abonnement et
    // facture le cabinet (server/desktop/aiRelayClient.ts, routes/desktopAi.ts).
    // Le solde de crédits rendu par le serveur en ligne est recopié dans la base
    // locale, que les contrôles de crédit existants continuent de lire.
    const { createDesktopAiRelay } = await import('./server/desktop/aiRelayClient');
    const { setLlmRelay } = await import('@zinkh/archioffice-ai/llm');
    const aiRelay = createDesktopAiRelay({
      onBalance: async (tenantId, balance, billingMode) => {
        await supabaseAdmin.from('tenants').update({
          ai_credit_balance_eur_cents: balance,
          ...(billingMode ? { agent_billing_mode: billingMode } : {}),
        }).eq('id', tenantId);
      },
    });
    setLlmRelay(aiRelay);
    desktopAiRelay = aiRelay;

    // Mounts the background sync engine (server/cloudSync.ts) and its
    // /api/sync status/trigger routes for the rest of this process's life.
    // Called once at boot below when already linked, and live from three
    // places right after they finish an import — server/cloudLinkRoutes.ts
    // (first-run link, and its retry-after-failure route), and
    // server/localCloudUpgrade.ts (a same-session upgrade from a local-only
    // account) — so none of the three needs an app restart before syncing
    // starts. Guarded so a second call (callers are mutually exclusive
    // within one process's life) never tries to mount /api/sync twice.
    let cloudSyncActivated = false;
    const activateCloudSync = async (linkState: import('./server/cloudLinkState').CloudLinkState) => {
      if (cloudSyncActivated) return;
      const { startCloudSync } = await import('./server/cloudSync');
      const { createCloudSyncRouter } = await import('./server/cloudSyncRoutes');
      const cloudSync = await startCloudSync(supabaseAdmin, linkState);
      app.use('/api/sync', createCloudSyncRouter(cloudSync));
      cloudSyncActivated = true;
    };

    // First-run "log into your existing cloud account" flow — see
    // server/cloudLinkRoutes.ts. Mounted alongside local-auth (a first-run
    // install picks one or the other, both routers coexist harmlessly).
    const { createCloudLinkRouter } = await import('./server/cloudLinkRoutes');
    app.use('/api/auth', createCloudLinkRouter(supabaseAdmin, activateCloudSync));

    // Lets an already-configured local-only install switch to cloud-linked
    // without losing its data — see server/localCloudUpgrade.ts.
    const { createLocalCloudUpgradeRouter } = await import('./server/localCloudUpgrade');
    app.use('/api/auth', createLocalCloudUpgradeRouter(supabaseAdmin, activateCloudSync));

    // If already linked, start the background sync engine.
    const { readCloudLinkState } = await import('./server/cloudLinkState');
    const linkState = readCloudLinkState();
    if (linkState?.importCompleted) {
      try {
        await activateCloudSync(linkState);
      } catch (err: any) {
        // A cloud-sync startup failure (e.g. the stored refresh token is no
        // longer valid, or the machine is offline right now) shouldn't take
        // the whole app down — the install still works fully offline
        // against its local data either way; sync just won't run this session.
        console.error('[cloudSync] Failed to start background sync:', err.message);
      }
    }
  }

  // Résolution tenant_id depuis profiles (mis en cache par request).
  // N'auto-provisionne plus de tenant "fantôme" : un compte sans agence doit
  // passer par /api/agency-setup (créer ou rejoindre une agence) — voir
  // src/pages/AgencySetup.tsx et la garde dans ProtectedLayout (src/App.tsx).
  async function getTenantId(userId: string): Promise<string> {
    // Le cabinet actif de la requête, quand elle en désigne un (en-tête
    // X-Tenant-Id, validé contre les adhésions par le middleware
    // d'authentification plus bas). Une personne pouvant exercer dans
    // plusieurs cabinets, `profiles.tenant_id` ne dit plus que son cabinet
    // par défaut — voir server/tenantContext.ts.
    const active = activeTenantFor(userId);
    if (active) return active;

    const { data } = await supabaseAdmin
      .from('profiles')
      .select('tenant_id')
      .eq('id', userId)
      .single();

    if (data?.tenant_id) return data.tenant_id;

    // Pas de cabinet par défaut sur le profil : il reste l'adhésion la plus
    // ancienne, cas d'un compte rattaché uniquement côté adhésions.
    const memberships = await listMemberships(supabaseAdmin, userId);
    if (memberships.length) return memberships[0].tenantId;

    const err: any = new Error("Ce compte n'est rattaché à aucune agence. Veuillez d'abord créer ou rejoindre une agence.");
    err.status = 409;
    err.code = 'NO_TENANT';
    throw err;
  }

  // Le rôle système est celui tenu DANS ce cabinet : gérant du sien, simple
  // collaborateur de l'autre. C'est l'adhésion qui fait foi (`profiles` ne
  // sert plus que de repli, pour son propre cabinet) — voir
  // server/tenantMemberships.ts.
  async function getSystemRole(tenantId: string, userId: string): Promise<string | null> {
    const membership = await getMemberRole(supabaseAdmin, tenantId, userId);
    return membership?.systemRole ?? null;
  }

  // Centralized route guard for admin-only endpoints — checks the caller's
  // system_role in `profiles` (never a client-supplied value: a route that
  // trusted e.g. a request header for this was the exact bug this middleware
  // was introduced to close, see DELETE /api/projects/:id). Mount it as
  // middleware: app.delete("/path", requireRole('admin'), handler).
  function requireRole(...roles: string[]) {
    return async (req: any, res: any, next: any) => {
      try {
        const tenantId = await getTenantId(req.user.id);
        const role = await getSystemRole(tenantId, req.user.id);
        if (!role || !roles.includes(role)) {
          return res.status(403).json({ error: `Réservé aux rôles : ${roles.join(', ')}` });
        }
        req.tenantId = tenantId;
        next();
      } catch (e: any) {
        console.error("[server.ts:1270]", e);
        res.status(e.status || 500).json({ error: e.message || 'Failed to verify role' });
      }
    };
  }

  // ─── Billing / Plan quota ──────────────────────────────────────────────────
  // PLAN_LIMITS is imported from src/lib/billing.ts — the single source of
  // truth shared with the pricing/usage display, instead of a duplicate map.

  // ─── AI Token Pricing ────────────────────────────────────────────────────────
  // Now per model, in the agents package's llm/pricing.ts. With several
  // providers selectable, two flat rates would bill a Claude Opus call (10x
  // Gemini Flash on input, ~8x on output) at Flash prices. So cost became a
  // fact per model there, and margin one knob: AI_PRICE_MARKUP, whose 1.3333
  // default reproduces the flat €0.67 / €4.00 rates this block used to hold,
  // to the cent, for gemini-3-flash-preview.
  //
  // AI_PRICE_INPUT_PER_M / AI_PRICE_OUTPUT_PER_M are consequently no longer
  // read: an instance that set them to move its margin should set
  // AI_PRICE_MARKUP instead, which moves every model at once rather than the
  // single model that pair was calibrated for.

  // Monthly AI credit included per plan (EUR cents). Topped up once per month.
  const PLAN_AI_MONTHLY_CREDIT_CENTS: Record<string, number> = {
    trial: 0, starter: 50, pro: 200, enterprise: 1000,
  };

  // Prepaid credit packs
  const AI_CREDIT_PACKS: Record<string, { amount_cents: number; label: string }> = {
    pack_10: { amount_cents: 1000, label: '10 €' },
    pack_25: { amount_cents: 2500, label: '25 €' },
    pack_50: { amount_cents: 5000, label: '50 €' },
  };

  // Top up plan monthly allowance on first AI call of each month. Atomic:
  // refresh_monthly_ai_credits() checks ai_credit_last_refresh and writes the
  // new balance/timestamp in the SAME statement, so two concurrent
  // first-calls-of-the-month can't both read "not yet refreshed" and both
  // credit the tenant — a plain read-then-write here let exactly that
  // happen (security audit finding).
  async function maybeRefreshMonthlyCredits(tenantId: string, plan: string): Promise<void> {
    // Poste de bureau : le solde local n'est qu'un miroir du cabinet en ligne.
    if (process.env.OFFLINE_MODE === 'true') return;
    const included = PLAN_AI_MONTHLY_CREDIT_CENTS[plan] ?? 0;
    await supabaseAdmin.rpc('refresh_monthly_ai_credits', { p_tenant_id: tenantId, p_amount_cents: included });
  }

  // Conservative upper bound on a single model call's output, used only to
  // size a pre-call reservation (see reserveAiCredit/settleAiCredit below) —
  // never passed to the provider itself. Matches the hard max_tokens the
  // Anthropic/Mistral adapters already enforce (llm/anthropic.ts,
  // llm/mistral.ts); Gemini has no equivalent cap in code, so this is the
  // assumption used for the reservation math on that provider, not a real
  // limit — if a Gemini response ever exceeds it, settleAiCredit's delta
  // charges the (small) difference after the fact rather than blocking it.
  const RESERVE_MAX_OUTPUT_TOKENS = 16000;

  // Poste de bureau (OFFLINE_MODE) : l'IA est relayée vers le serveur en ligne,
  // qui réserve, règle et enregistre les crédits du cabinet (routes/desktopAi.ts).
  // Les fonctions de crédit ci-dessous n'ont donc rien à débiter localement :
  // un second débit sur la copie locale serait un double comptage.
  const billedByCloud = process.env.OFFLINE_MODE === 'true';

  async function estimateReserveCents(provider: string, model: string, inputTokens: number, audioInputTokens = 0): Promise<number> {
    if (billedByCloud) return 0;
    const { priceEurCents } = await import('@zinkh/archioffice-ai/llm');
    return priceEurCents(provider, model, inputTokens, RESERVE_MAX_OUTPUT_TOKENS, audioInputTokens);
  }

  // Reserves a conservative worst-case cost BEFORE calling the model — the
  // atomic half of the fix (see reserve_ai_credit() in
  // supabase/migrate_ai_billing_atomicity.sql): the balance check and the
  // deduction happen in one SQL statement, so a burst of concurrent
  // requests against a low balance can no longer all pass a stale
  // pre-check and each run (and cost real money against our own provider
  // bill) before any of them deducts. Returns false when the balance can't
  // cover the reservation — the caller must 402 without ever invoking the
  // model.
  async function reserveAiCredit(tenantId: string, estimateCents: number): Promise<boolean> {
    if (billedByCloud) return true;
    const { data } = await supabaseAdmin.rpc('reserve_ai_credit', { p_tenant_id: tenantId, p_amount_cents: estimateCents });
    return !!data;
  }

  // Refunds a reservation IN FULL when the call never completed (network
  // error, timeout) — a plain settle_ai_credit credit with no usage row,
  // since no tokens were actually consumed. Deliberately separate from
  // settleAiCredit: that function prices the call via priceEurCents, which
  // floors even a zero-token call at 1 cent (same rule a real, tiny call
  // gets) — using it here would leave a 1-cent phantom charge on a call
  // that never ran at all.
  async function refundAiCredit(tenantId: string, cents: number): Promise<void> {
    if (billedByCloud) return;
    await supabaseAdmin.rpc('settle_ai_credit', { p_tenant_id: tenantId, p_delta_cents: cents });
  }

  // Reconciles a prior reserveAiCredit() against the real cost once usage is
  // known: refunds the unused portion of the reservation, or — when the
  // reservation under-estimated — charges the difference, floored at zero
  // either way (settle_ai_credit() in the same migration). Also records the
  // usage row, same shape as the old deductAiCredit.
  async function settleAiCredit(params: {
    tenantId: string; userId: string;
    agentId: string | null; conversationId: string | null;
    endpointType: 'agent' | 'suggest_articles' | 'transcription' | 'speech' | 'tender_ai' | 'cctp_generation' | 'proposal_ai' | 'planning_generation';
    provider: string; model: string;
    reservedCents: number;
    inputTokens: number; outputTokens: number;
    audioInputTokens?: number;
  }): Promise<{ newBalance: number; costCents: number }> {
    if (billedByCloud) return { newBalance: 0, costCents: 0 };
    const { priceEurCents } = await import('@zinkh/archioffice-ai/llm');
    const audioInputTokens = params.audioInputTokens ?? 0;
    const costCents = priceEurCents(params.provider, params.model, params.inputTokens, params.outputTokens, audioInputTokens);
    // Positive delta = refund (reservation was more than the real cost, the
    // common case since it assumes RESERVE_MAX_OUTPUT_TOKENS); negative =
    // extra charge for the rare call that ran past that assumption.
    const delta = params.reservedCents - costCents;
    await supabaseAdmin.rpc('settle_ai_credit', { p_tenant_id: params.tenantId, p_delta_cents: delta });
    const { data: t } = await supabaseAdmin.from('tenants')
      .select('ai_credit_balance_eur_cents').eq('id', params.tenantId).single();
    const newBalance = (t as any)?.ai_credit_balance_eur_cents ?? 0;
    await supabaseAdmin.from('agent_token_usage').insert({
      tenant_id: params.tenantId, agent_id: params.agentId,
      user_id: params.userId, conversation_id: params.conversationId,
      tokens_used: params.inputTokens + audioInputTokens + params.outputTokens,
      input_tokens: params.inputTokens + audioInputTokens, output_tokens: params.outputTokens,
      cost_eur_cents: costCents, endpoint_type: params.endpointType,
      provider: params.provider, model: params.model,
    });
    return { newBalance, costCents };
  }

  // Deduct cost from tenant balance and log usage
  async function deductAiCredit(params: {
    tenantId: string; userId: string;
    agentId: string | null; conversationId: string | null;
    endpointType: 'agent' | 'suggest_articles' | 'transcription' | 'speech' | 'tender_ai' | 'cctp_generation';
    // Which model actually ran: per-token cost differs by an order of
    // magnitude between them, so the charge can't be computed without it.
    provider: string; model: string;
    inputTokens: number; outputTokens: number;
    // Jetons d'entrée AUDIO (dictée vocale), comptés à part parce qu'ils se
    // facturent à un autre tarif que le texte. Absent sur un appel texte.
    audioInputTokens?: number;
  }): Promise<{ newBalance: number; costCents: number }> {
    if (billedByCloud) return { newBalance: 0, costCents: 0 };
    const { priceEurCents } = await import('@zinkh/archioffice-ai/llm');
    const audioInputTokens = params.audioInputTokens ?? 0;
    const costCents = priceEurCents(params.provider, params.model, params.inputTokens, params.outputTokens, audioInputTokens);
    await supabaseAdmin.rpc('deduct_ai_credits', { p_tenant_id: params.tenantId, p_amount_cents: costCents });
    const { data: t } = await supabaseAdmin.from('tenants')
      .select('ai_credit_balance_eur_cents').eq('id', params.tenantId).single();
    const newBalance = (t as any)?.ai_credit_balance_eur_cents ?? 0;
    await supabaseAdmin.from('agent_token_usage').insert({
      tenant_id: params.tenantId, agent_id: params.agentId,
      user_id: params.userId, conversation_id: params.conversationId,
      // Les jetons audio sont des jetons d'entrée : ils comptent dans les
      // mêmes colonnes que le texte, seul leur tarif diffère (au-dessus, dans
      // priceEurCents). Une colonne de plus n'apporterait rien que
      // endpoint_type='transcription' ne dise déjà.
      tokens_used: params.inputTokens + audioInputTokens + params.outputTokens,
      input_tokens: params.inputTokens + audioInputTokens, output_tokens: params.outputTokens,
      cost_eur_cents: costCents, endpoint_type: params.endpointType,
      // Recorded so a usage line can be read back together with the rate
      // that produced it — without these two columns a €0.40 call and a
      // €4.00 call are indistinguishable after the fact.
      provider: params.provider, model: params.model,
    });
    return { newBalance, costCents };
  }

  async function getTenantPlan(tenantId: string): Promise<{ plan: string; trial_ends_at: string | null; is_expired: boolean }> {
    const { data } = await supabaseAdmin.from('tenants').select('plan, trial_ends_at').eq('id', tenantId).single();
    if (!data) return { plan: 'trial', trial_ends_at: null, is_expired: false };
    const isTrial = (data as any).plan === 'trial';
    const isExpired = isTrial && (data as any).trial_ends_at && new Date((data as any).trial_ends_at) < new Date();
    return {
      plan: isExpired ? 'expired' : (data as any).plan,
      trial_ends_at: (data as any).trial_ends_at ?? null,
      is_expired: !!isExpired,
    };
  }

  async function checkQuota(tenantId: string, resource: 'projects' | 'users' | 'documents'): Promise<void> {
    const { plan, is_expired } = await getTenantPlan(tenantId);
    if (is_expired) {
      const err: any = new Error("Votre période d'essai a expiré. Veuillez souscrire à un abonnement.");
      err.status = 402;
      throw err;
    }
    const limits = PLAN_LIMITS[plan] ?? PLAN_LIMITS.trial;
    const limit = limits[resource];
    if (limit >= 999) return;
    let count = 0;
    if (resource === 'projects') {
      const { count: c } = await supabaseAdmin.from('projects').select('*', { count: 'exact', head: true }).eq('tenant_id', tenantId);
      count = c ?? 0;
    } else if (resource === 'users') {
      // Compté sur les adhésions : une personne rattachée à ce cabinet sans
      // l'avoir en cabinet par défaut compte tout autant.
      count = (await listTenantMemberIds(supabaseAdmin, tenantId)).length;
    } else if (resource === 'documents') {
      const { count: c } = await supabaseAdmin.from('documents').select('*', { count: 'exact', head: true }).eq('tenant_id', tenantId);
      count = c ?? 0;
    }
    if (count >= limit) {
      const err: any = new Error(`Limite du plan atteinte : ${limit} ${resource}. Passez à un plan supérieur.`);
      err.status = 402;
      throw err;
    }
  }

  // Storage quota, checked in bytes rather than row count — the "documents"
  // resource above is unlimited on every active tier, but storage_mb
  // still caps total upload size on every tier.
  async function checkStorageQuota(tenantId: string, incomingBytes: number): Promise<void> {
    const { plan, is_expired } = await getTenantPlan(tenantId);
    if (is_expired) {
      const err: any = new Error("Votre période d'essai a expiré. Veuillez souscrire à un abonnement.");
      err.status = 402;
      throw err;
    }
    const limits = PLAN_LIMITS[plan] ?? PLAN_LIMITS.trial;
    const usedBytes = await tenantSupabaseStorageBytes(supabaseAdmin, tenantId);
    const limitBytes = limits.storage_mb * 1024 * 1024;
    if (usedBytes + incomingBytes > limitBytes) {
      const err: any = new Error(`Limite de stockage atteinte (${limits.storage_mb} Mo pour votre agence). Libérez de l’espace ou augmentez votre stockage.`);
      err.code = 'STORAGE_QUOTA_EXCEEDED';
      err.status = 402;
      throw err;
    }
  }

  // ─── Supabase Storage helpers ───────────────────────────────────────────────

  // These hold business documents (CCTP, plans, CVs, chat/feed attachments,
  // meeting-site photos) — private, unlike "logos" (agency branding/avatars),
  // which is meant to be public. uploadToStorage() below still returns a
  // getPublicUrl()-shaped string for these (that call just builds a URL
  // string; it doesn't check the bucket's actual public/private flag), so
  // every existing DB row keeps working as a stable object *reference* — see
  // server/storagePaths.ts and server/routes/storageAccess.ts, which exchange
  // that reference for a short-lived signed URL after checking the caller's
  // tenant owns it.
  async function ensureStorageBuckets() {
    for (const bucket of ['documents', 'plans', 'cv', 'message-attachments', 'feed-attachments', 'meeting-photos', 'reserve-photos', 'support-attachments']) {
      const { data: existing } = await supabaseAdmin.storage.getBucket(bucket);
      if (!existing) {
        const { error } = await supabaseAdmin.storage.createBucket(bucket, { public: false, fileSizeLimit: 52428800 });
        if (error && !error.message.includes('already exists')) {
          console.error(`[storage] Failed to create bucket "${bucket}":`, error.message);
        } else {
          console.log(`[storage] Created bucket "${bucket}"`);
        }
      } else if ((existing as any).public) {
        // Migrates a bucket created by an older deploy (when these were
        // still `public: true`) — existing object URLs keep resolving the
        // same way, they just now require a signed URL instead of being
        // fetchable directly.
        const { error } = await supabaseAdmin.storage.updateBucket(bucket, { public: false });
        if (error) {
          console.error(`[storage] Failed to make bucket "${bucket}" private:`, error.message);
        } else {
          console.log(`[storage] Migrated bucket "${bucket}" to private`);
        }
      }
    }
  }

  async function uploadToStorage(bucket: string, storagePath: string, buffer: Buffer, mimetype: string): Promise<string> {
    const { error } = await supabaseAdmin.storage
      .from(bucket)
      .upload(storagePath, buffer, { contentType: mimetype, upsert: false });
    if (error) throw new Error(`Storage upload failed: ${error.message}`);
    const { data } = supabaseAdmin.storage.from(bucket).getPublicUrl(storagePath);
    return data.publicUrl;
  }

  async function deleteFromStorage(bucket: string, fileUrl: string) {
    // Nom d'objet décodé : l'URL est encodée (« Villa%20Martin ») alors que
    // `remove()` attend le nom réel, et un fichier à nom lisible n'était sinon
    // jamais trouvé, donc jamais supprimé, sans qu'aucune erreur le dise.
    const path = objectPathFromRef(bucket, fileUrl);
    await supabaseAdmin.storage.from(bucket).remove([path]).catch(() => {});
  }

  // Les documents, plans et visas d'un cabinet qui a branché son propre espace
  // (Google Drive, Dropbox, Nextcloud, kDrive) n'y vont plus. Cette couche est
  // la seule à le savoir : les dix autres modules de routes continuent d'appeler
  // uploadToStorage/deleteFromStorage directement, sans rien changer. Voir
  // server/externalStorage/storeBusinessFile.ts.
  const { storeBusinessFile, removeBusinessFile, relocateBusinessFile } = createBusinessFileStore({
    supabaseAdmin, uploadToStorage, deleteFromStorage, checkStorageQuota,
  });
  registerStorageProviders(supabaseAdmin);

  /** Les octets d'un fichier hébergé sur l'espace de stockage du cabinet, ou
   *  null si la référence n'en est pas une (l'appelant reprend alors ses
   *  chemins habituels). */
  async function readExternalBusinessFile(tenantId: string, fileUrl: string) {
    const ref = parseExternalRef(fileUrl);
    if (!ref) return null;
    const connection = await getConnectionById(supabaseAdmin, tenantId, ref.connectionId);
    if (!connection) return null;
    const stream = await createProvider(connection).openReadStream(ref.externalId);
    const chunks: Buffer[] = [];
    for await (const chunk of stream.body) chunks.push(Buffer.from(chunk as any));
    return { buffer: Buffer.concat(chunks), contentType: stream.contentType };
  }

  // ───────────────────────────────────────────────────────────────────────────

  // The local-auth routes are only ever registered when OFFLINE_MODE=true (see
  // above), so these entries are inert in the normal cloud deployment.
  // Surveillance du volume de requêtes par identité (server/requestWatch.ts) : plafond et
  // alerte, pour qu'un compte ou un jeton compromis ne puisse pas aspirer les données
  // sans que personne ne soit prévenu. Chaque franchissement est journalisé, puis envoyé
  // aux administrateurs de la plateforme (et du cabinet concerné) sans jamais bloquer
  // la requête si l'envoi échoue.
  const requestWatch = createRequestWatch({
    onAlert: (a: WatchAlert) => {
      console.warn('[requestWatch]', JSON.stringify(a));
      void (async () => {
        try {
          await logAdminAction(supabaseAdmin, { id: a.subject.startsWith('ip:') ? undefined : a.subject }, `security.${a.kind}.${a.level}`, a.tenantId, {
            subject: a.subject, count: a.count, limit: a.limit, path: a.path,
          });
          const { subject, html } = describeAlert(a);
          await notifyPlatformAdmins(supabaseAdmin, subject, html);
          if (a.tenantId) await notifyTenantAdmins(supabaseAdmin, a.tenantId, subject, html);
        } catch (e: any) {
          console.error('[requestWatch] alert delivery failed:', e?.message || e);
        }
      })();
    },
  });

  const AUTH_EXEMPT = [
    "/api/health", "/api/public", "/api/billing/webhook",
    "/api/auth/local-status", "/api/auth/local-setup", "/api/auth/local-login",
    "/api/auth/cloud-link-status", "/api/auth/cloud-link", "/api/auth/cloud-link-import",
    // server/localCloudUpgrade.ts authenticates the caller itself (a valid
    // local-account JWT, checked inline) rather than via this middleware —
    // same reasoning as the cloud-link-* entries above.
    "/api/auth/cloud-link-upgrade", "/api/auth/cloud-link-upgrade-export",
    // Zoho's and Google's OAuth redirects back to us are a bare browser
    // navigation — they can't carry our app's JWT. These recover the
    // tenant (and, for Google Calendar, the user) from a one-time state
    // nonce instead (server/oauthState.ts), not from req.user.
    "/api/zoho-sign/callback", "/api/zoho/callback", "/api/zoho-books/callback", "/api/google-calendar/callback", "/api/gmail/callback", "/api/outlook/callback",
    // Called by Ragic itself (external, no JWT) — authenticated via a
    // `secret` query param checked against the tenant's own ragic_api_key
    // inside the handler, not via our session auth. Was missing here, so
    // the auth middleware 401'd it before that check ever ran.
    "/api/ragic/webhook",
    // Sert un fichier hébergé sur l'espace de stockage du cabinet. Atteinte
    // par window.open() ou par le `src` d'une balise <img>, donc sans en-tête
    // Authorization possible — exactement comme une URL signée Supabase. C'est
    // le jeton signé du chemin qui authentifie, vérifié dans le handler
    // (server/externalStorage/externalTicket.ts).
    "/api/storage/external",
    // La redirection de Google après consentement est une navigation nue, sans
    // JWT : le cabinet est récupéré depuis le nonce à usage unique
    // (server/oauthState.ts). Le préfixe est exact, donc
    // /api/external-storage/callback-url, lui, reste authentifié.
    "/api/external-storage/callback",
    // Appelée par Telegram lui-même (pas de JWT possible) — authentifiée par
    // le secret de webhook vérifié dans le handler (server/routes/telegram.ts),
    // sur le même principe que /api/ragic/webhook ci-dessus.
    "/api/telegram/webhook",
    // Appelée par la passerelle Evolution API (pas de JWT) : le jeton secret du cabinet, dans
    // l'adresse, est vérifié dans le handler (server/routes/whatsapp.ts).
    "/api/whatsapp/webhook",
  ];

  app.use("/api", async (req: any, res: any, next: any) => {
    // Strip the query string before matching: req.originalUrl includes it
    // (req.path, the alternative, is relative to this middleware's "/api"
    // mount point and would silently break every other entry in the list
    // instead). The Zoho OAuth callbacks below always arrive as e.g.
    // /api/zoho/callback?code=...&state=..., so matching the raw
    // originalUrl could never succeed for them.
    const pathOnly = req.originalUrl.split("?")[0];
    if (AUTH_EXEMPT.some(p => pathOnly === p || pathOnly.startsWith(p + "/"))) {
      return next();
    }
    // Point de passage unique vers la route : un cabinet suspendu par le
    // superadmin est refusé ici pour TOUS les modes d'authentification (session,
    // jetons MCP, Telegram, relais mail, clé d'automatisation) — voir
    // server/tenantSuspension.ts. `humanUser` n'est fourni que pour une session
    // humaine, ce qui laisse au superadmin l'accès à un cabinet suspendu.
    const proceed = async (userId: string, tenantId: string | null, humanUser?: any, tokenKind?: string) => {
      // Plafond de volume par personne : refus 429 et alerte avant tout traitement.
      // Un appareil de synchronisation desktop fait légitimement bien plus de requêtes.
      const verdict = requestWatch.record({
        subject: userId, tenantId, path: pathOnly,
        multiplier: tokenKind === 'desktop' ? 5 : 1,
      });
      if (!verdict.allowed) {
        res.setHeader('Retry-After', String(verdict.retryAfterSeconds ?? 60));
        return res.status(429).json({
          error: "Trop de requêtes en peu de temps. L'activité de ce compte est limitée, veuillez réessayer plus tard.",
          code: 'RATE_LIMITED_VOLUME',
        });
      }
      const suspension = await suspensionFor(supabaseAdmin, {
        userId, tenantId, user: humanUser, method: req.method, pathOnly,
      });
      if (suspension) {
        return res.status(403).json({ error: TENANT_SUSPENDED_MESSAGE, code: TENANT_SUSPENDED_CODE });
      }
      return runWithTenantContext({ userId, tenantId }, next);
    };

    const token = req.headers.authorization?.split(" ")[1];
    if (!token) return res.status(401).json({ error: "Authentification requise" });
    const clientIp = req.ip || 'inconnue';
    const authBlock = requestWatch.isAuthBlocked(`ip:${clientIp}`);
    if (!authBlock.allowed) {
      res.setHeader('Retry-After', String(authBlock.retryAfterSeconds ?? 900));
      return res.status(429).json({ error: "Trop de tentatives d'authentification. Veuillez réessayer plus tard.", code: 'AUTH_RATE_LIMITED' });
    }
    const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);
    if (error || !user) {
      // Pas un JWT Supabase — peut être un jeton MCP (voir
      // packages/archioffice-agents/src/server/mcp/*.ts) : les outils MCP
      // rappellent cette même API en boucle locale avec leur propre jeton,
      // exactement comme les outils d'agent le font avec le JWT de
      // l'utilisateur (internalApi.ts). Préfixe reconnaissable (mcp_at_),
      // donc pas de lookup en base pour un JWT Supabase mal formé.
      if (token.startsWith('mcp_at_')) {
        const { resolveMcpAccessToken } = await import('@zinkh/archioffice-agents/server');
        // L'en-tête X-Tenant-Id n'est pas une autorisation : il fige l'agence
        // d'un outil déjà démarré (voir mcp/dispatch.ts), et n'est retenu que si
        // la personne est membre de ce cabinet MAINTENANT. Sans lui, c'est
        // l'agence sélectionnée pour cette connexion, elle aussi revérifiée.
        const pinned = (req.headers[TENANT_HEADER] as string | undefined)?.trim() || null;
        const resolved = await resolveMcpAccessToken(supabaseAdmin, token, { pinnedTenantId: pinned });
        if (resolved?.tenantId) {
          req.user = { id: resolved.userId };
          req.activeTenantId = resolved.tenantId;
          return proceed(resolved.userId, resolved.tenantId);
        }
        if (resolved) {
          return res.status(403).json({
            error: resolved.agencyState === 'access_lost' ? "Accès refusé à l'agence de cette connexion MCP." : "Aucune agence sélectionnée pour cette connexion MCP.",
            code: resolved.agencyState === 'access_lost' ? 'AGENCY_ACCESS_DENIED' : 'AGENCY_NOT_SELECTED',
          });
        }
      }
      // Même principe pour le bot Telegram (server/telegramBot.ts) : le
      // webhook rappelle /api/agents/:id/chat avec le jeton de la liaison
      // plutôt qu'un JWT, puisque Telegram n'en fournit aucun.
      if (token.startsWith('tg_at_')) {
        const resolved = await resolveTelegramAccessToken(supabaseAdmin, token);
        if (resolved) {
          req.user = { id: resolved.userId };
          req.activeTenantId = resolved.tenantId;
          return proceed(resolved.userId, resolved.tenantId);
        }
      }
      // Même principe pour le relevé de la messagerie entrante partagée
      // (server/agentMailInbox.ts) : un email transféré reconnu rappelle
      // /api/agents/:id/chat avec ce jeton plutôt qu'un JWT, puisqu'il n'y a
      // personne de vivant derrière ce déclenchement. Jeton à usage unique
      // et de quelques minutes (server/agentMailRelayTokens.ts), à la
      // différence des liaisons persistantes mcp_at_/tg_at_ ci-dessus.
      if (token.startsWith('mail_at_')) {
        const resolved = await resolveMailRelayToken(supabaseAdmin, token);
        if (resolved) {
          req.user = { id: resolved.userId };
          req.activeTenantId = resolved.tenantId;
          return proceed(resolved.userId, resolved.tenantId);
        }
      }
      // Appareil de synchronisation desktop (Explorateur Windows, Finder macOS) — voir
      // server/desktop/deviceTokens.ts et docs/desktop-sync-contract.md. Contrairement à un
      // jeton MCP, il ne donne accès QU'À /api/desktop/v1 : un fichier de configuration
      // d'un poste ne doit pas ouvrir l'API entière. Le cabinet se désigne par X-Tenant-Id,
      // revérifié contre les adhésions comme pour une session.
      if (token.startsWith('ds_at_')) {
        const inDesktopScope = pathOnly === "/api/desktop/v1" || pathOnly.startsWith("/api/desktop/v1/");
        if (!inDesktopScope) {
          return res.status(403).json({ error: "Ce jeton d'appareil ne donne accès qu'à la synchronisation desktop.", code: 'DEVICE_SCOPE' });
        }
        const resolved = await resolveDeviceToken(supabaseAdmin, token);
        if (resolved?.status === 'revoked') {
          return res.status(401).json({ error: "Cet appareil a été révoqué.", code: 'DEVICE_REVOKED' });
        }
        if (resolved?.status === 'expired') {
          return res.status(401).json({ error: "Le jeton de cet appareil a expiré.", code: 'DEVICE_EXPIRED' });
        }
        if (resolved?.status === 'ok') {
          const requested = (req.headers[TENANT_HEADER] as string | undefined)?.trim() || null;
          // Seuls l'enregistrement des appareils et la liste des cabinets se passent de cabinet.
          const needsNoTenant = pathOnly === "/api/desktop/v1/roots" || pathOnly.startsWith("/api/desktop/v1/devices");
          if (!requested && !needsNoTenant) {
            return res.status(400).json({ error: "L'en-tête X-Tenant-Id est requis.", code: 'TENANT_REQUIRED' });
          }
          let deviceTenantId: string | null = null;
          if (requested) {
            try {
              deviceTenantId = await resolveActiveTenantId(supabaseAdmin, resolved.userId, requested);
            } catch (e: any) {
              return res.status(e.status || 403).json({ error: e.message, code: e.code });
            }
          }
          req.user = { id: resolved.userId };
          req.deviceId = resolved.deviceId;
          req.activeTenantId = deviceTenantId;
          return proceed(resolved.userId, deviceTenantId, undefined, 'desktop');
        }
      }
      // Clé d'automatisation (n8n, ou tout appelant HTTP externe) — voir
      // server/automationApiKeys.ts. Liaison persistante et révocable comme
      // tg_at_, pas à usage unique comme mail_at_ : un scénario n8n rappelle
      // la même clé à chaque exécution.
      if (token.startsWith('auto_at_')) {
        const resolved = await resolveAutomationApiKey(supabaseAdmin, token);
        if (resolved) {
          req.user = { id: resolved.userId };
          req.activeTenantId = resolved.tenantId;
          return proceed(resolved.userId, resolved.tenantId);
        }
      }
      requestWatch.recordAuthFailure(`ip:${clientIp}`, pathOnly);
      return res.status(401).json({ error: "Token invalide" });
    }
    // Second facteur : une session aal1 d'un compte protégé par TOTP n'ouvre
    // rien, quel que soit le client (server/aalGuard.ts). Refus par défaut si le
    // niveau est illisible. Ne concerne que les JWT de session : les jetons
    // mcp_at_, tg_at_, ds_at_ ... sont résolus plus haut et ont leur propre
    // révocation.
    const aalVerdict = await checkSessionAal(supabaseAdmin, user.id, token);
    // Seule exception : la récupération par code e-mail (server/mfaEmailRecovery.ts).
    // La personne qui a perdu son application est en aal1 par définition ; ces deux
    // routes contrôlent elles-mêmes la session (adresse du jeton, code à usage unique).
    if (!aalVerdict.ok && !(aalVerdict.body.code === MFA_REQUIRED_CODE && isMfaRecoveryPath(pathOnly))) {
      return res.status(aalVerdict.status).json(aalVerdict.body);
    }
    const noSecondFactor = aalVerdict.ok ? aalVerdict.noSecondFactor : undefined;
    req.user = user;

    // Cabinet actif de la requête. L'en-tête n'est jamais cru sur parole :
    // il n'est retenu que s'il correspond à une adhésion réelle, sinon la
    // requête est refusée en 403 TENANT_NOT_MEMBER — ce qui permet au client
    // d'effacer un cabinet resté sélectionné après un départ (voir
    // src/lib/activeTenant.ts) plutôt que de basculer silencieusement sur un
    // autre cabinet que celui affiché à l'écran.
    const requestedTenantId = (req.headers[TENANT_HEADER] as string | undefined)?.trim() || null;
    let activeTenantId: string | null = null;
    if (requestedTenantId) {
      try {
        activeTenantId = await resolveActiveTenantId(supabaseAdmin, user.id, requestedTenantId);
      } catch (e: any) {
        return res.status(e.status || 403).json({ error: e.message, code: e.code });
      }
    }
    req.activeTenantId = activeTenantId;
    // Double authentification obligatoire pour les administrateurs du cabinet servi
    // (server/adminMfaPolicy.ts) : sans facteur vérifié, tout /api est refusé sauf ce dont
    // l'écran d'inscription a besoin. Les autres rôles ne sont jamais bloqués.
    // Une lecture impossible refuse, comme aalGuard : un échec silencieux ouvrirait la porte.
    try {
      if (await isMfaEnrollmentRequired(supabaseAdmin, user.id, noSecondFactor, {
        activeTenantId,
        issuesCredential: issuesPersistentCredential(req.method, pathOnly),
      })) {
        if (!enrollmentAllowedPath(pathOnly)) {
          return res.status(403).json({ error: MFA_ENROLLMENT_REQUIRED_MESSAGE, code: MFA_ENROLLMENT_REQUIRED_CODE });
        }
        // /api/me le répète à l'interface, qui affiche l'inscription au lieu de l'application.
        req.mfaEnrollmentRequired = true;
      }
    } catch (e: any) {
      console.error('[adminMfaPolicy]', e?.message || e);
      return res.status(503).json({ error: 'Vérification du double facteur impossible. Réessayez dans un instant.', code: 'MFA_CHECK_FAILED' });
    }
    // `next()` (et toute la suite asynchrone de la requête) s'exécute dans ce
    // contexte : c'est ainsi que getTenantId() le retrouve sans que chaque
    // route ait à le transporter.
    return proceed(user.id, activeTenantId, user);
  });

  // Affaire archivée : lecture seule pour tout ce qui s'y rattache. Monté ici,
  // après l'authentification et avant toute route (server/archivedProjectGuard.ts).
  // Collaborateur externe (confrère invité sur une affaire) : refus par défaut,
  // seul /api/shared lui est ouvert (server/guestAccessGuard.ts). Avant toute route.
  app.use("/api", guestAccessGuard({ supabaseAdmin, getTenantId }));
  app.use("/api", archivedProjectGuard({ supabaseAdmin, getTenantId }));
  // Tâches automatiques d'une affaire : resynchronisées après l'écriture d'une source (server/taskSync.ts).
  app.use("/api", taskSyncTrigger({ supabaseAdmin, getTenantId }));

  app.get("/api/health", (req, res) => {
    res.json({ status: "ok" });
  });

  async function requireTenantAdmin(userId: string): Promise<string> {
    const tenantId = await getTenantId(userId);
    if ((await getSystemRole(tenantId, userId)) !== 'admin') {
      const err: any = new Error("Réservé aux administrateurs de l'agence");
      err.status = 403;
      throw err;
    }
    return tenantId;
  }

  async function isAdmin(tenantId: string, userId: string): Promise<boolean> {
    return (await getSystemRole(tenantId, userId)) === 'admin';
  }

  // Allows: the person themselves, a tenant admin, or the target's direct manager (profiles.manager_id).
  async function requireManagerOf(tenantId: string, targetUserId: string, actingUserId: string): Promise<void> {
    if (targetUserId === actingUserId) return;
    if (await isAdmin(tenantId, actingUserId)) return;
    // Le supérieur hiérarchique se lit sur l'adhésion : il n'est pas le même
    // d'un cabinet à l'autre.
    const target = await getMemberRole(supabaseAdmin, tenantId, targetUserId);
    if (target?.managerId === actingUserId) return;
    const err: any = new Error("Réservé au manager de cette personne ou à un administrateur");
    err.status = 403;
    throw err;
  }

  // Resolves the set of profile ids that report to `managerId` (direct reports only).
  // If `includeAllForAdmin` is true and the manager is a tenant admin, returns every profile in the tenant instead.
  async function resolveReportIds(tenantId: string, managerId: string, includeAllForAdmin: boolean): Promise<string[]> {
    if (includeAllForAdmin && await isAdmin(tenantId, managerId)) {
      return listTenantMemberIds(supabaseAdmin, tenantId);
    }
    // Le rattachement hiérarchique se lit d'abord sur l'adhésion (il diffère
    // d'un cabinet à l'autre), et sur `profiles` pour les comptes qu'aucune
    // adhésion ne couvre encore. Deux requêtes, pas une par personne.
    const [memberships, { data: profileReports }] = await Promise.all([
      tenantMembershipsByUser(supabaseAdmin, tenantId),
      supabaseAdmin.from('profiles').select('id').eq('tenant_id', tenantId).eq('manager_id', managerId),
    ]);
    const reports = new Set<string>();
    memberships.forEach((m, userId) => { if (m.managerId === managerId) reports.add(userId); });
    (profileReports || []).forEach((p: any) => { if (!memberships.has(p.id)) reports.add(p.id); });
    return [...reports];
  }

  // Callers are expected to reject implausible ranges before this point (see
  // POST /api/leave_requests) — this cap is a second line of defense so a
  // pathological date pair (e.g. years apart) can't block the event loop by
  // iterating day-by-day for the life of the request.
  const BUSINESS_DAYS_MAX_SPAN = 3660; // ~10 years
  function businessDaysBetween(startDateStr: string, endDateStr: string): number {
    let count = 0;
    let d = new Date(startDateStr + 'T00:00:00Z');
    const end = new Date(endDateStr + 'T00:00:00Z');
    let iterations = 0;
    while (d <= end) {
      if (++iterations > BUSINESS_DAYS_MAX_SPAN) {
        const err: any = new Error('Intervalle de dates trop grand');
        err.status = 400;
        throw err;
      }
      const day = d.getUTCDay();
      if (day !== 0 && day !== 6) count++;
      d.setUTCDate(d.getUTCDate() + 1);
    }
    return count;
  }

  // ── Activity Feed ──────────────────────────────────────────────────────────

  const logActivity = async (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => {
    try {
      const { error } = await supabaseAdmin.from('activities').insert({
        id: crypto.randomUUID(),
        tenant_id: tenantId,
        user_id: userId,
        user_name: userName,
        action,
        target,
        target_id: targetId,
        target_type: targetType,
        category,
        created_at: new Date().toISOString()
      });
      if (error) console.error('[logActivity] insert failed:', error);
    } catch (e) {
      console.error('[logActivity] unexpected error:', e);
    }
  };

  const getUserName = async (tenantId: string, userId: string, email?: string): Promise<string> => {
    // profiles is the live source of truth for a user's display name — team_members
    // is no longer written to anywhere (POST/PUT /api/team both write to profiles).
    // Sans filtre sur le cabinet : le nom est une donnée d'identité, la même
    // dans les deux cabinets d'une personne qui en a deux, alors que
    // `profiles.tenant_id` ne pointe que sur son cabinet par défaut.
    const { data: me } = await supabaseAdmin.from('profiles').select('name').eq('id', userId).maybeSingle();
    return (me as any)?.name || email?.split('@')[0] || 'Utilisateur';
  };

  // ── End Activity Feed ───────────────────────────────────────────────────────

  // Auto-numbering (PREFIX-YEAR-SEQ) shared by notesHonoraires.ts,
  // proposals.ts and invoices.ts — bound to supabaseAdmin here since
  // server/getNextDocNumber.ts is a standalone module, not a createApp() closure.
  const getNextDocNumber = (tenantId: string, settingCol: string, countTable: string, defaultPrefix: string) =>
    getNextDocNumberImpl(supabaseAdmin, tenantId, settingCol, countTable, defaultPrefix);

  // Per-affaire business-reference numbering for acompte invoices — see
  // server/getNextAffaireInvoiceNumber.ts. Bound to supabaseAdmin the same
  // way as getNextDocNumber above.
  const getNextAffaireInvoiceNumber = (tenantId: string, projectId: string) =>
    getNextAffaireInvoiceNumberImpl(supabaseAdmin, tenantId, projectId);

  // Phase 7 pilot: Project Templates / ACT Data / DET Data now live in
  // server/routes/*.ts — see those files for why they were picked first
  // (small, self-contained, low traffic) and server/tenantScopedFrom.ts for
  // the shared data-access helper they use instead of a hand-written
  // `.eq('tenant_id', tenantId)` on each query.
  registerProjectTemplateRoutes(app, { supabaseAdmin, getTenantId });
  registerActDataRoutes(app, { supabaseAdmin, getTenantId });
  registerDpgfRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerBpuRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerBlockSnapshotRoutes(app, { supabaseAdmin, getTenantId });
  registerPriceLibraryRoutes(app, { supabaseAdmin, getTenantId });
  registerReferentielRoutes(app, { supabaseAdmin });
  registerIndexBtpRoutes(app, { supabaseAdmin });
  registerSituationRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerCustomReferenceRoutes(app, { supabaseAdmin, getTenantId });
  registerReferencesDossierRoutes(app, { supabaseAdmin, getTenantId });
  registerPanneauxRoutes(app, { supabaseAdmin, getTenantId });
  registerProjectMemberRoutes(app, { supabaseAdmin, getTenantId });
  registerProjectShareRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerProjectShareDocumentRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerProjectShareProposalRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerProjectShareChantierRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerProjectShareActProposalRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  // Ce que le cœur prête à la revue de projet du module d'agents, qui n'importe rien depuis server/.
  const projectReviewDeps = {
    getTenantPlan, estimateReserveCents, reserveAiCredit, settleAiCredit, refundAiCredit, deductAiCredit, sanitizeHtml: sanitizeRichHtml,
    isMember: async (userId: string, tenantId: string) => !!(await findMembership(supabaseAdmin, userId, tenantId)),
    readProjectDocuments: (tenantId: string, projectId: string) => extractProjectDocuments(supabaseAdmin, tenantId, projectId),
  };
  registerProjectPhaseHistoryRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity,
    // Revue de projet : fonction expérimentale, activée cabinet par cabinet (server/experimentalFeatures.ts).
    onPhaseChanged: async event => { if (await hasFeature(supabaseAdmin, event.tenantId, 'project_review')) await (await import('@zinkh/archioffice-agents/server')).onProjectPhaseChanged(supabaseAdmin, event, projectReviewDeps); } });
  registerProjectPhaseNotesRoutes(app, { supabaseAdmin, getTenantId, getUserName });
  registerProjectArchiveRoutes(app, { supabaseAdmin, getTenantId, getUserName, requireRole, storeBusinessFile, checkQuota });
  registerChantierDecoupageRoutes(app, { supabaseAdmin, getTenantId });
  registerProjectNoticeRoutes(app, { supabaseAdmin, getTenantId, getTenantPlan, reserveAiCredit, settleAiCredit, refundAiCredit, estimateReserveCents,
    verifiedCalculations: async (tenantId, projectId, kind) => !(await hasFeature(supabaseAdmin, tenantId, 'project_review')) ? null : (await import('@zinkh/archioffice-agents/server')).projectNoticeBrief(supabaseAdmin, tenantId, projectId, kind) });
  registerDiagReportRoutes(app, { supabaseAdmin, getTenantId, getTenantPlan, reserveAiCredit, settleAiCredit, refundAiCredit, estimateReserveCents });
  registerMailAiRoutes(app, { supabaseAdmin, getTenantId, getTenantPlan, reserveAiCredit, settleAiCredit, refundAiCredit, estimateReserveCents });
  registerProjectStakeholdersRoutes(app, { supabaseAdmin, getTenantId });
  registerGlobalSearchRoutes(app, { supabaseAdmin, getTenantId });
  registerObservationRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, uploadToStorage });
  // Avant les routes de réunions et d'affaires : elle y accroche le ménage des fichiers de croquis à la suppression.
  registerCroquisRoutes(app, { supabaseAdmin, getTenantId, storeBusinessFile, removeBusinessFile });
  registerMeetingRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, uploadToStorage, deleteFromStorage });
  registerMeetingNotesAiRoutes(app, { supabaseAdmin, getTenantId, getTenantPlan, reserveAiCredit, settleAiCredit, refundAiCredit, estimateReserveCents });
  registerMeetingAttendeeRoutes(app, { supabaseAdmin, getTenantId });
  registerMeetingTaskAssigneeRoutes(app, { supabaseAdmin, getTenantId });
  registerDocumentTemplateRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerEmailTemplateRoutes(app, { supabaseAdmin, getTenantId });
  registerDocumentModelRoutes(app, { supabaseAdmin, getTenantId, requireRole });
  registerContratsMoeRoutes(app, { supabaseAdmin, getTenantId, captureWithContext });
  registerNotesHonorairesRoutes(app, { supabaseAdmin, getTenantId, captureWithContext, getNextDocNumber, getNextAffaireInvoiceNumber, getUserName, logActivity });
  registerProfileRoutes(app, { supabaseAdmin, getTenantId, uploadToStorage, deleteFromStorage });
  registerActivityFeedRoutes(app, { supabaseAdmin, getTenantId, getUserName, uploadToStorage, captureWithContext });
  registerPushRoutes(app, { supabaseAdmin, getTenantId });
  registerMessagingRoutes(app, { supabaseAdmin, getTenantId, uploadToStorage });
  registerContactSyncRoutes(app, { supabaseAdmin, getTenantId });
  registerGeoProxyRoutes(app);
  registerGeoTravelRoutes(app);
  registerStreetViewRoutes(app);
  registerMafRoutes(app, { supabaseAdmin, getTenantId });
  registerTimeTrackingRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, requireManagerOf, resolveReportIds, isAdmin, requireTenantAdmin });
  registerLeaveRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, requireManagerOf, resolveReportIds, isAdmin, requireTenantAdmin, businessDaysBetween });
  registerTenderRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, captureWithContext });
  registerTenderRssRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerTenderCompetitorRoutes(app, { supabaseAdmin, getTenantId });
  registerAwardNoticeRoutes(app, { supabaseAdmin, getTenantId, getTenantPlan });
  registerTenderRejectionLetterRoutes(app, { supabaseAdmin, getTenantId });
  registerAwardBoampRoutes(app, { supabaseAdmin, getTenantId, getTenantPlan });
  registerAwardGroupArgumentRoutes(app, { supabaseAdmin, getTenantId, getTenantPlan, reserveAiCredit, settleAiCredit, refundAiCredit, estimateReserveCents });
  registerTenderPieceRoutes(app, { supabaseAdmin, getTenantId });
  registerTenderReferenceRoutes(app, { supabaseAdmin, getTenantId });
  registerTenderMethodologyRoutes(app, { supabaseAdmin, getTenantId });
  registerTenderActivityNoteRoutes(app, { supabaseAdmin, getTenantId, getUserName });
  registerTenderAiRoutes(app, { supabaseAdmin, getTenantId, getTenantPlan, reserveAiCredit, settleAiCredit, refundAiCredit, estimateReserveCents });
  registerTenderRssAiRoutes(app, { supabaseAdmin, getTenantId, getTenantPlan, reserveAiCredit, settleAiCredit, refundAiCredit, estimateReserveCents });
  // Espace de dépôt des offres (ACT) : réglages et traitement côté cabinet, puis
  // portail public par jeton (préfixe /api/public, exempté de l'authentification).
  registerConsultationDepotRoutes(app, { supabaseAdmin, getTenantId, getTenantPlan });
  registerOffresRecuesRoutes(app, { supabaseAdmin, getTenantId, getTenantPlan });
  registerConsultationDepotPublicRoutes(app, { supabaseAdmin, getTenantPlan });
  registerProposalFeasibilityRoutes(app, { supabaseAdmin, getTenantId, loadSiteData: loadFeasibilitySiteData });
  registerProposalFeasibilityAiRoutes(app, { supabaseAdmin, getTenantId, getTenantPlan, reserveAiCredit, settleAiCredit, refundAiCredit, estimateReserveCents, loadSiteData: loadFeasibilitySiteData });
  registerProposalRevisionRoutes(app, { supabaseAdmin, getTenantId });
  registerCctpGenerationRoutes(app, { supabaseAdmin, getTenantId, reserveAiCredit, settleAiCredit, refundAiCredit, estimateReserveCents,
    projectBrief: async (tenantId, projectId) => !(await hasFeature(supabaseAdmin, tenantId, 'project_review')) ? null : (await import('@zinkh/archioffice-agents/server')).projectReviewBrief(supabaseAdmin, tenantId, projectId) });
  registerPlanningChantierRoutes(app, { supabaseAdmin, getTenantId, reserveAiCredit, settleAiCredit, refundAiCredit, estimateReserveCents });
  registerTenderPartnerSolicitationRoutes(app, { supabaseAdmin, getTenantId });
  registerMilestoneRoutes(app, { supabaseAdmin, getTenantId });
  registerContactRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerContactMergeRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, requireRole });
  registerQualificationRoutes(app, { supabaseAdmin, getTenantId, getUserName });
  registerEntrepriseSearchRoutes(app, { supabaseAdmin, getTenantId });
  registerSuperAdminRoutes(app, { supabaseAdmin });
  registerAdminSupportRoutes(app, { supabaseAdmin, uploadToStorage });
  registerSupportRoutes(app, { supabaseAdmin, getTenantId, getUserName, uploadToStorage });
  registerMarchesEntreprisesRoutes(app, { supabaseAdmin, getTenantId });
  registerMarcheSousTraitantsRoutes(app, { supabaseAdmin, getTenantId });
  registerLotIntervenantsRoutes(app, { supabaseAdmin, getTenantId });
  registerTravauxModificatifsRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerMarchesSubsequentsRoutes(app, { supabaseAdmin, getTenantId });
  registerAccordCadreConsultationsRoutes(app, { supabaseAdmin, getTenantId });
  registerActJournalRoutes(app, { supabaseAdmin, getTenantId, getUserName });
  registerActRegularisationsRoutes(app, { supabaseAdmin, getTenantId, getUserName });
  registerActRaoIndicesRoutes(app, { supabaseAdmin, getTenantId, getUserName });
  registerActAppreciationRoutes(app, { supabaseAdmin, getTenantId, reserveAiCredit, settleAiCredit, refundAiCredit, estimateReserveCents });
  registerAccordCadreListingsRoutes(app, { supabaseAdmin, getTenantId });
  registerActRecapitulatifRoutes(app, { supabaseAdmin, getTenantId });
  registerBillingRoutes(app, { supabaseAdmin, getTenantId, requireTenantAdmin, getUserName, getSystemRole, PLAN_LIMITS, PLAN_AI_MONTHLY_CREDIT_CENTS, AI_CREDIT_PACKS });
  registerZohoInvoiceRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, requireTenantAdmin });
  registerGoogleCalendarSyncRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerCalendarAccountRoutes(app, { supabaseAdmin, getTenantId });
  registerGmailSyncRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerOutlookSyncRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerImapMailSyncRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerMailAccountRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerMailLinkRoutes(app, { supabaseAdmin, getTenantId });
  registerMailFolderLinkRoutes(app, { supabaseAdmin, getTenantId });
  registerZohoBooksRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, requireTenantAdmin });
  registerRagicRoutes(app, { supabaseAdmin, getTenantId, requireTenantAdmin });
  registerOdooRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, requireTenantAdmin });
  registerSuperpdpRoutes(app, { supabaseAdmin, getTenantId, requireTenantAdmin });
  registerChorusProRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, requireTenantAdmin });
  registerRegistrationRoutes(app, { supabaseAdmin });
  registerAgencySetupRoutes(app, { supabaseAdmin });
  registerTeamRoutes(app, { supabaseAdmin, getTenantId, requireTenantAdmin, checkQuota, logActivity, getUserName });
  registerMfaEmailRecoveryRoutes(app, { supabaseAdmin, logActivity, getUserName });
  registerStagiairesRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, requireRole, removeBusinessFile });
  registerTenantMembershipRoutes(app, { supabaseAdmin, getTenantId });
  registerProposalFollowUpRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerSignatureRoutes(app, { supabaseAdmin, getTenantId, requireTenantAdmin });
  registerZohoSignRoutes(app, { supabaseAdmin, getTenantId, requireTenantAdmin });
  registerProposalRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, captureWithContext, getNextDocNumber, upload });
  registerInvoiceRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, captureWithContext, getNextDocNumber, getNextAffaireInvoiceNumber });
  registerInvoiceCancellationRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, captureWithContext, getNextDocNumber });
  registerOrdresDeServiceRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerAvenantsMoeRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerVisaRoutes(app, { supabaseAdmin, getTenantId, storeBusinessFile });
  registerVisaSuiviRoutes(app, { supabaseAdmin, getTenantId });
  registerMetreRoutes(app, { supabaseAdmin, getTenantId });
  registerValidationCircuitRoutes(app, { supabaseAdmin, getTenantId, requireTenantAdmin, getUserName, isAdmin });
  registerTvaRoutes(app, { supabaseAdmin, getTenantId, requireTenantAdmin, getUserName, logActivity });
  registerZohoExpenseRoutes(app, { supabaseAdmin, getTenantId, requireTenantAdmin, getUserName, logActivity, getZohoRedirectUri });
  registerHonorairesEcheancesRoutes(app, { supabaseAdmin, getTenantId });
  registerHonorairesPrevisionnelRoutes(app, { supabaseAdmin, getTenantId });
  registerReceptionRoutes(app, { supabaseAdmin, getTenantId });
  registerDoeAtelierRoutes(app, { supabaseAdmin, getTenantId, getUserName, checkQuota, storeBusinessFile, removeBusinessFile });
  registerDoeAtelierPublicRoutes(app, { supabaseAdmin, checkQuota, storeBusinessFile, removeBusinessFile });
  registerPiecesTiersRoutes(app, { supabaseAdmin, getTenantId, getUserName, checkQuota, storeBusinessFile, removeBusinessFile });
  registerPiecesTiersPublicRoutes(app, { supabaseAdmin, checkQuota, storeBusinessFile, removeBusinessFile });
  registerReserveRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, deleteFromStorage });
  registerGpaReserveRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, deleteFromStorage });
  registerReservePhotoRoutes(app, { supabaseAdmin, getTenantId, uploadToStorage, deleteFromStorage });
  registerPermitRoutes(app, { supabaseAdmin, getTenantId });
  registerRfiRoutes(app, { supabaseAdmin, getTenantId });
  registerProjectRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, checkQuota, captureWithContext, requireRole });
  registerPlanQrRoutes(app, { supabaseAdmin, getTenantId });
  registerPlanRoutes(app, { supabaseAdmin, getTenantId, storeBusinessFile, removeBusinessFile });
  registerDocumentRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, checkQuota, storeBusinessFile, removeBusinessFile, relocateBusinessFile, requireRole, getSystemRole });
  registerDocumentFolderRoutes(app, { supabaseAdmin, getTenantId, relocateBusinessFile });
  registerKnowledgeBaseRoutes(app, { supabaseAdmin, getTenantId, requireRole });
  // Synchronisation desktop (Explorateur Windows, Finder macOS) : /api/desktop/v1.
  registerDesktopAiRoutes(app, { supabaseAdmin, getTenantId, maybeRefreshMonthlyCredits, reserveAiCredit, refundAiCredit, estimateReserveCents, settleAiCredit });
  registerDesktopSyncRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, checkQuota, storeBusinessFile, removeBusinessFile, relocateBusinessFile, getSystemRole });
  // Client de bureau seulement (répond 404 ailleurs) : ouverture d'un fichier dans
  // l'Explorateur et migration vers l'arborescence lisible.
  registerDesktopStorageRoutes(app, {
    supabaseAdmin, getTenantId, requireRole,
    storageRoot: (bucket) => storageDir(bucket),
    publicUrl: (bucket, objectPath) => supabaseAdmin.storage.from(bucket).getPublicUrl(objectPath).data.publicUrl,
    journalPath: () => path.join(path.dirname(storageDir('documents')), '.archioffice-migration.json'),
  });
  registerKnowledgeSharingRoutes(app, { supabaseAdmin, requireTenantAdmin });
  registerInspirationRoutes(app, { supabaseAdmin, getTenantId, storeBusinessFile, removeBusinessFile });
  registerInspirationCatalogueRoutes(app, { supabaseAdmin, getTenantId, storeBusinessFile, removeBusinessFile });
  registerInspirationPublicRoutes(app, { supabaseAdmin, getTenantId });
  registerStudyBoardRoutes(app, { supabaseAdmin, getTenantId });
  registerTaskRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerProjectOpenItemsRoutes(app, { supabaseAdmin, getTenantId });
  registerPhoneCallRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerCourrierRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerProjectStudyRequestRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerTelegramRoutes(app, { supabaseAdmin, getTenantId, baseUrl: `http://127.0.0.1:${PORT}` });
  registerSendEmailRoutes(app, { supabaseAdmin, getTenantId });
  registerMailDraftRoutes(app, { supabaseAdmin, getTenantId });
  registerSiteReportRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity, captureWithContext, uploadToStorage });
  registerSiteReportDiffusionRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerReserveExportRoutes(app, { supabaseAdmin, getTenantId, getUserName, logActivity });
  registerSettingsRoutes(app, { supabaseAdmin, getTenantId, requireTenantAdmin });
  registerUploadRoutes(app, { supabaseAdmin, getTenantId, uploadToStorage, requireRole });
  registerStorageAccessRoutes(app, { supabaseAdmin, getTenantId });
  registerExternalStorageRoutes(app, { supabaseAdmin, getTenantId, requireTenantAdmin });
  registerAutomationApiKeyRoutes(app, { supabaseAdmin, getTenantId, requireTenantAdmin });
  registerWebhookRoutes(app, { supabaseAdmin, getTenantId, requireTenantAdmin });
  registerLotRoutes(app, { supabaseAdmin, getTenantId });
  registerAiSuggestionRoutes(app, { supabaseAdmin, getTenantId, getTenantPlan, maybeRefreshMonthlyCredits, deductAiCredit });
  registerCopilotSuggestionRoutes(app, { supabaseAdmin, getTenantId });

  // Phase 7: DPGF (items + parents) and Situations (+ detail lines) now live
  // in server/routes/dpgf.ts and server/routes/situations.ts — registered
  // above alongside the other extracted domains.

  // Phase 7: Custom References now live in server/routes/customReferences.ts.

  // Phase 7: Project Members, Project Phase History, and Global Search now
  // live in server/routes/projectMembers.ts, projectPhaseHistory.ts, and
  // globalSearch.ts.

  // ── Agents IA ─────────────────────────────────────────────────────────────
  // Logique métier dans @zinkh/archioffice-agents (dépôt privé, facultatif). Sans lui, tsconfig.json
  // dirige cet import vers packages/agents-absent : aucune route d'agent n'est enregistrée.
  const { registerAgentRoutes, registerAgentScheduleRoutes, registerMcpOAuthRoutes, registerMcpEndpoint, setMcpUploadUrlIssuer, resolveMcpAccessToken, setMcpAgencyDirectory, registerProjectReviewRoutes } = await import('@zinkh/archioffice-agents/server');
  const { setExternalFileReader, setDocumentParserSettingsClient } = await import('@zinkh/archioffice-ai');
  // Le package agents n'importe rien depuis server/ (module propriétaire
  // autonome) et ne peut donc pas construire lui-même un adaptateur de
  // stockage. On lui en dépose un, comme initOAuthStateStore() le fait pour les
  // nonces OAuth : sans ça, un agent cesserait de lire les pièces jointes
  // déposées depuis qu'un cabinet a branché son espace, en rapportant
  // simplement que le document est vide.
  setExternalFileReader(readExternalBusinessFile);
  // Même principe pour le moteur de lecture des documents (local ou Nomic,
  // choisi dans /admin) : les extracteurs du package n'ont pas de client
  // Supabase à eux pour relire ce réglage.
  setDocumentParserSettingsClient(supabaseAdmin);
  registerAgentRoutes(app, supabaseAdmin, getTenantId, getTenantPlan, {
    deductAiCredit,
    reserveAiCredit,
    settleAiCredit,
    refundAiCredit,
    estimateReserveCents,
    maybeRefreshMonthlyCredits,
    PLAN_AI_MONTHLY_CREDIT_CENTS,
    baseUrl: `http://127.0.0.1:${PORT}`,
  }, requireRole);
  // Exécutions planifiées d'agents (lecture seule) et alertes métier : la
  // partie autonome du système d'agents, celle qui n'attend pas qu'on lui
  // pose la question.
  registerAgentScheduleRoutes(app, supabaseAdmin, getTenantId, {
    deductAiCredit,
    notifyTenantAdmins,
  });
  app.use('/api/projects/:id/review', requireFeature(supabaseAdmin, getTenantId, 'project_review'));
  registerProjectReviewRoutes(app, { supabaseAdmin, getTenantId, requireRole, getUserName, drafts: projectReviewDeps });
  registerAgentAlertRoutes(app, { supabaseAdmin, getTenantId });
  registerAgentMissionRoutes(app, { supabaseAdmin, getTenantId, requireRole, baseUrl: `http://127.0.0.1:${PORT}` });
  registerAgentChangeRoutes(app, { supabaseAdmin, getTenantId });
  registerWhatsAppRoutes(app, {
    supabaseAdmin, getTenantId, requireRole, storeBusinessFile, checkQuota,
    baseUrl: process.env.APP_URL || `http://127.0.0.1:${PORT}`,
  });
  registerRagRoutes(app, { db: supabaseAdmin, getTenantId, requireRole });
  // Revue matinale des mails : la boucle locale est la même que celle du
  // relevé de messagerie entrante (voir startAgentBackgroundJobs).
  registerAgentMailReviewRoutes(app, {
    supabaseAdmin, getTenantId,
    reviewDeps: { baseUrl: `http://127.0.0.1:${PORT}`, deductAiCredit },
  });

  // ── Serveur MCP (Gemini Spark, "Connected Apps → Custom apps for Spark") ──
  // Voir packages/archioffice-agents/src/server/mcp/*.ts. Fournisseur OAuth
  // (pas consommateur comme Gmail/Calendar/Zoho) + endpoint StreamableHTTP,
  // un sous-ensemble volontairement restreint des outils d'agent.
  // Postés ici plutôt que dans mcp/*.ts (qui n'importe rien depuis server/,
  // voir plus haut) : l'ordre d'enregistrement Express suffit à les appliquer
  // aux routes que registerMcpOAuthRoutes/registerMcpEndpoint définissent
  // juste après, quel que soit le module qui porte le handler final.
  app.use('/oauth/mcp', mcpOAuthLimiter);
  app.use('/mcp', mcpToolLimiter);
  if (!process.env.APP_URL) {
    // Contrairement aux autres usages d'APP_URL (liens dans un email, callback
    // OAuth qu'on redéclenche soi-même), celui-ci est publié tel quel dans le
    // document de découverte OAuth que Gemini lit — une valeur de repli
    // inatteignable (127.0.0.1) casse la connexion sans qu'aucune requête ne
    // remonte d'erreur explicite côté ArchiOffice : Gemini échoue en silence
    // à joindre son propre `issuer`. Vaut la peine d'un avertissement au
    // démarrage plutôt que de laisser deviner pourquoi la liaison ne marche
    // jamais sur une instance où la variable a été oubliée.
    console.warn('[mcp] APP_URL non défini — le lien Gemini/MCP ne fonctionnera pas tant que cette variable ne pointe pas sur le domaine public HTTPS de cette instance.');
  }
  const mcpBaseUrl = process.env.APP_URL || `http://127.0.0.1:${PORT}`;
  setMcpAgencyDirectory(createMcpAgencyDirectory(supabaseAdmin));
  registerMcpOAuthRoutes(app, supabaseAdmin, getTenantId, mcpBaseUrl);
  // Boucle locale pour les appels internes des outils, adresse publique (APP_URL)
  // pour l'en-tête WWW-Authenticate que le client MCP suit pour s'autoriser.
  registerMcpEndpoint(app, supabaseAdmin, `http://127.0.0.1:${PORT}`, mcpBaseUrl);
  // create_upload_url : l'URL signée pointe sur le domaine public (APP_URL),
  // jamais sur la boucle locale que le client MCP ne peut pas joindre.
  setMcpUploadUrlIssuer(async (request) => {
    const publicBase = process.env.APP_URL?.replace(/\/$/, '');
    if (!publicBase) return { error: "APP_URL n'est pas configuré sur cette instance : utilise file_url à la place." };
    const token = request.authorization.startsWith('Bearer ') ? request.authorization.slice(7) : '';
    // L'agence du ticket est celle de l'appel d'outil en cours (figée), pas celle
    // qu'une sélection ultérieure aurait pu remplacer ; son appartenance est revérifiée.
    const resolved = token ? await resolveMcpAccessToken(supabaseAdmin, token, { pinnedTenantId: request.tenantId || null }) : null;
    if (!resolved?.tenantId) return { error: 'Session MCP invalide ou accès à cette agence refusé.' };
    const ticket = signMcpUploadTicket({
      t: resolved.tenantId, u: resolved.userId, r: request.resource, i: request.resourceId,
      n: request.fileName, m: request.mimeType, c: request.category, p: request.phase, d: request.description,
    });
    return { url: `${publicBase}/mcp-upload/${ticket}`, expiresInSeconds: MCP_UPLOAD_TICKET_TTL_SECONDS, maxBytes: MCP_UPLOAD_MAX_BYTES };
  });


  // Must be registered after all routes but before the SPA fallback below —
  // catches anything that reaches Express's default error handling (routes
  // that call next(err), or throw outside a try/catch) that the per-route
  // catch blocks above didn't already report via captureConsoleIntegration.
  Sentry.setupExpressErrorHandler(app);

  const distPath = path.join(process.cwd(), "dist");
  const isProduction = process.env.NODE_ENV === "production" || fs.existsSync(path.join(distPath, "index.html"));

  // Vite middleware for development (dynamic import so vite devDep is not needed in production)
  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "custom",
    });
    app.use(vite.middlewares);

    // Custom SPA fallback for dev
    app.use("*", async (req, res, next) => {
      if (req.path.startsWith("/api/")) return next();
      if (req.path.match(/\.[a-zA-Z0-9]+$/)) {
        return res.status(404).send("Not found");
      }
      try {
        const url = req.originalUrl;
        let template = fs.readFileSync(path.resolve(process.cwd(), "index.html"), "utf-8");
        template = await vite.transformIndexHtml(url, template);
        res.status(200).set({ "Content-Type": "text/html" }).end(template);
      } catch (e) {
        console.error("[server.ts:10601]", e);
        vite.ssrFixStacktrace(e as Error);
        next(e);
      }
    });

  } else {
    // Production serving
    // Manifeste PWA localisé (nom du splash Android, description) selon la
    // langue de l'appareil ; avant express.static pour prendre le pas sur le
    // fichier statique, qui reste le repli s'il est illisible.
    app.get("/manifest.webmanifest", (req, res, next) => {
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(distPath, "manifest.webmanifest"), "utf-8"));
        res
          .type("application/manifest+json")
          .set({ Vary: "Accept-Language", "Cache-Control": "no-cache" })
          .send(JSON.stringify(localizeManifest(raw, req.headers["accept-language"])));
      } catch {
        next();
      }
    });
    app.use(express.static(distPath));

    // Specifically handle missing assets (like CSS, JS, etc.) to avoid sending index.html and causing loops
    app.use((req, res, next) => {
      // If request has a file extension, do not fall back to index.html
      if (req.path.match(/\.[a-zA-Z0-9]+$/)) {
        return res.status(404).send("Not found");
      }
      next();
    });

    // SPA fallback for production
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // Le planificateur d'agents a besoin de deductAiCredit, défini dans cette
  // portée : il est donc exposé sous forme de fonction de démarrage, appelée
  // par startServer() une fois le serveur à l'écoute (comme les autres tâches
  // de fond, qui ne doivent pas tourner avant que la boucle locale réponde).
  const startAgentBackgroundJobs = () => {
    startAgentAlerts(supabaseAdmin);
    startRagIndexing(supabaseAdmin);
    startAgentMissions(supabaseAdmin, {
      deductAiCredit, reserveAiCredit, estimateReserveCents, settleAiCredit, refundAiCredit,
    });
    startAgentMailInbox(supabaseAdmin, `http://127.0.0.1:${PORT}`);
    startAgentMailReview(supabaseAdmin, { baseUrl: `http://127.0.0.1:${PORT}`, deductAiCredit });
    import('@zinkh/archioffice-agents/server')
      .then(({ startAgentScheduler, startProjectReviewDrafts }) => {
        startAgentScheduler(supabaseAdmin, { deductAiCredit, notifyTenantAdmins });
        startProjectReviewDrafts(supabaseAdmin, projectReviewDeps);
      })
      .catch(e => console.error('[agentScheduler] démarrage impossible:', e.message));
  };

  return { app, supabaseAdmin, ensureStorageBuckets, PORT, startAgentBackgroundJobs };
}

// Thin wrapper kept separate from createApp() so Supertest (and anything else
// that just needs a handle on `app`) can import createApp() without binding a
// real port — see tests/testServer.ts. Production startup is unchanged: this
// is still the only thing invoked at module load.
async function startServer() {
  const { app, supabaseAdmin, ensureStorageBuckets, PORT, startAgentBackgroundJobs } = await createApp();
  // In offline (Electron) mode this server is the local Supabase gateway for
  // supabaseAdmin itself (server/offlineGateway.ts) — it has no reason to be
  // reachable from the LAN/Wi-Fi, so bind it to loopback only there. Docker/
  // cloud deployments still need 0.0.0.0 to accept the container's incoming
  // traffic.
  const host = process.env.OFFLINE_MODE === 'true' ? '127.0.0.1' : '0.0.0.0';
  // Start listening after all middleware is set up
  const server = app.listen(PORT, host, () => {
    console.log(`Server running on http://localhost:${PORT}`);
    if (process.env.OFFLINE_MODE === 'true') {
      ensureStorageBuckets();
      // Fournisseur actif et solde du cabinet en ligne, puis à intervalle régulier
      // (une recharge faite sur le site doit se retrouver ici sans nouvel appel IA).
      void desktopAiRelay?.refreshCapabilities();
      setInterval(() => void desktopAiRelay?.refreshCapabilities(), 10 * 60 * 1000).unref();
    }
    // Veille RSS des appels d'offres — sondage périodique (server/tenderRssPoller.ts).
    // Démarré ici (pas plus tôt) car en mode offline, supabaseAdmin boucle sur le
    // shim REST de ce même serveur, qui n'accepte les requêtes qu'une fois à l'écoute.
    startTenderRssPolling(supabaseAdmin);
    // RGPD — purge automatisée des cabinets dont le délai de grâce de
    // fermeture (30 jours, server/routes/settings.ts) est écoulé.
    startTenantPurge(supabaseAdmin);
    // Sauvegardes par cabinet (server/tenantBackup.ts) — nocturnes, restaurables
    // par le superadmin seul. Pas en mode hors-ligne : le client de bureau n'a
    // ni bucket de sauvegarde ni copie de stockage côté serveur.
    if (process.env.OFFLINE_MODE !== 'true') startTenantBackups(supabaseAdmin);
    // Auto-archivage du flux d'activité selon la durée de rétention réglée
    // par catégorie (server/notificationArchiver.ts).
    startNotificationArchiver(supabaseAdmin);
    // Rétention de sync_log (30 jours par défaut, server/syncLogRetention.ts) : le déclencheur y recopie la
    // ligne entière à chaque écriture. Cloud ET Postgres local d'Electron (même remède, voir le module).
    startSyncLogRetention(supabaseAdmin);
    // Index BTP de l'INSEE (révision et actualisation des prix) : relus une fois par mois après la
    // parution (server/indexBtpInsee.ts, INDEX_BTP_SYNC_JOUR, 15 par défaut, 0 la coupe).
    startIndexBtpSync(supabaseAdmin);
    // Durée de conservation de l'historique des échanges avec les agents (réglage du cabinet, sans limite par
    // défaut ; server/agentHistoryRetention.ts).
    startAgentHistoryRetention(supabaseAdmin);
    // Emails de cycle de vie — essai bientôt/déjà expiré, cabinets inactifs
    // (server/lifecycleEmails.ts).
    startLifecycleEmails(supabaseAdmin);
    // Applique les résiliations/rétrogradations programmées une fois la
    // période déjà payée écoulée (server/planChanges.ts).
    startPlanChanges(supabaseAdmin);
    // Relance de paiement (dunning) — notice immédiate dans le webhook
    // Stancer, relance différée ici si toujours non résolu (server/dunning.ts).
    startDunning(supabaseAdmin);
    // Relances automatiques des entreprises qui n'ont pas remis leur DOE
    // (atelier DOE de l'onglet AOR, server/doe/relances.ts).
    startDoeReminders(supabaseAdmin);
    // Relances des circuits de validation dont une étape a dépassé son délai
    // (server/validationCircuits.ts).
    startValidationReminders(supabaseAdmin);
    startReserveReminders(supabaseAdmin);
    // Rappel des accusés de réception de recommandés non revenus (server/courrierReminders.ts).
    startCourrierReminders(supabaseAdmin);
    // Relances et alertes des pièces administratives (server/tiers/service.ts).
    startPiecesTiersReminders(supabaseAdmin);
    // Rappel téléphonique des propositions sans réponse après un mois : appel sortant + tâche
    // (server/proposalCallbacks.ts).
    startProposalCallbacks(supabaseAdmin);
    // Alertes métier des agents (situations à signaler sans qu'on les
    // demande : études sans contrat signé, facture échue, réserves non
    // levées...) et exécutions planifiées d'agents.
    startAgentBackgroundJobs();
  });
  // Node's http.Server defaults keepAliveTimeout to 5s, but the platform's
  // load balancer / reverse proxy in front of this container (DigitalOcean
  // App Platform) keeps pooled connections open much longer. If the proxy
  // reuses a connection to forward a new request at the exact moment Node
  // decides to close it for being idle past 5s, the request lands on a
  // socket Node is already tearing down — it never reaches Express (no
  // request log line), and the client hangs until its own timeout fires.
  // Setting keepAliveTimeout above any realistic upstream idle timeout
  // avoids the race; headersTimeout must stay above keepAliveTimeout (Node
  // requirement).
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
}

// Vitest sets process.env.VITEST — skip the real listen() when this module is
// merely imported for its createApp() export (Supertest drives the app
// in-process instead; see tests/testServer.ts). Production entry point is
// unaffected: nothing outside a Vitest run ever sets this variable.
if (!process.env.VITEST) {
  startServer().catch((err) => {
    console.error("Failed to start server:", err);
    Sentry.captureException(err);
    process.exit(1);
  });
}
