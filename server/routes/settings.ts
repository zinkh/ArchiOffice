// Phase 7 extraction — moved out of server.ts's Settings section, plus the
// neighboring POST /api/test-smtp (SMTP config verification, thematically
// part of Settings even though it never touches the settings table itself).
import { normalizeFolderTemplate } from '../../src/lib/gedFolderTemplate';
import type { Express } from 'express';
import nodemailer from 'nodemailer';
import rateLimit from 'express-rate-limit';
import { streamTenantExport } from '../tenantExport';
import { createTenantBackupInBackground } from '../tenantBackup';
import { assertTenantEntity } from '../assertTenantEntity';
import { SETTINGS_SECRET_COLUMN_SET } from '../settingsSecrets';
import { buildMailInboxAlias, isMailInboxConfigured, normalizeMailInboxDomain } from '../agentMailInbox';
import { normaliserTheme } from '../../src/lib/documentTheme';
import { parseRetentionDays, MIN_RETENTION_DAYS, MAX_RETENTION_DAYS } from '../agentHistoryRetention';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  requireTenantAdmin: (userId: string) => Promise<string>;
}

// Never echo these back to the browser: GET /api/settings is reachable by any
// tenant member, not just admins, and these columns hold live SMTP/OAuth/API
// credentials in plaintext.
const SECRET_COLS = SETTINGS_SECRET_COLUMN_SET;

// SMTP test emails can be triggered by any tenant admin config change attempt;
// cap it so the server can't be turned into an open mail relay probe.
const testSmtpLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de tentatives. Veuillez réessayer plus tard.' },
});

// camelCase (frontend) ↔ snake_case (Supabase settings table)
const toSnake: Record<string, string> = {
  agencyName: 'agency_name', vatNumber: 'vat_number',
  senderOption: 'sender_option', defaultEmailTemplate: 'default_email_template',
  logoUrl: 'logo_url', smtpHost: 'smtp_host', smtpPort: 'smtp_port',
  smtpUser: 'smtp_user', smtpPass: 'smtp_pass',
  numPrefixDevis: 'num_prefix_devis',
  numPrefixFacture: 'num_prefix_facture',
  numPrefixHonoraires: 'num_prefix_honoraires',
  numPrefixAffaire: 'num_prefix_affaire',
  numAffaireSepPrefix: 'num_affaire_sep_prefix',
  numAffaireSepSeq: 'num_affaire_sep_seq',
  numAffaireDigits: 'num_affaire_digits',
  invoicePaymentTermsDays: 'invoice_payment_terms_days',
  archiveRetentionYears: 'archive_retention_years',
  desktopLockMode: 'desktop_lock_mode',
  chantierDefaultView: 'chantier_default_view',
  onboardingCompletedAt: 'onboarding_completed_at',
  defaultLeaveDaysCongesPayes: 'default_leave_days_conges_payes',
  defaultLeaveDaysRtt: 'default_leave_days_rtt',
  architectName: 'architect_name', oaNumber: 'oa_number',
  notificationArchiveDays: 'notification_archive_days',
  agentHistoryRetentionDays: 'agent_history_retention_days',
  googleContactsSyncCategories: 'google_contacts_sync_categories',
  carddavSyncCategories: 'carddav_sync_categories',
  mailTriageAgentId: 'mail_triage_agent_id',
  mailInboxDomain: 'mail_inbox_domain',
  crMailSubjectTemplate: 'cr_mail_subject_template',
  crMailBodyTemplate: 'cr_mail_body_template',
  documentTheme: 'document_theme',
  gedFolderTemplate: 'ged_folder_template',
};
const toCamel: Record<string, string> = Object.fromEntries(Object.entries(toSnake).map(([k, v]) => [v, k]));

export function registerSettingsRoutes(app: Express, { supabaseAdmin, getTenantId, requireTenantAdmin }: RouteDeps) {
  app.get("/api/settings", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: settings } = await supabaseAdmin.from('settings').select('*').eq('tenant_id', tenantId).single();
      // L'alias de courrier entrant se dérive de tenants.slug, pas d'une
      // colonne de settings — une requête de plus, mais sans elle le seul
      // moyen pour l'architecte de le connaître serait de deviner le format
      // (voir server/agentMailInbox.ts, AgentMailInboxCard).
      const { data: tenant } = await supabaseAdmin.from('tenants').select('slug').eq('id', tenantId).maybeSingle();
      // Le domaine se règle par cabinet (settings.mail_inbox_domain), celui de
      // l'instance ne sert que de repli.
      const mailInboxAlias = tenant?.slug ? buildMailInboxAlias(tenant.slug, settings?.mail_inbox_domain) : null;
      const mailInboxAvailable = isMailInboxConfigured();
      if (!settings) { res.json({ tenant_id: tenantId, mailInboxAlias, mailInboxAvailable }); return; }
      // Return camelCase keys expected by the frontend, minus stored secrets
      // (only whether one is set, so the UI can show "configured").
      const out: any = { mailInboxAlias, mailInboxAvailable };
      for (const [k, v] of Object.entries(settings)) {
        if (SECRET_COLS.has(k)) {
          out[`${toCamel[k] ?? k}Set`] = v != null && v !== '';
          continue;
        }
        out[toCamel[k] ?? k] = v;
      }
      res.json(out);
    } catch (error) {
      console.error("[GET /api/settings]", error);
      res.status(500).json({ error: "Failed to fetch settings" });
    }
  });

  app.put("/api/settings", async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const data = req.body;
      // Convert camelCase → snake_case
      const snakeData: any = {};
      for (const [k, v] of Object.entries(data)) {
        const col = toSnake[k] ?? k;
        snakeData[col] = v;
      }
      // Only keep valid table columns (exclude id — managed separately)
      const validCols = new Set([
        'agency_name', 'address', 'phone', 'email', 'siret', 'ape', 'vat_number',
        'currency', 'language', 'sender_option', 'default_email_template', 'logo_url',
        'seller_iban', 'seller_bic',
        'smtp_host', 'smtp_port', 'smtp_user', 'smtp_pass',
        'zoho_client_id', 'zoho_client_secret', 'zoho_org_id', 'zoho_data_center', 'zoho_refresh_token',
        'zoho_books_org_id',
        'num_prefix_devis', 'num_prefix_facture', 'num_prefix_honoraires', 'num_prefix_affaire',
        'num_affaire_sep_prefix', 'num_affaire_sep_seq', 'num_affaire_digits',
        'invoice_payment_terms_days', 'archive_retention_years', 'desktop_lock_mode', 'chantier_default_view',
        'onboarding_completed_at',
        'maf_enabled', 'maf_numero_adherent', 'maf_taux_contrat_permil', 'maf_declaration_year',
        'ragic_api_key', 'ragic_account',
        'ragic_sheet_contacts', 'ragic_sheet_projects', 'ragic_sheet_invoices', 'ragic_sheet_proposals',
        'odoo_url', 'odoo_db', 'odoo_username', 'odoo_api_key',
        'superpdp_client_id', 'superpdp_client_secret', 'superpdp_sandbox',
        'chorus_pro_piste_client_id', 'chorus_pro_piste_client_secret',
        'chorus_pro_technical_login', 'chorus_pro_technical_password', 'chorus_pro_sandbox',
        'default_leave_days_conges_payes', 'default_leave_days_rtt',
        'architect_name', 'oa_number',
        'notification_archive_days', 'agent_history_retention_days',
        'tender_boamp_enabled', 'tender_ted_enabled',
        'google_contacts_sync_categories', 'carddav_sync_categories',
        'mail_triage_agent_id', 'mail_inbox_domain',
        'cr_mail_subject_template', 'cr_mail_body_template',
        'document_theme',
        'ged_folder_template',
      ]);
      const numericCols = new Set(['maf_taux_contrat_permil', 'maf_declaration_year', 'default_leave_days_conges_payes', 'default_leave_days_rtt', 'num_affaire_digits', 'invoice_payment_terms_days', 'archive_retention_years']);
      const filteredData: any = Object.fromEntries(
        Object.entries(snakeData)
          .filter(([k]) => validCols.has(k))
          // GET no longer echoes secret values back to the client (see SECRET_COLS),
          // so the round-tripped form submits them blank on every save unless the
          // admin is deliberately setting a new one — an empty secret must not
          // clobber the value already stored.
          .filter(([k, v]) => !(SECRET_COLS.has(k) && (v === '' || v == null)))
          .map(([k, v]) => [k, numericCols.has(k) && v === '' ? null : v])
      );

      if (Object.keys(filteredData).length === 0) { res.json({ success: true }); return; }

      // Thème des documents générés : jamais enregistré tel que reçu. Les champs
      // invalides retombent sur le défaut et les valeurs sont bornées (couleur
      // « #RRGGBB », police et style en vocabulaire fermé, pied de page sans
      // caractère de contrôle). Un thème vide ou null rétablit la charte sobre.
      if ('document_theme' in filteredData) {
        filteredData.document_theme = filteredData.document_theme == null ? null : normaliserTheme(filteredData.document_theme);
      }

      // Modèle de dossiers de la GED : jamais enregistré tel que reçu (phases connues, noms valides, 3 niveaux).
      if ('ged_folder_template' in filteredData) {
        filteredData.ged_folder_template = filteredData.ged_folder_template == null ? null : normalizeFolderTemplate(filteredData.ged_folder_template);
      }

      // Domaine de l'alias de courrier entrant : saisi par le cabinet, donc
      // normalisé et validé avant d'être affiché comme adresse de réception.
      if ('mail_inbox_domain' in filteredData) {
        const domain = normalizeMailInboxDomain(filteredData.mail_inbox_domain);
        if (domain === null) return res.status(400).json({ error: "Domaine de réception invalide (exemple : agents.moncabinet.fr)." });
        filteredData.mail_inbox_domain = domain || null;
      }

      // Durée de conservation de l'historique des agents : sans limite (vide) ou 7 à 3650 jours.
      // Une valeur hors bornes est refusée, jamais arrondie : elle entraîne des suppressions.
      if ('agent_history_retention_days' in filteredData) {
        const days = parseRetentionDays(filteredData.agent_history_retention_days);
        if (days === undefined) {
          return res.status(400).json({ error: `La durée de conservation de l'historique doit être un nombre entier de jours entre ${MIN_RETENTION_DAYS} et ${MAX_RETENTION_DAYS}, ou vide pour une conservation sans limite.` });
        }
        filteredData.agent_history_retention_days = days;
      }

      // Durée de conservation des affaires archivées : de 1 à 50 ans, vide = 10 ans.
      // Refusée ici plutôt que par la contrainte de la base, dont l'erreur ne dit rien.
      if ('archive_retention_years' in filteredData && filteredData.archive_retention_years !== null) {
        const years = Number(filteredData.archive_retention_years);
        if (!Number.isInteger(years) || years < 1 || years > 50) {
          return res.status(400).json({ error: "La durée de conservation doit être un nombre entier d'années entre 1 et 50." });
        }
        filteredData.archive_retention_years = years;
      }

      // Mode de verrouillage de la synchronisation desktop : vocabulaire fermé.
      if ('desktop_lock_mode' in filteredData && !['off', 'advisory', 'enforced'].includes(filteredData.desktop_lock_mode)) {
        return res.status(400).json({ error: "Mode de verrouillage inconnu (off, advisory ou enforced attendu)." });
      }

      // Vue par défaut des listes de chantier : vocabulaire fermé.
      if ('chantier_default_view' in filteredData && !['reserves', 'open', 'all'].includes(filteredData.chantier_default_view)) {
        return res.status(400).json({ error: "Vue par défaut inconnue (reserves, open ou all attendu)." });
      }

      // L'agent de triage référencé doit appartenir à CE cabinet — même
      // faille que documentée dans CLAUDE.md, « Références inter-locataires
      // non validées » : un identifiant accepté tel quel dans le corps de la
      // requête peut pointer vers l'agent d'un autre cabinet.
      if ('mail_triage_agent_id' in filteredData && !(await assertTenantEntity(supabaseAdmin, 'agents', filteredData.mail_triage_agent_id, tenantId))) {
        return res.status(400).json({ error: "Agent introuvable pour ce cabinet." });
      }

      // Check if row already exists for this tenant
      const { data: existing } = await supabaseAdmin
        .from('settings')
        .select('id')
        .eq('tenant_id', tenantId)
        .maybeSingle();

      // A column can be in validCols (known to this server build) but still missing from
      // the DB if its migration hasn't been applied there yet (has happened before — see
      // PR #55). Rather than hard-failing the whole save, drop the offending column(s)
      // reported by Postgres and retry, so unrelated fields still get saved.
      const droppedCols: string[] = [];
      let saveError: any;
      for (let attempt = 0; attempt < 20 && Object.keys(filteredData).length > 0; attempt++) {
        if (existing) {
          const { error } = await supabaseAdmin
            .from('settings')
            .update(filteredData)
            .eq('tenant_id', tenantId);
          saveError = error;
        } else {
          const { error } = await supabaseAdmin
            .from('settings')
            .insert({ ...filteredData, id: crypto.randomUUID(), tenant_id: tenantId });
          saveError = error;
        }
        if (!saveError) break;
        const missingCol = saveError.code === '42703' ? /column "([^"]+)"/.exec(saveError.message)?.[1] : undefined;
        if (!missingCol || !(missingCol in filteredData)) break;
        delete filteredData[missingCol];
        droppedCols.push(missingCol);
      }
      if (droppedCols.length) {
        console.warn(`[Settings] Column(s) missing in DB, migration likely pending — dropped from save: ${droppedCols.join(', ')}`);
      }

      if (saveError) throw saveError;
      res.json({ success: true });
    } catch (error: any) {
      console.error("Error updating settings:", error);
      res.status(error.status || 500).json({ error: error.status ? error.message : "Failed to update settings: " + error.message });
    }
  });

  // Archivage — export complet et exploitable de toute l'activité du cabinet
  // (données + fichiers) en une archive ZIP téléchargeable. À utiliser avant
  // une demande de fermeture de cabinet (ci-dessous) pour conserver ce que
  // la loi impose (comptabilité : 10 ans) ou ce que le cabinet souhaite garder.
  app.get("/api/settings/tenant-export", async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { data: tenant } = await supabaseAdmin.from('tenants').select('name').eq('id', tenantId).single();
      await streamTenantExport(supabaseAdmin, tenantId, (tenant as any)?.name || 'cabinet', res);
    } catch (error: any) {
      console.error("[GET /api/settings/tenant-export]", error);
      if (!res.headersSent) {
        res.status(error.status || 500).json({ error: error.status ? error.message : "Failed to export tenant data" });
      }
    }
  });

  // RGPD — fermeture de cabinet (droit à l'effacement au niveau du tenant) :
  // demande réversible avec délai de grâce de 30 jours avant purge
  // automatisée définitive de tout le tenant (server/tenantPurge.ts).
  app.get("/api/settings/tenant-deletion", async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { data } = await supabaseAdmin.from('tenants').select('deletion_requested_at').eq('id', tenantId).single();
      res.json({ deletion_requested_at: (data as any)?.deletion_requested_at || null, grace_period_days: 30 });
    } catch (error: any) {
      console.error("[GET /api/settings/tenant-deletion]", error);
      res.status(error.status || 500).json({ error: error.status ? error.message : "Failed to fetch deletion status" });
    }
  });

  app.post("/api/settings/tenant-deletion", async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const now = new Date().toISOString();
      const { error } = await supabaseAdmin.from('tenants').update({ deletion_requested_at: now, deletion_requested_by: req.user.id }).eq('id', tenantId);
      if (error) throw error;
      // Une fermeture programmée détruit tout au bout du délai de grâce : on
      // fige l'état du cabinet dès la demande, hors de portée de ses
      // administrateurs. Meilleur effort et en arrière-plan.
      void createTenantBackupInBackground(supabaseAdmin, tenantId, 'closure_request', req.user.id);
      res.json({ success: true, deletion_requested_at: now });
    } catch (error: any) {
      console.error("[POST /api/settings/tenant-deletion]", error);
      res.status(error.status || 500).json({ error: error.status ? error.message : "Failed to request tenant deletion" });
    }
  });

  app.delete("/api/settings/tenant-deletion", async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { error } = await supabaseAdmin.from('tenants').update({ deletion_requested_at: null, deletion_requested_by: null }).eq('id', tenantId);
      if (error) throw error;
      res.json({ success: true });
    } catch (error: any) {
      console.error("[DELETE /api/settings/tenant-deletion]", error);
      res.status(error.status || 500).json({ error: error.status ? error.message : "Failed to cancel tenant deletion" });
    }
  });

  app.post("/api/test-smtp", testSmtpLimiter, async (req: any, res) => {
    try {
      await requireTenantAdmin(req.user.id);
      const { smtpHost, smtpPort, smtpUser, smtpPass } = req.body;

      if (!smtpHost || !smtpUser || !smtpPass) {
        return res.status(400).json({ error: "Missing SMTP configuration" });
      }

      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: parseInt(String(smtpPort) || '587'),
        secure: String(smtpPort) === '465',
        auth: {
          user: smtpUser,
          pass: smtpPass,
        },
      });

      await transporter.sendMail({
        from: `"ArchiOffice Test" <${smtpUser}>`,
        to: smtpUser,
        subject: "ArchiOffice SMTP Test",
        text: "This is a test email from ArchiOffice to verify your SMTP configuration.",
        html: "<b>This is a test email from ArchiOffice to verify your SMTP configuration.</b>"
      });

      res.json({ success: true });
    } catch (error: any) {
      console.error("SMTP Test Error:", error);
      res.status(error.status || 500).json({ error: error.message });
    }
  });
}
