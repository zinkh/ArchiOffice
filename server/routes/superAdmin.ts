// Phase 7 extraction — moved out of server.ts's "─── Super-Admin Dashboard
// ───" section. Unlike every other extracted module, this one deliberately
// does NOT use tenantScopedFrom/getTenantId: it's the platform operator's
// cross-tenant admin panel (managing every tenant, not scoped to one), so
// "no tenant filter" is correct here, not a bug. Access is gated by
// requireSuperAdmin — see server/superAdminAuth.ts for the real, DB-backed
// check (platform_admins table, with SUPER_ADMIN_EMAIL as bootstrap
// fallback). Every mutating route logs to admin_audit_log via
// server/adminAudit.ts.
import type { Express } from 'express';
import { isSuperAdmin } from '../superAdminAuth';
import { logAdminAction } from '../adminAudit';
import { sendPlatformMail } from '../mailer';
import { enabledFeatures, isExperimentalFeature } from '../experimentalFeatures';
import { invalidateSuspensionCache } from '../tenantSuspension';
import {
  createTenantBackup,
  createTenantBackupInBackground,
  getBackupDownloadUrl,
  listTenantBackups,
  restoreTenantBackup,
} from '../tenantBackup';
import { addMembership, findMembership, invalidateMembershipCache, listTenantAdminIds, listTenantMemberIds, listTenantProfiles, listUsersOnlyIn, updateMembership } from '../tenantMemberships';

export interface RouteDeps {
  supabaseAdmin: any;
}

export function registerSuperAdminRoutes(app: Express, { supabaseAdmin }: RouteDeps) {
  async function requireSuperAdmin(req: any, res: any, next: any) {
    if (!(await isSuperAdmin(supabaseAdmin, req.user))) {
      return res.status(403).json({ error: 'Accès réservé au super-administrateur' });
    }
    next();
  }

  app.get('/api/admin/is-admin', async (req: any, res: any) => {
    res.json({ isAdmin: await isSuperAdmin(supabaseAdmin, req.user) });
  });

  app.get('/api/admin/stats', requireSuperAdmin, async (_req: any, res: any) => {
    try {
      const [{ data: tenants }, { data: revenue }, { data: aiRevenue }] = await Promise.all([
        supabaseAdmin.from('tenants').select('id, plan, trial_ends_at'),
        supabaseAdmin.from('billing_events').select('amount, created_at, event_type').eq('status', 'paid'),
        supabaseAdmin.from('billing_events').select('amount, created_at').eq('status', 'paid').eq('event_type', 'credit_topup_created'),
      ]);
      const now = Date.now();
      const thisMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().slice(0, 7);
      const planRevenue = (revenue ?? []).filter((e: any) => e.event_type !== 'credit_topup_created');
      const stats = {
        total:      tenants?.length ?? 0,
        trial:      tenants?.filter(t => t.plan === 'trial').length ?? 0,
        starter:    tenants?.filter(t => t.plan === 'starter').length ?? 0,
        pro:        tenants?.filter(t => t.plan === 'pro').length ?? 0,
        enterprise: tenants?.filter(t => t.plan === 'enterprise').length ?? 0,
        expired:    tenants?.filter(t => t.plan === 'trial' && t.trial_ends_at && new Date(t.trial_ends_at).getTime() < now).length ?? 0,
        totalRevenue:    (planRevenue.reduce((s: number, e: any) => s + (e.amount ?? 0), 0) / 100),
        totalAiRevenue:  ((aiRevenue ?? []).reduce((s, e) => s + (e.amount ?? 0), 0) / 100),
        aiRevenueThisMonth: ((aiRevenue ?? []).filter((e: any) => (e.created_at as string).slice(0, 7) === thisMonth).reduce((s, e) => s + (e.amount ?? 0), 0) / 100),
      };
      const monthlyRevenue: Record<string, number> = {};
      for (const e of planRevenue) {
        const month = (e.created_at as string).slice(0, 7);
        monthlyRevenue[month] = (monthlyRevenue[month] ?? 0) + (e.amount ?? 0) / 100;
      }
      res.json({ stats, monthlyRevenue });
    } catch (e: any) {
      console.error("[GET /api/admin/stats]", e); res.status(500).json({ error: e.message }); }
  });

  app.get('/api/admin/tenants', requireSuperAdmin, async (_req: any, res: any) => {
    try {
      const { data: tenants, error } = await supabaseAdmin
        .from('tenants')
        .select('id, slug, name, plan, trial_ends_at, created_at, ai_credit_balance_eur_cents, suspended_at')
        .order('created_at', { ascending: false });
      if (error) throw error;
      const enriched = await Promise.all((tenants ?? []).map(async (t) => {
        // Effectif et gérant se lisent sur les adhésions : une personne qui
        // exerce dans deux cabinets compte dans les deux, alors que
        // `profiles.tenant_id` ne la rattache qu'à son cabinet par défaut.
        const [memberIds, projectsRes, adminIds] = await Promise.all([
          listTenantMemberIds(supabaseAdmin, t.id),
          supabaseAdmin.from('projects').select('*', { count: 'exact', head: true }).eq('tenant_id', t.id),
          listTenantAdminIds(supabaseAdmin, t.id),
        ]);
        const { data: ownerRows } = adminIds.length
          ? await supabaseAdmin.from('profiles').select('email, name').in('id', adminIds).limit(1)
          : { data: [] as any[] };
        const owner = ownerRows?.[0];
        return {
          ...t,
          user_count: memberIds.length,
          project_count: projectsRes.count ?? 0,
          owner_email: owner?.email ?? null,
          owner_name: owner?.name ?? null,
        };
      }));
      res.json(enriched);
    } catch (e: any) {
      console.error("[GET /api/admin/tenants]", e); res.status(500).json({ error: e.message }); }
  });

  // Fiche cabinet — drill-down utilisé par la page /admin/tenants/:id.
  app.get('/api/admin/tenants/:id', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { id } = req.params;
      const { data: tenant, error } = await supabaseAdmin
        .from('tenants')
        .select('id, slug, name, plan, trial_ends_at, created_at, ai_credit_balance_eur_cents, internal_notes, suspended_at, suspension_reason')
        .eq('id', id)
        .single();
      if (error || !tenant) return res.status(404).json({ error: 'Cabinet introuvable' });

      const [members, projectsRes, billingRes, auditRes] = await Promise.all([
        listTenantProfiles(supabaseAdmin, id, 'id, name, email, role, system_role, created_at'),
        supabaseAdmin.from('projects').select('id, name, status, created_at').eq('tenant_id', id).order('created_at', { ascending: false }).limit(20),
        supabaseAdmin.from('billing_events').select('id, event_type, plan_id, amount, status, created_at').eq('tenant_id', id).order('created_at', { ascending: false }).limit(50),
        supabaseAdmin.from('admin_audit_log').select('id, actor_email, action, details, created_at').eq('target_tenant_id', id).order('created_at', { ascending: false }).limit(50),
      ]);
      const owner = members.find((m: any) => m.system_role === 'admin');

      res.json({
        ...tenant,
        // Lu à part : la fiche s'ouvre même si la colonne manque encore.
        experimental_features: await enabledFeatures(supabaseAdmin, id),
        user_count: members.length,
        project_count: (projectsRes.data ?? []).length,
        owner_email: owner?.email ?? null,
        owner_name: owner?.name ?? null,
        members,
        recent_projects: projectsRes.data ?? [],
        billing_events: billingRes.data ?? [],
        audit_log: auditRes.data ?? [],
      });
    } catch (e: any) {
      console.error("[GET /api/admin/tenants/:id]", e); res.status(500).json({ error: e.message }); }
  });

  // Framed impersonation — mints a one-time magic-sign-in link for a specific
  // tenant member, for support purposes. The browser opening the link
  // authenticates AS that user (supabase-js's default detectSessionInUrl
  // handles this automatically, see src/lib/supabase.ts); we redirect it to
  // ?impersonating=1 so src/components/ImpersonationBanner.tsx can pick that
  // up and show a persistent "you are impersonating" banner. Every start is
  // audit-logged — there is deliberately no "impersonation session" state
  // tracked server-side beyond that log entry (ending it is just: sign out).
  app.post('/api/admin/tenants/:id/impersonate', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { id: tenantId } = req.params;
      const { user_id } = req.body;
      if (!user_id) return res.status(400).json({ error: 'user_id requis' });
      // L'appartenance décide, pas `profiles.tenant_id` : le membre visé peut
      // exercer aussi ailleurs.
      if (!(await findMembership(supabaseAdmin, user_id, tenantId))) {
        return res.status(404).json({ error: 'Membre introuvable dans ce cabinet' });
      }
      const { data: member } = await supabaseAdmin.from('profiles').select('id, email, name').eq('id', user_id).maybeSingle();
      if (!member || !(member as any).email) return res.status(404).json({ error: 'Membre introuvable dans ce cabinet' });

      const appUrl = process.env.APP_URL || 'http://localhost:3000';
      const { data: linkData, error } = await supabaseAdmin.auth.admin.generateLink({
        type: 'magiclink',
        email: (member as any).email,
        options: { redirectTo: `${appUrl}/?impersonating=1` },
      });
      if (error || !linkData?.properties?.action_link) {
        return res.status(502).json({ error: error?.message || 'Impossible de générer le lien de connexion' });
      }

      await logAdminAction(supabaseAdmin, req.user, 'tenant.impersonated', tenantId, {
        impersonated_user_id: user_id, impersonated_email: (member as any).email,
      });

      res.json({ action_link: linkData.properties.action_link, impersonated_email: (member as any).email });
    } catch (e: any) {
      console.error("[POST /api/admin/tenants/:id/impersonate]", e); res.status(500).json({ error: e.message }); }
  });

  // Suspension d'un cabinet (litige entre associés, compte piraté ou
  // malveillant) : bloqué pour tous ses membres, administrateurs compris, sans
  // que rien ne soit supprimé — voir server/tenantSuspension.ts. Seul le
  // superadmin lève la suspension. Le motif est obligatoire et doit porter le
  // justificatif (accord écrit des associés, décision de justice...) : il est
  // conservé sur le cabinet et dans le journal d'audit.
  const MIN_SUSPENSION_REASON_LENGTH = 10;

  app.post('/api/admin/tenants/:id/suspend', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { id } = req.params;
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (reason.length < MIN_SUSPENSION_REASON_LENGTH) {
        return res.status(400).json({ error: 'Un motif avec son justificatif est obligatoire pour suspendre un cabinet' });
      }
      const { data: tenant } = await supabaseAdmin.from('tenants').select('id, suspended_at').eq('id', id).maybeSingle();
      if (!tenant) return res.status(404).json({ error: 'Cabinet introuvable' });
      if ((tenant as any).suspended_at) return res.status(409).json({ error: 'Ce cabinet est déjà suspendu' });

      const suspendedAt = new Date().toISOString();
      const { error } = await supabaseAdmin.from('tenants')
        .update({ suspended_at: suspendedAt, suspended_by: req.user.id, suspension_reason: reason.slice(0, 2000) })
        .eq('id', id);
      if (error) throw error;
      invalidateSuspensionCache();

      await logAdminAction(supabaseAdmin, req.user, 'tenant.suspended', id, { reason: reason.slice(0, 2000) });
      // Sauvegarde figée à la suspension : le cabinet ne peut plus bouger, c'est
      // l'état de référence à retrouver. Lancée en arrière-plan (elle peut être
      // longue) et sans échec bloquant : son résultat se lit dans la liste des
      // sauvegardes du cabinet.
      void createTenantBackupInBackground(supabaseAdmin, id, 'suspension', req.user.id);
      res.json({ ok: true, suspended_at: suspendedAt });
    } catch (e: any) {
      console.error("[POST /api/admin/tenants/:id/suspend]", e); res.status(500).json({ error: e.message }); }
  });

  app.post('/api/admin/tenants/:id/unsuspend', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { id } = req.params;
      const { data: tenant } = await supabaseAdmin.from('tenants').select('id, suspended_at').eq('id', id).maybeSingle();
      if (!tenant) return res.status(404).json({ error: 'Cabinet introuvable' });
      if (!(tenant as any).suspended_at) return res.status(409).json({ error: "Ce cabinet n'est pas suspendu" });

      const { error } = await supabaseAdmin.from('tenants')
        .update({ suspended_at: null, suspended_by: null, suspension_reason: null })
        .eq('id', id);
      if (error) throw error;
      invalidateSuspensionCache();

      await logAdminAction(supabaseAdmin, req.user, 'tenant.unsuspended', id);
      res.json({ ok: true });
    } catch (e: any) {
      console.error("[POST /api/admin/tenants/:id/unsuspend]", e); res.status(500).json({ error: e.message }); }
  });

  // Fonction expérimentale : activée ou coupée pour un cabinet. Couper ne supprime aucune donnée.
  app.put('/api/admin/tenants/:id/features/:feature', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { id, feature } = req.params;
      if (!isExperimentalFeature(feature) || typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'Fonction inconnue.' });
      const { data: tenant, error: readError } = await supabaseAdmin.from('tenants').select('id, experimental_features').eq('id', id).maybeSingle();
      if (readError) throw readError;
      if (!tenant) return res.status(404).json({ error: 'Cabinet introuvable' });
      const others = ((tenant as any).experimental_features ?? []).filter((f: string) => f !== feature);
      const { error } = await supabaseAdmin.from('tenants').update({ experimental_features: req.body.enabled ? [...others, feature] : others }).eq('id', id);
      if (error) throw error;
      await logAdminAction(supabaseAdmin, req.user, 'tenant.feature_changed', id, { feature, enabled: req.body.enabled });
      res.json({ experimental_features: await enabledFeatures(supabaseAdmin, id) });
    } catch (e: any) {
      console.error("[PUT /api/admin/tenants/:id/features/:feature]", e); res.status(500).json({ error: e.message }); }
  });

  // Sauvegardes d'un cabinet (server/tenantBackup.ts) : nocturnes, prises à la
  // suspension et à la demande de fermeture, ou à la demande du superadmin.
  // Lisibles et restaurables par lui seul — aucun administrateur de cabinet ne
  // les voit ni ne peut les supprimer.
  app.get('/api/admin/tenants/:id/backups', requireSuperAdmin, async (req: any, res: any) => {
    try {
      res.json(await listTenantBackups(supabaseAdmin, req.params.id));
    } catch (e: any) {
      console.error("[GET /api/admin/tenants/:id/backups]", e); res.status(500).json({ error: e.message }); }
  });

  app.post('/api/admin/tenants/:id/backups', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { id } = req.params;
      // Une sauvegarde peut durer des minutes : on n'attend que de savoir si
      // elle démarre (cabinet inconnu, sauvegarde déjà en cours), puis on rend
      // la main. La suite se lit dans la liste.
      const running = createTenantBackup(supabaseAdmin, id, 'manual', { createdBy: req.user.id });
      const outcome = await Promise.race([
        running.then(() => 'done' as const),
        new Promise<'running'>(resolve => setTimeout(() => resolve('running'), 1500)),
      ]);
      await logAdminAction(supabaseAdmin, req.user, 'tenant.backup_created', id, { trigger: 'manual' });
      res.status(outcome === 'done' ? 200 : 202).json({ ok: true, running: outcome === 'running' });
      if (outcome === 'running') running.catch(() => {});
    } catch (e: any) {
      if (e?.status) return res.status(e.status).json({ error: e.message });
      console.error("[POST /api/admin/tenants/:id/backups]", e); res.status(500).json({ error: e.message }); }
  });

  app.get('/api/admin/tenants/:id/backups/:backupId/download', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const url = await getBackupDownloadUrl(supabaseAdmin, req.params.id, req.params.backupId);
      await logAdminAction(supabaseAdmin, req.user, 'tenant.backup_downloaded', req.params.id, { backup_id: req.params.backupId });
      res.json({ url });
    } catch (e: any) {
      if (e?.status) return res.status(e.status).json({ error: e.message });
      console.error("[GET /api/admin/tenants/:id/backups/:backupId/download]", e); res.status(500).json({ error: e.message }); }
  });

  // Restauration non destructive : remet ce qui manque, n'écrase rien. Par
  // défaut un simple aperçu (`dry_run`) : une restauration réelle doit être
  // demandée explicitement avec `dry_run: false`.
  app.post('/api/admin/tenants/:id/backups/:backupId/restore', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { id, backupId } = req.params;
      const dryRun = req.body?.dry_run !== false;
      const summary = await restoreTenantBackup(supabaseAdmin, id, backupId, { dryRun });
      if (!dryRun) {
        await logAdminAction(supabaseAdmin, req.user, 'tenant.backup_restored', id, {
          backup_id: backupId,
          rows_restored: summary.rows.reduce((n, r) => n + r.restored, 0),
          files_restored: summary.files.restored,
          failures: summary.failures.length,
        });
      }
      res.json(summary);
    } catch (e: any) {
      if (e?.status) return res.status(e.status).json({ error: e.message });
      console.error("[POST /api/admin/tenants/:id/backups/:backupId/restore]", e); res.status(500).json({ error: e.message }); }
  });

  // Dernier recours quand un cabinet n'a plus d'administrateur utilisable
  // (rôle rétrogradé, adresse du compte corrompue...) : seul un admin peut
  // nommer un admin depuis l'application, donc plus personne ne peut le
  // faire. Le superadmin ne fait que promouvoir un membre existant, jamais
  // l'inverse, et chaque nomination est journalisée.
  app.post('/api/admin/tenants/:id/members/:userId/appoint-admin', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { id: tenantId, userId } = req.params;
      const membership = await findMembership(supabaseAdmin, userId, tenantId);
      if (!membership) return res.status(404).json({ error: 'Membre introuvable dans ce cabinet' });
      if (membership.systemRole === 'admin') return res.json({ ok: true, alreadyAdmin: true });

      await updateMembership(supabaseAdmin, { userId, tenantId, systemRole: 'admin' });
      // `profiles` porte le rôle du cabinet par défaut (et sert de repli aux
      // instances sans adhésions) : le filtre évite de promouvoir la personne
      // dans un autre cabinet.
      const { error } = await supabaseAdmin.from('profiles').update({ system_role: 'admin' }).eq('id', userId).eq('tenant_id', tenantId);
      invalidateMembershipCache();
      if (error) throw error;

      await logAdminAction(supabaseAdmin, req.user, 'tenant.admin_appointed', tenantId, {
        appointed_user_id: userId, previous_system_role: membership.systemRole,
      });
      res.json({ ok: true });
    } catch (e: any) {
      console.error("[POST /api/admin/tenants/:id/members/:userId/appoint-admin]", e); res.status(500).json({ error: e.message }); }
  });

  // Free-form email from the platform team to a tenant — either one named
  // member or every member of the cabinet. Distinct from the automated
  // lifecycle/dunning notices (server/lifecycleEmails.ts, server/dunning.ts):
  // this one is operator-authored, one-off, and always audit-logged.
  app.post('/api/admin/tenants/:id/send-email', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { id: tenantId } = req.params;
      const { recipient, user_id, subject, message } = req.body;
      if (!subject?.trim() || !message?.trim()) return res.status(400).json({ error: 'Sujet et message requis' });
      if (!['member', 'tenant'].includes(recipient)) return res.status(400).json({ error: 'Destinataire invalide' });

      let recipients: string[];
      if (recipient === 'member') {
        if (!user_id) return res.status(400).json({ error: 'user_id requis' });
        if (!(await findMembership(supabaseAdmin, user_id, tenantId))) {
          return res.status(404).json({ error: 'Membre introuvable dans ce cabinet' });
        }
        const { data: member } = await supabaseAdmin.from('profiles').select('email').eq('id', user_id).maybeSingle();
        if (!(member as any)?.email) return res.status(404).json({ error: 'Membre introuvable dans ce cabinet' });
        recipients = [(member as any).email];
      } else {
        const members = await listTenantProfiles(supabaseAdmin, tenantId, 'email');
        recipients = (members as { email: string | null }[]).map(m => m.email).filter(Boolean) as string[];
        if (!recipients.length) return res.status(404).json({ error: 'Aucun membre avec une adresse email dans ce cabinet' });
      }

      const html = `<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
        <p>${message.trim().replace(/\n/g, '<br>')}</p>
        <p style="color:#9ca3af;font-size:12px;margin-top:24px;">Message envoyé par l'équipe ArchiOffice.</p>
      </div>`;
      const sent = await sendPlatformMail(recipients.join(','), subject.trim(), html);
      if (!sent) return res.status(502).json({ error: "Échec de l'envoi (SMTP non configuré ou erreur d'envoi)" });

      await logAdminAction(supabaseAdmin, req.user, 'tenant.email_sent', tenantId, {
        recipient_type: recipient,
        user_id: recipient === 'member' ? user_id : undefined,
        recipient_count: recipients.length,
        subject: subject.trim(),
      });

      res.json({ ok: true, recipient_count: recipients.length });
    } catch (e: any) {
      console.error("[POST /api/admin/tenants/:id/send-email]", e); res.status(500).json({ error: e.message }); }
  });

  app.patch('/api/admin/tenants/:id/notes', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { notes } = req.body;
      const { error } = await supabaseAdmin.from('tenants').update({ internal_notes: notes ?? null }).eq('id', req.params.id);
      if (error) throw error;
      await logAdminAction(supabaseAdmin, req.user, 'tenant.notes_updated', req.params.id);
      res.json({ ok: true });
    } catch (e: any) {
      console.error("[PATCH /api/admin/tenants/:id/notes]", e); res.status(500).json({ error: e.message }); }
  });

  app.patch('/api/admin/tenants/:id/plan', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { plan } = req.body;
      if (!['trial', 'starter', 'pro', 'enterprise'].includes(plan)) {
        return res.status(400).json({ error: 'Plan invalide' });
      }
      const { error } = await supabaseAdmin.from('tenants').update({ plan }).eq('id', req.params.id);
      if (error) throw error;
      await logAdminAction(supabaseAdmin, req.user, 'tenant.plan_changed', req.params.id, { plan });
      res.json({ ok: true });
    } catch (e: any) {
      console.error("[PATCH /api/admin/tenants/:id/plan]", e); res.status(500).json({ error: e.message }); }
  });

  app.patch('/api/admin/tenants/:id/trial', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { days } = req.body;
      if (typeof days !== 'number' || days < 1 || days > 365) {
        return res.status(400).json({ error: 'Durée invalide (1-365 jours)' });
      }
      const newDate = new Date(Date.now() + days * 86_400_000).toISOString();
      const { error } = await supabaseAdmin.from('tenants').update({ trial_ends_at: newDate, plan: 'trial' }).eq('id', req.params.id);
      if (error) throw error;
      await logAdminAction(supabaseAdmin, req.user, 'tenant.trial_extended', req.params.id, { days, trial_ends_at: newDate });
      res.json({ ok: true, trial_ends_at: newDate });
    } catch (e: any) {
      console.error("[PATCH /api/admin/tenants/:id/trial]", e); res.status(500).json({ error: e.message }); }
  });

  app.patch('/api/admin/tenants/:id/ai-credit', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { amount_cents } = req.body;
      if (typeof amount_cents !== 'number' || !Number.isFinite(amount_cents) || Math.round(amount_cents) === 0) {
        return res.status(400).json({ error: 'Montant invalide' });
      }
      const { error: rpcErr } = await supabaseAdmin.rpc('increment_ai_credits', { p_tenant_id: req.params.id, p_amount_cents: Math.round(amount_cents) });
      if (rpcErr) throw rpcErr;
      const { data: tenant, error } = await supabaseAdmin.from('tenants').select('ai_credit_balance_eur_cents').eq('id', req.params.id).single();
      if (error) throw error;
      await logAdminAction(supabaseAdmin, req.user, 'tenant.ai_credit_adjusted', req.params.id, { amount_cents: Math.round(amount_cents) });
      res.json({ ok: true, balance_eur_cents: (tenant as any).ai_credit_balance_eur_cents });
    } catch (e: any) {
      console.error("[PATCH /api/admin/tenants/:id/ai-credit]", e); res.status(500).json({ error: e.message }); }
  });

  app.post('/api/admin/tenants', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { name, slug, adminEmail, adminName, plan = 'trial' } = req.body;
      if (!name || !slug || !adminEmail || !adminName) {
        return res.status(400).json({ error: 'name, slug, adminEmail et adminName sont requis' });
      }
      const cleanSlug = slug.toLowerCase().replace(/[^a-z0-9-]/g, '-');
      const { data: existing } = await supabaseAdmin.from('tenants').select('id').eq('slug', cleanSlug).maybeSingle();
      if (existing) return res.status(400).json({ error: `Le slug "${cleanSlug}" est déjà utilisé` });

      const tenantId = crypto.randomUUID();
      const trialEndsAt = new Date(Date.now() + 14 * 86_400_000).toISOString();
      const { error: tenantErr } = await supabaseAdmin.from('tenants').insert({ id: tenantId, slug: cleanSlug, name, plan, trial_ends_at: trialEndsAt });
      if (tenantErr) throw tenantErr;

      // Aucun mot de passe n'est fabriqué ni transmis : `generateLink({ type: 'invite' })`
      // crée le compte SANS mot de passe et renvoie un lien à usage unique ; l'administrateur
      // du cabinet choisit lui-même son mot de passe sur /reset-password (même mécanisme que
      // POST /api/team). Si la création du compte échoue, le cabinet déjà inséré est retiré :
      // il resterait sinon sans aucun administrateur.
      const appUrl = process.env.APP_URL || 'http://localhost:3000';
      const { data: linkData, error: authErr } = await supabaseAdmin.auth.admin.generateLink({
        type: 'invite', email: adminEmail,
        options: { data: { name: adminName }, redirectTo: `${appUrl}/reset-password` },
      });
      if (authErr || !linkData?.user) {
        await supabaseAdmin.from('tenants').delete().eq('id', tenantId);
        throw authErr ?? new Error('Création utilisateur échouée');
      }
      const authData = { user: linkData.user };
      const inviteLink: string | null = linkData.properties?.action_link ?? null;

      await supabaseAdmin.from('profiles').upsert({
        id: authData.user.id, tenant_id: tenantId, name: adminName, email: adminEmail,
        role: 'Admin', system_role: 'admin',
      });
      await addMembership(supabaseAdmin, {
        userId: authData.user.id, tenantId, role: 'Admin', systemRole: 'admin', makeDefault: true,
      });

      // Envoi du lien par la messagerie de la plateforme, en meilleur effort : le lien est de
      // toute façon rendu au super-administrateur, qui peut le transmettre lui-même.
      const esc = (v: string) => v.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
      const emailSent = inviteLink
        ? await sendPlatformMail(
            adminEmail,
            `Votre cabinet ${name} sur ArchiOffice`,
            `<p>Bonjour ${esc(String(adminName))},</p><p>Le cabinet « ${esc(String(name))} » a été créé sur ArchiOffice. <a href="${esc(inviteLink)}">Choisir mon mot de passe et me connecter</a> (lien à usage unique).</p>`,
          ).catch(() => false)
        : false;

      await logAdminAction(supabaseAdmin, req.user, 'tenant.created', tenantId, { name, slug: cleanSlug, plan, adminEmail });
      res.status(201).json({ tenantId, slug: cleanSlug, inviteLink, emailSent });
    } catch (e: any) {
      console.error("[POST /api/admin/tenants]", e); res.status(500).json({ error: e.message }); }
  });

  app.delete('/api/admin/tenants/:id', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { id } = req.params;
      const { data: tenant } = await supabaseAdmin.from('tenants').select('name, slug').eq('id', id).maybeSingle();
      // Seuls les comptes dont c'est le SEUL cabinet : quelqu'un qui exerce
      // aussi ailleurs garde le sien (server/tenantMemberships.ts).
      const exclusiveUserIds = await listUsersOnlyIn(supabaseAdmin, id);
      for (const userId of exclusiveUserIds) {
        await supabaseAdmin.auth.admin.deleteUser(userId).catch(() => {});
      }
      const { error } = await supabaseAdmin.from('tenants').delete().eq('id', id);
      if (error) throw error;
      // Logged after the tenant row is gone — admin_audit_log.target_tenant_id
      // is ON DELETE SET NULL, so this row survives as an orphaned record of
      // the deletion itself (name/slug captured in details since the FK will
      // no longer resolve).
      await logAdminAction(supabaseAdmin, req.user, 'tenant.deleted', null, { tenant_id: id, name: (tenant as any)?.name, slug: (tenant as any)?.slug });
      res.json({ ok: true });
    } catch (e: any) {
      console.error("[DELETE /api/admin/tenants/:id]", e); res.status(500).json({ error: e.message }); }
  });

  // ─── Platform admins (superadmin role management) ─────────────────────────

  // ─── Fournisseur IA de la plateforme ────────────────────────────────────
  // Le couple fournisseur/modèle se réglait uniquement par AI_PROVIDER /
  // AI_MODEL, donc au prix d'un redémarrage. Ces deux routes le rendent
  // modifiable à chaud. Les CLÉS d'API restent, elles, dans l'environnement
  // et ne transitent jamais par ici : ce switch choisit parmi les
  // fournisseurs déjà approvisionnés en clé, il n'en configure aucun.
  app.get('/api/admin/ai-provider', requireSuperAdmin, async (_req: any, res: any) => {
    try {
      const { listProviderAvailability, describeLlmSelection, getPlatformAiConfig } =
        await import('@zinkh/archioffice-ai/llm');
      const stored = await getPlatformAiConfig(supabaseAdmin);
      const selection = describeLlmSelection(stored);
      const providers = listProviderAvailability();
      res.json({
        current: {
          ...selection,
          // describeLlmSelection ne connaît que « override » ; ici la source
          // de cet override est connue : c'est platform_settings.
          source: selection.source === 'override' ? 'database' : selection.source,
        },
        // Le modèle retenu pour CHAQUE fournisseur, y compris ceux qui ne
        // sont pas actifs : c'est ce qui permet de préconfigurer un
        // fournisseur avant d'y basculer, et de retrouver son réglage en y
        // revenant. Un fournisseur jamais réglé retombe sur son défaut.
        models: Object.fromEntries(
          providers.map(p => [p.provider, stored.models?.[p.provider] || p.defaultModel]),
        ),
        providers,
      });
    } catch (e: any) {
      console.error('[GET /api/admin/ai-provider]', e); res.status(500).json({ error: e.message });
    }
  });

  app.put('/api/admin/ai-provider', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { provider, model, models } = req.body ?? {};
      if (typeof provider !== 'string' || !provider) {
        return res.status(400).json({ error: 'provider est requis' });
      }
      // `models` est la forme courante (un modèle par fournisseur) ; `model`
      // seul reste accepté pour ne pas casser un appel écrit avant. Les deux
      // sont facultatifs : ne changer que le fournisseur actif est le geste
      // courant une fois les modèles réglés, et il doit reprendre celui déjà
      // mémorisé pour ce fournisseur.
      const requested: Record<string, unknown> =
        models && typeof models === 'object' ? { ...models }
        : typeof model === 'string' && model ? { [provider]: model }
        : {};

      const { listProviderAvailability, getPlatformAiConfig, setPlatformAiConfig } =
        await import('@zinkh/archioffice-ai/llm');
      const available = listProviderAvailability();

      // Trois refus, dans cet ordre : un fournisseur inconnu, un modèle hors
      // catalogue (nous ne savons pas le facturer), et le fournisseur ACTIF
      // sans clé (basculer dessus mettrait toute l'IA en 503). La clé n'est
      // exigée que du fournisseur actif : préconfigurer le modèle d'un
      // fournisseur avant de l'approvisionner en clé est légitime.
      const target = available.find(p => p.provider === provider);
      if (!target) {
        return res.status(400).json({ error: `Fournisseur inconnu : ${provider}` });
      }

      const validated: Record<string, string> = {};
      for (const [key, value] of Object.entries(requested)) {
        const def = available.find(p => p.provider === key);
        if (!def) {
          return res.status(400).json({ error: `Fournisseur inconnu : ${key}` });
        }
        if (typeof value !== 'string' || !def.models.some(m => m.model === value)) {
          return res.status(400).json({ error: `Modèle inconnu pour ${def.label} : ${String(value)}` });
        }
        validated[key] = value;
      }

      if (!target.configured) {
        return res.status(400).json({
          error: `Aucune clé API configurée pour ${target.label}. Renseignez ${target.envKey} avant de basculer dessus.`,
        });
      }

      // Les réglages des fournisseurs absents de la requête sont conservés :
      // un enregistrement partiel ne doit pas effacer un choix fait ailleurs.
      // Et un fournisseur activé sans avoir jamais été réglé prend son modèle
      // par défaut, plutôt que de faire échouer la bascule.
      const stored = await getPlatformAiConfig(supabaseAdmin);
      const merged = { ...(stored.models ?? {}), ...validated };
      if (!merged[provider]) merged[provider] = target.defaultModel;

      await setPlatformAiConfig(supabaseAdmin, { provider, models: merged }, req.user?.id);
      await logAdminAction(supabaseAdmin, req.user, 'platform.ai_provider_changed', null, {
        provider, model: merged[provider], models: merged,
      });
      res.json({ ok: true, provider, model: merged[provider], models: merged });
    } catch (e: any) {
      console.error('[PUT /api/admin/ai-provider]', e); res.status(500).json({ error: e.message });
    }
  });

  // ─── Fournisseur IA d'un cabinet ────────────────────────────────────────
  // Surcharge du réglage plateforme pour UN cabinet (tenants.ai_provider /
  // ai_model). `provider: null` rend le cabinet au réglage plateforme. Mêmes
  // refus que le réglage plateforme : fournisseur inconnu, modèle hors
  // catalogue, fournisseur sans clé d'API.
  app.get('/api/admin/tenants/:id/ai-provider', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { id } = req.params;
      const { data: tenant, error } = await supabaseAdmin
        .from('tenants').select('id, ai_provider, ai_model').eq('id', id).maybeSingle();
      if (error) throw error;
      if (!tenant) return res.status(404).json({ error: 'Cabinet introuvable' });

      const { listProviderAvailability, describeLlmSelection, getPlatformAiConfig } =
        await import('@zinkh/archioffice-ai/llm');
      const platform = describeLlmSelection(await getPlatformAiConfig(supabaseAdmin));
      const override = (tenant as any).ai_provider
        ? { provider: (tenant as any).ai_provider as string, model: (tenant as any).ai_model as string | null }
        : null;
      res.json({
        override,
        platform: { provider: platform.provider, model: platform.model },
        effective: override
          ? describeLlmSelection({ provider: override.provider, model: override.model ?? undefined })
          : platform,
        providers: listProviderAvailability(),
      });
    } catch (e: any) {
      console.error('[GET /api/admin/tenants/:id/ai-provider]', e); res.status(500).json({ error: e.message });
    }
  });

  app.put('/api/admin/tenants/:id/ai-provider', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { id } = req.params;
      const { provider, model } = req.body ?? {};
      const { data: tenant } = await supabaseAdmin.from('tenants').select('id, name').eq('id', id).maybeSingle();
      if (!tenant) return res.status(404).json({ error: 'Cabinet introuvable' });

      let update: { ai_provider: string | null; ai_model: string | null };
      if (provider === null || provider === undefined || provider === '') {
        update = { ai_provider: null, ai_model: null };
      } else {
        if (typeof provider !== 'string') return res.status(400).json({ error: 'provider invalide' });
        const { listProviderAvailability } = await import('@zinkh/archioffice-ai/llm');
        const target = listProviderAvailability().find(p => p.provider === provider);
        if (!target) return res.status(400).json({ error: `Fournisseur inconnu : ${provider}` });
        if (model !== undefined && model !== null && model !== '') {
          if (typeof model !== 'string' || !target.models.some(m => m.model === model)) {
            return res.status(400).json({ error: `Modèle inconnu pour ${target.label} : ${String(model)}` });
          }
        }
        if (!target.configured) {
          return res.status(400).json({
            error: `Aucune clé API configurée pour ${target.label}. Renseignez ${target.envKey} avant de l'attribuer.`,
          });
        }
        update = { ai_provider: provider, ai_model: model || target.defaultModel };
      }

      const { error } = await supabaseAdmin.from('tenants').update(update).eq('id', id);
      if (error) throw error;
      await logAdminAction(supabaseAdmin, req.user, 'tenant.ai_provider_changed', id, {
        provider: update.ai_provider, model: update.ai_model,
      });
      res.json({ ok: true, ...update });
    } catch (e: any) {
      console.error('[PUT /api/admin/tenants/:id/ai-provider]', e); res.status(500).json({ error: e.message });
    }
  });

  // ─── Moteur de lecture des documents ────────────────────────────────────
  // Local (pdf-parse + Tesseract) ou Nomic Parse, pour toute la plateforme :
  // pièces jointes des agents, analyse du DCE, génération du CCTP. Même
  // règle que le fournisseur IA : la clé NOMIC_API_KEY reste dans
  // l'environnement, et basculer sur Nomic sans elle est refusé.
  app.get('/api/admin/document-parser', requireSuperAdmin, async (_req: any, res: any) => {
    try {
      const { describeDocumentParser, isNomicConfigured } = await import('@zinkh/archioffice-ai');
      const current = await describeDocumentParser();
      res.json({
        current,
        engines: [
          { engine: 'local', label: 'Local (pdf-parse + Tesseract)', configured: true, envKey: null },
          { engine: 'nomic', label: 'Nomic Parse', configured: isNomicConfigured(), envKey: 'NOMIC_API_KEY' },
        ],
      });
    } catch (e: any) {
      console.error('[GET /api/admin/document-parser]', e); res.status(500).json({ error: e.message });
    }
  });

  app.put('/api/admin/document-parser', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { engine } = req.body ?? {};
      const { DOCUMENT_PARSER_ENGINES, setDocumentParserEngine, isNomicConfigured } = await import('@zinkh/archioffice-ai');
      if (!DOCUMENT_PARSER_ENGINES.includes(engine)) {
        return res.status(400).json({ error: `Moteur inconnu : ${String(engine)}` });
      }
      if (engine === 'nomic' && !isNomicConfigured()) {
        return res.status(400).json({ error: 'Aucune clé API configurée pour Nomic. Renseignez NOMIC_API_KEY avant de basculer dessus.' });
      }
      await setDocumentParserEngine(supabaseAdmin, engine, req.user?.id);
      await logAdminAction(supabaseAdmin, req.user, 'platform.document_parser_changed', null, { engine });
      res.json({ ok: true, engine });
    } catch (e: any) {
      console.error('[PUT /api/admin/document-parser]', e); res.status(500).json({ error: e.message });
    }
  });

  app.get('/api/admin/platform-admins', requireSuperAdmin, async (_req: any, res: any) => {
    try {
      const { data, error } = await supabaseAdmin.from('platform_admins').select('user_id, email, created_at').order('created_at', { ascending: true });
      if (error) throw error;
      res.json(data ?? []);
    } catch (e: any) {
      console.error("[GET /api/admin/platform-admins]", e); res.status(500).json({ error: e.message }); }
  });

  app.post('/api/admin/platform-admins', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const email = String(req.body?.email || '').trim();
      if (!email) return res.status(400).json({ error: 'Email requis' });
      // Resolves through profiles rather than the Auth admin API — every real
      // user already has a profile row, and this avoids a listUsers() scan.
      const { data: profile } = await supabaseAdmin.from('profiles').select('id').eq('email', email).maybeSingle();
      if (!profile) return res.status(404).json({ error: "Aucun utilisateur avec cet email — l'intéressé doit d'abord avoir un compte ArchiOffice." });
      const { error } = await supabaseAdmin.from('platform_admins').upsert({ user_id: (profile as any).id, email });
      if (error) throw error;
      await logAdminAction(supabaseAdmin, req.user, 'platform_admin.granted', null, { email });
      res.status(201).json({ ok: true });
    } catch (e: any) {
      console.error("[POST /api/admin/platform-admins]", e); res.status(500).json({ error: e.message }); }
  });

  app.delete('/api/admin/platform-admins/:userId', requireSuperAdmin, async (req: any, res: any) => {
    try {
      const { userId } = req.params;
      const { data: target } = await supabaseAdmin.from('platform_admins').select('email').eq('user_id', userId).maybeSingle();
      const { error } = await supabaseAdmin.from('platform_admins').delete().eq('user_id', userId);
      if (error) throw error;
      await logAdminAction(supabaseAdmin, req.user, 'platform_admin.revoked', null, { email: (target as any)?.email, user_id: userId });
      res.json({ ok: true });
    } catch (e: any) {
      console.error("[DELETE /api/admin/platform-admins/:userId]", e); res.status(500).json({ error: e.message }); }
  });
}
