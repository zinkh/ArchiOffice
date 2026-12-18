// Phase 7 extraction — moved out of server.ts's Team + "join-requests"
// section, plus the neighboring GET /api/me. The RBAC helpers this section
// used to define (requireTenantAdmin, isAdmin, requireManagerOf,
// resolveReportIds, businessDaysBetween) stay in server.ts, since
// timeTracking.ts and leave.ts already depend on them being injected the
// same way (same dependency-injection approach established at lot 8) —
// moving the routes doesn't require moving those helpers.
import type { Express } from 'express';
import nodemailer from 'nodemailer';
import { validateBody } from '../../src/lib/validateRequest';
import { createTeamMemberSchema, updateTeamMemberRoleSchema } from '../../src/schemas/team.schema';
import { isSuperAdmin } from '../superAdminAuth';
import { readMembershipSenderEmail } from '../emailSender';
import { isValidEmail } from '../../src/lib/crDiffusion';
import { sendPlatformMail } from '../mailer';

const escapeHtml = (v: string) => String(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
import {
  addMembership,
  findMembership,
  listMembershipsWithTenants,
  listTenantAdminIds,
  invalidateMembershipCache,
  listTenantMemberIds,
  removeMembership,
  tenantMembershipsByUser,
  updateMembership,
} from '../tenantMemberships';

interface InviteMailResult { emailSent: boolean; emailError: string | null }

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  requireTenantAdmin: (userId: string) => Promise<string>;
  checkQuota: (tenantId: string, resource: 'projects' | 'users' | 'documents') => Promise<void>;
  /** Journal d'activité du cabinet : facultatif, une trace manquante ne bloque rien. */
  logActivity?: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => any;
  getUserName?: (tenantId: string, userId: string, email?: string) => Promise<string>;
}

export function registerTeamRoutes(app: Express, { supabaseAdmin, getTenantId, requireTenantAdmin, checkQuota, logActivity, getUserName }: RouteDeps) {
  // Envoi de l'e-mail d'invitation : SMTP du cabinet d'abord (colonnes brutes de
  // `settings`, pas la forme camelCase de /api/settings), à défaut celui de
  // l'instance, pour qu'un cabinet qui vient d'être créé puisse quand même inviter.
  // Un envoi accepté par le serveur SMTP ne garantit pas la remise (spam, refus de
  // Gmail) : d'où le renvoi et le lien à copier (POST /api/team/:id/resend-invite).
  async function sendInviteMail(tenantId: string, email: string, name: string, actionLink: string | undefined): Promise<InviteMailResult> {
    if (!actionLink) return { emailSent: false, emailError: "Le lien d'invitation n'a pas pu être généré." };
    if (/[\r\n]/.test(email)) return { emailSent: false, emailError: 'Adresse e-mail invalide.' };
    const { data: settings } = await supabaseAdmin.from('settings').select('*').eq('tenant_id', tenantId).maybeSingle();
    const smtpHost = (settings as any)?.smtp_host || process.env.SMTP_HOST;
    const smtpPort = (settings as any)?.smtp_port || process.env.SMTP_PORT || '587';
    const smtpUser = (settings as any)?.smtp_user || process.env.SMTP_USER;
    const smtpPass = (settings as any)?.smtp_pass || process.env.SMTP_PASS;
    const missing = [!smtpHost && 'smtpHost', !smtpUser && 'smtpUser', !smtpPass && 'smtpPass'].filter(Boolean) as string[];
    if (missing.length) {
      console.warn(`[Team invite] Cannot send invite email (${missing.join(', ')}).`);
      return { emailSent: false, emailError: `Configuration SMTP manquante : ${missing.join(', ')}` };
    }
    const cabinetName = escapeHtml((settings as any)?.agency_name || 'ArchiOffice');
    const link = escapeHtml(actionLink);
    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: parseInt(String(smtpPort)),
        secure: String(smtpPort) === '465',
        auth: { user: smtpUser, pass: smtpPass },
      });
      await transporter.sendMail({
        from: `"ArchiOffice" <${smtpUser}>`,
        to: email,
        subject: `Invitation à rejoindre ${(settings as any)?.agency_name || 'ArchiOffice'} sur ArchiOffice`.replace(/[\r\n]/g, ' '),
        html: `
          <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; border: 1px solid #eee; border-radius: 8px;">
            <h2 style="color: #111;">Bienvenue sur ArchiOffice</h2>
            <p>Bonjour ${escapeHtml(name || '')},</p>
            <p>Vous avez été invité(e) à rejoindre le cabinet <strong>${cabinetName}</strong> sur ArchiOffice.</p>
            <p style="margin: 24px 0;"><a href="${link}" style="background:#111;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Choisir mon mot de passe et accéder au cabinet</a></p>
            <p style="color: #666; font-size: 14px;">Si le bouton ne fonctionne pas, copiez ce lien : ${link}</p>
            <p style="color: #666; font-size: 14px; margin-top: 30px;">Ce lien est à usage unique et personnel.</p>
          </div>
        `,
      });
      console.log(`[Team invite] Invite email accepted by SMTP for ${email}`);
      return { emailSent: true, emailError: null };
    } catch (err: any) {
      console.error('[Team invite] Failed to send invite email:', err?.message);
      return { emailSent: false, emailError: err?.message || 'Envoi refusé par le serveur SMTP.' };
    }
  }

  // Trace dans le journal d'activité du cabinet : qui a invité qui, et ce que le
  // serveur SMTP a répondu. Sans elle, un e-mail perdu ne laissait aucune trace
  // hors des journaux du serveur. Une trace manquante ne bloque rien.
  async function traceInvite(req: any, tenantId: string, memberLabel: string, memberId: string, verb: string, sent: InviteMailResult) {
    if (!logActivity || !getUserName) return;
    try {
      const adminName = await getUserName(tenantId, req.user.id, req.user.email);
      const outcome = sent.emailSent ? 'e-mail accepté par le serveur d\'envoi' : `e-mail non envoyé (${sent.emailError || 'erreur inconnue'})`;
      await logActivity(tenantId, req.user.id, adminName, `${verb} de ${memberLabel} : ${outcome}`, memberLabel, memberId, 'user', 'Équipe');
    } catch (traceErr: any) {
      console.error('[Team invite] activity log failed:', traceErr?.message);
    }
  }

  app.get("/api/team", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      // L'équipe d'un cabinet, ce sont ses adhésions — pas les profils dont
      // c'est le cabinet par défaut : une personne qui exerce dans deux
      // structures n'a qu'un profil, mais doit figurer dans les deux équipes.
      const [memberIds, memberships] = await Promise.all([
        listTenantMemberIds(supabaseAdmin, tenantId),
        tenantMembershipsByUser(supabaseAdmin, tenantId),
      ]);
      if (!memberIds.length) return res.json([]);
      const { data, error } = await supabaseAdmin.from('profiles').select('id, name, email, role, system_role, manager_id, avatar, sender_option, default_email_template, phone, address, job_title, department').in('id', memberIds);
      if (error) throw error;
      res.json((data || []).map((p: any) => {
        // Rôle et hiérarchie sont ceux tenus DANS ce cabinet ; les colonnes de
        // `profiles` ne servent que pour un compte qu'aucune adhésion ne
        // couvre encore.
        const membership = memberships.get(p.id);
        return {
          ...p,
          role: membership?.role ?? p.role,
          system_role: membership?.systemRole ?? p.system_role,
          manager_id: membership?.managerId ?? p.manager_id,
          senderOption: p.sender_option,
          defaultEmailTemplate: p.default_email_template,
          jobTitle: p.job_title,
        };
      }));
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to fetch team" }); }
  });

  app.get("/api/me", async (req: any, res: any) => {
    try {
      const { data, error } = await supabaseAdmin.from('profiles').select('id, tenant_id, name, email, role, system_role, manager_id, avatar, sender_option, default_email_template, phone, address, job_title, department, show_personal_contacts, mail_signature').eq('id', req.user.id).single();
      if (error && error.code !== 'PGRST116') throw error;
      if (!data) return res.json(null);

      // Une adresse changée depuis « Mon profil » n'est effective côté Supabase
      // Auth qu'une fois le lien de confirmation ouvert : on recopie alors
      // l'adresse confirmée dans le profil, qui sert aux recherches par e-mail.
      const authEmail = typeof req.user.email === 'string' ? req.user.email.toLowerCase() : null;
      if (authEmail && authEmail !== (data.email || '').toLowerCase()) {
        const { error: syncErr } = await supabaseAdmin.from('profiles').update({ email: authEmail }).eq('id', req.user.id);
        if (!syncErr) data.email = authEmail;
      }

      // Les cabinets de la personne, et celui qui sert cette requête. Le
      // client s'en sert pour son sélecteur de cabinet et pour savoir quel
      // rôle afficher : on est souvent gérant du sien et collaborateur de
      // l'autre.
      const memberships = await listMembershipsWithTenants(supabaseAdmin, req.user.id);
      const activeTenantId = memberships.length
        ? (req.activeTenantId || memberships[0].tenantId)
        : null;
      const activeMembership = memberships.find(m => m.tenantId === activeTenantId) ?? null;

      res.json({
        ...data,
        // Le cabinet actif, pas celui par défaut : sans ça, une session
        // basculée sur le second cabinet continuerait d'afficher le rôle et
        // les garde-fous du premier.
        tenantId: activeTenantId ?? data.tenant_id,
        defaultTenantId: data.tenant_id,
        role: activeMembership?.role ?? data.role,
        system_role: activeMembership?.systemRole ?? data.system_role,
        tenants: memberships.map(m => ({
          tenantId: m.tenantId,
          name: m.tenantName,
          role: m.role,
          systemRole: m.systemRole,
          isDefault: m.isDefault,
          isActive: m.tenantId === activeTenantId,
        })),
        senderOption: data.sender_option,
        defaultEmailTemplate: data.default_email_template,
        jobTitle: data.job_title,
        showPersonalContacts: data.show_personal_contacts,
        mailSignature: data.mail_signature ?? '',
        // Adresse d'envoi personnelle dans le cabinet ACTIF (une par cabinet, voir server/emailSender.ts).
        mailSenderEmail: await readMembershipSenderEmail(supabaseAdmin, req.user.id, activeTenantId ?? data.tenant_id),
        // Platform back-office access — an orthogonal, cross-tenant concept
        // from system_role (see server/superAdminAuth.ts). Drives whether the
        // frontend renders the /admin back-office link at all.
        isSuperAdmin: await isSuperAdmin(supabaseAdmin, req.user),
        // Administrateur sans second facteur : l'interface affiche l'inscription TOTP et rien d'autre
        // (middleware de /api, server/adminMfaPolicy.ts).
        mfaEnrollmentRequired: !!req.mfaEnrollmentRequired,
      });
    } catch (e: any) {
      console.error("[GET /api/me]", e); res.status(500).json({ error: "Failed to fetch profile" }); }
  });

  app.put("/api/team/:id", async (req: any, res: any) => {
    try {
      // Self-service profile edit — anyone else's profile requires admin rights
      const tenantId = req.params.id === req.user.id
        ? await getTenantId(req.user.id)
        : await requireTenantAdmin(req.user.id);
      // La cible doit appartenir au cabinet courant. Le filtre
      // `.eq('tenant_id', ...)` d'avant ne le disait plus : il portait sur le
      // cabinet PAR DÉFAUT du profil, donc une personne exerçant dans deux
      // structures ne pouvait plus modifier son propre profil depuis la
      // seconde.
      if (!(await findMembership(supabaseAdmin, req.params.id, tenantId))) {
        return res.status(404).json({ error: 'Membre introuvable dans ce cabinet' });
      }
      const { name, senderOption, defaultEmailTemplate, phone, address, jobTitle, department, avatar, showPersonalContacts, mailSignature, mailSenderEmail } = req.body;
      if (name !== undefined && (typeof name !== 'string' || !name.trim())) {
        return res.status(400).json({ error: 'Le nom et prénom ne peut pas être vide' });
      }
      // Adresse d'envoi personnelle DANS ce cabinet : propre à la personne, jamais réglée par un
      // administrateur à sa place (il écrirait au nom de quelqu'un d'autre), et validée avant
      // d'être enregistrée, donc avant tout autre changement de profil.
      if (mailSenderEmail !== undefined) {
        const wanted = typeof mailSenderEmail === 'string' ? mailSenderEmail.trim() : '';
        if (req.params.id !== req.user.id) {
          return res.status(403).json({ error: "L'adresse d'envoi ne peut être réglée que par la personne elle-même." });
        }
        if (wanted && !isValidEmail(wanted)) {
          return res.status(400).json({ error: "Adresse d'envoi invalide : une seule adresse e-mail, sans espace." });
        }
        const { data: written, error: senderError } = await supabaseAdmin
          .from('tenant_memberships')
          .update({ sender_email: wanted || null })
          .eq('user_id', req.params.id)
          .eq('tenant_id', tenantId)
          .select('id');
        // Colonne absente ou adhésion introuvable (instance non migrée) : on n'invente rien. Vider
        // le champ n'a rien à effacer, donc ne bloque pas l'enregistrement du reste du profil.
        if ((senderError || !written?.length) && wanted) {
          return res.status(503).json({ error: "L'adresse d'envoi ne peut pas être enregistrée : la base doit être mise à jour (migrate_membership_sender_email.sql)." });
        }
      }
      const { data, error } = await supabaseAdmin.from('profiles').update({
        ...(typeof name === 'string' ? { name: name.trim().slice(0, 120) } : {}),
        sender_option: senderOption,
        default_email_template: defaultEmailTemplate,
        phone: phone || null,
        address: address || null,
        job_title: jobTitle || null,
        department: department || null,
        ...(avatar !== undefined ? { avatar: avatar || null } : {}),
        ...(showPersonalContacts !== undefined ? { show_personal_contacts: !!showPersonalContacts } : {}),
        ...(typeof mailSignature === 'string' ? { mail_signature: mailSignature.slice(0, 2000) || null } : {}),
      }).eq('id', req.params.id).select().single();
      if (error) throw error;
      res.json(data);
    } catch (e: any) {
      console.error("[PUT /api/team/:id]", e); res.status(e.status || 500).json({ error: e.status ? e.message : "Failed to update profile: " + e.message }); }
  });

  app.post("/api/team", validateBody(createTeamMemberSchema), async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      await checkQuota(tenantId, 'users');
      const { name, email, role, system_role } = req.body;
      // Déjà membre de CE cabinet ? (la même adresse peut très bien exercer
      // dans un autre cabinet de l'instance : ce n'est pas un doublon.)
      const { data: existingProfile } = await supabaseAdmin.from('profiles').select('id').eq('email', email).maybeSingle();
      if (existingProfile && await findMembership(supabaseAdmin, (existingProfile as any).id, tenantId)) {
        return res.status(400).json({ error: "User with this email already exists" });
      }
      // Cette adresse a déjà un compte, dans un autre cabinet : on l'y
      // rattache en plus, sans créer un second compte. Créer un compte
      // d'authentification de plus échouerait de toute façon (l'adresse est
      // unique chez Supabase Auth), et c'est justement le cas d'un architecte
      // associé que cet ajout doit servir — il garde son mot de passe, ses
      // boîtes mail connectées, son profil.
      if (existingProfile) {
        const existingId = (existingProfile as any).id;
        // Un accès révoqué (compte bloqué) est rétabli par la réinvitation.
        try {
          await supabaseAdmin.auth.admin.updateUserById(existingId, { ban_duration: 'none' });
        } catch (e: any) {
          console.warn('[POST /api/team] déblocage du compte impossible :', e?.message);
        }
        await addMembership(supabaseAdmin, {
          userId: existingId, tenantId, role: role || 'Member', systemRole: system_role || 'user',
          // Son cabinet d'ouverture de session ne bouge pas : il basculera
          // lui-même quand il travaillera ici.
          makeDefault: false,
        });
        return res.status(201).json({
          id: existingId, name, email, role, system_role,
          // Aucun identifiant à envoyer : le compte existe déjà.
          existingAccount: true, emailSent: false, emailError: null,
        });
      }

      // Aucun mot de passe généré ni transmis par e-mail : un secret qui
      // transite en clair par SMTP (et reste dans les journaux du serveur de
      // messagerie) est un risque qu'un lien à usage unique évite entièrement.
      // `generateLink({ type: 'invite' })` crée le compte SANS mot de passe et
      // renvoie un lien qui, une fois ouvert, établit une session temporaire —
      // /reset-password (src/pages/ResetPassword.tsx) la détecte et laisse la
      // personne choisir elle-même son mot de passe avant d'entrer.
      const appUrl = process.env.APP_URL || 'http://localhost:3000';
      const { data: linkData, error: authErr } = await supabaseAdmin.auth.admin.generateLink({
        type: 'invite',
        email,
        options: { data: { name }, redirectTo: `${appUrl}/reset-password` },
      });
      if (authErr || !linkData?.user) return res.status(500).json({ error: authErr?.message || "Failed to create auth user" });
      const id = linkData.user.id;
      await supabaseAdmin.from('profiles').upsert({ id, tenant_id: tenantId, name, email, role: role || 'Member', system_role: system_role || 'user' });
      // Le rattachement lui-même : c'est l'adhésion qui fait foi, le
      // `tenant_id` posé ci-dessus n'étant que le cabinet par défaut d'un
      // compte qui vient d'être créé et n'en a pas d'autre.
      await addMembership(supabaseAdmin, {
        userId: id, tenantId, role: role || 'Member', systemRole: system_role || 'user', makeDefault: true,
      });
      const actionLink = linkData.properties?.action_link;
      const sent = await sendInviteMail(tenantId, email, name, actionLink);
      await traceInvite(req, tenantId, name || email, id, 'Invitation', sent);
      // Le lien n'est rendu à l'administrateur que si l'e-mail n'a pas pu partir :
      // il le transmet alors lui-même à la personne invitée.
      res.status(201).json({
        id, name, email, role, system_role, emailSent: sent.emailSent, emailError: sent.emailError,
        inviteLink: sent.emailSent ? null : actionLink ?? null,
      });
    } catch (error: any) {
      console.error("Error creating team member:", error);
      res.status(error.status || 500).json({ error: error.message || "Failed to create team member" });
    }
  });

  app.put("/api/team/:id/role", validateBody(updateTeamMemberRoleSchema), async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { id } = req.params;
      const { role } = req.body;
      const target = await findMembership(supabaseAdmin, id, tenantId);
      if (!target) {
        return res.status(404).json({ error: 'Membre introuvable dans ce cabinet' });
      }
      // Seul un administrateur peut changer un rôle : rétrograder le dernier
      // laisserait le cabinet sans personne pour le rétablir (ni inviter,
      // facturer ou fermer). Le refus est donc définitif côté serveur, quel
      // que soit l'écran qui appelle.
      if (target.systemRole === 'admin' && role !== 'admin') {
        const adminIds = await listTenantAdminIds(supabaseAdmin, tenantId);
        if (!adminIds.some((adminId) => adminId !== id)) {
          return res.status(409).json({
            error: "Un cabinet doit toujours compter au moins un administrateur. Nommez d'abord un autre administrateur avant de modifier ce rôle.",
            code: 'LAST_ADMIN',
          });
        }
      }
      // Le rôle est celui tenu dans CE cabinet : le modifier ici ne doit rien
      // changer au rôle que la même personne tient dans l'autre.
      await updateMembership(supabaseAdmin, { userId: id, tenantId, systemRole: role });
      const { error } = await supabaseAdmin.from('profiles').update({ system_role: role }).eq('id', id).eq('tenant_id', tenantId);
      invalidateMembershipCache();
      if (error) throw error;
      res.json({ success: true });
    } catch (e: any) {
      console.error("Error updating user role:", e);
      res.status(e.status || 500).json({ error: e.status ? e.message : "Failed to update role" });
    }
  });

  app.put("/api/team/:id/manager", async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { id } = req.params;
      const { manager_id } = req.body;
      if (!(await findMembership(supabaseAdmin, id, tenantId))) {
        return res.status(404).json({ error: 'Membre introuvable dans ce cabinet' });
      }
      // Idem : le supérieur hiérarchique n'est pas la même personne d'un
      // cabinet à l'autre.
      await updateMembership(supabaseAdmin, { userId: id, tenantId, managerId: manager_id || null });
      const { error } = await supabaseAdmin.from('profiles').update({ manager_id: manager_id || null }).eq('id', id).eq('tenant_id', tenantId);
      invalidateMembershipCache();
      if (error) throw error;
      res.json({ success: true });
    } catch (e: any) {
      console.error("Error updating user manager:", e);
      res.status(e.status || 500).json({ error: e.status ? e.message : "Failed to update manager" });
    }
  });

  // Révoquer l'accès d'un membre : il est détaché de CE cabinet (rôle,
  // supérieur et accès tombent avec l'adhésion) et, s'il n'exerce nulle part
  // ailleurs, son compte est aussi bloqué côté Supabase Auth, ce qui coupe
  // les connexions et les renouvellements de session. Son profil et tout ce
  // qu'il a produit (tâches, comptes rendus, journal) sont conservés ; la
  // réinvitation avec la même adresse (POST /api/team) rétablit l'accès.
  app.post("/api/team/:id/revoke", async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { id } = req.params;
      if (id === req.user.id) {
        return res.status(400).json({ error: "Vous ne pouvez pas révoquer votre propre accès." });
      }
      const target = await findMembership(supabaseAdmin, id, tenantId);
      if (!target) return res.status(404).json({ error: 'Membre introuvable dans ce cabinet' });
      if (target.systemRole === 'admin') {
        const adminIds = await listTenantAdminIds(supabaseAdmin, tenantId);
        if (!adminIds.some((adminId) => adminId !== id)) {
          return res.status(409).json({
            error: "Un cabinet doit toujours compter au moins un administrateur. Nommez d'abord un autre administrateur.",
            code: 'LAST_ADMIN',
          });
        }
      }
      const memberships = await listMembershipsWithTenants(supabaseAdmin, id);
      const exclusive = memberships.every((m) => m.tenantId === tenantId);
      await removeMembership(supabaseAdmin, id, tenantId);
      // Les personnes dont la hiérarchie pointait sur lui n'ont plus de supérieur.
      await supabaseAdmin.from('tenant_memberships').update({ manager_id: null }).eq('tenant_id', tenantId).eq('manager_id', id);
      await supabaseAdmin.from('profiles').update({ manager_id: null }).eq('manager_id', id).eq('tenant_id', tenantId);
      invalidateMembershipCache();
      let accountBlocked = false;
      if (exclusive) {
        const { error: banErr } = await supabaseAdmin.auth.admin.updateUserById(id, { ban_duration: '876000h' });
        if (banErr) console.error('[POST /api/team/:id/revoke] ban failed:', banErr.message);
        else accountBlocked = true;
      }
      res.json({ success: true, accountBlocked });
    } catch (e: any) {
      console.error("[POST /api/team/:id/revoke]", e);
      res.status(e.status || 500).json({ error: e.status ? e.message : "Échec de la révocation" });
    }
  });

  // Envoie à un membre un lien à usage unique pour choisir un nouveau mot de
  // passe. Aucun mot de passe ne transite ni n'est choisi par l'administrateur.
  app.post("/api/team/:id/reset-password", async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { id } = req.params;
      if (!(await findMembership(supabaseAdmin, id, tenantId))) {
        return res.status(404).json({ error: 'Membre introuvable dans ce cabinet' });
      }
      const { data: profile } = await supabaseAdmin.from('profiles').select('email, name').eq('id', id).maybeSingle();
      const email = (profile as any)?.email;
      if (!email) return res.status(400).json({ error: "Ce membre n'a pas d'adresse e-mail enregistrée." });

      const appUrl = process.env.APP_URL || 'http://localhost:3000';
      const { data: linkData, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
        type: 'recovery', email, options: { redirectTo: `${appUrl}/reset-password` },
      });
      const actionLink = linkData?.properties?.action_link;
      if (linkErr || !actionLink) {
        return res.status(500).json({ error: linkErr?.message || "Le lien de réinitialisation n'a pas pu être généré." });
      }
      const { data: settings } = await supabaseAdmin.from('settings').select('*').eq('tenant_id', tenantId).maybeSingle();
      const cabinetName = escapeHtml((settings as any)?.agency_name || 'ArchiOffice');
      const sent = await sendPlatformMail(
        email,
        `Réinitialisation de votre mot de passe ArchiOffice`,
        `<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
          <p>Bonjour ${escapeHtml((profile as any)?.name || '')},</p>
          <p>Un administrateur du cabinet <strong>${cabinetName}</strong> a demandé la réinitialisation de votre mot de passe ArchiOffice.</p>
          <p style="margin: 24px 0;"><a href="${actionLink}" style="background:#111;color:#fff;padding:10px 20px;border-radius:6px;text-decoration:none;">Choisir un nouveau mot de passe</a></p>
          <p style="color: #666; font-size: 14px;">Ce lien est à usage unique. Si vous n'êtes pas à l'origine de cette demande, ignorez ce message.</p>
        </div>`,
      );
      res.json({ success: true, emailSent: sent, emailError: sent ? null : "Configuration SMTP manquante ou envoi refusé." });
    } catch (e: any) {
      console.error("[POST /api/team/:id/reset-password]", e);
      res.status(e.status || 500).json({ error: e.status ? e.message : "Échec de la réinitialisation" });
    }
  });

  // Renvoie l'invitation à un membre qui ne s'est encore jamais connecté (e-mail
  // perdu, parti en spam, refusé par la messagerie du destinataire). Le lien est
  // aussi rendu à l'administrateur, pour qu'il le transmette lui-même par un autre
  // canal : un envoi accepté par le serveur SMTP ne prouve pas que la personne
  // l'a reçu. Jamais pour un compte déjà utilisé : ce lien ouvre une session sans
  // mot de passe, et un compte actif se dépanne par « Réinitialiser le mot de
  // passe », dont le lien n'est jamais montré à l'administrateur.
  app.post("/api/team/:id/resend-invite", async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { id } = req.params;
      if (!(await findMembership(supabaseAdmin, id, tenantId))) {
        return res.status(404).json({ error: 'Membre introuvable dans ce cabinet' });
      }
      const { data: authData, error: authErr } = await supabaseAdmin.auth.admin.getUserById(id);
      const authUser = authData?.user;
      if (authErr || !authUser) {
        return res.status(502).json({ error: "Le compte de ce membre n'a pas pu être lu. Réessayez dans un instant." });
      }
      if (authUser.last_sign_in_at) {
        return res.status(409).json({
          error: "Cette personne s'est déjà connectée : utilisez « Réinitialiser le mot de passe ».",
          code: 'INVITE_ALREADY_ACCEPTED',
        });
      }
      const { data: profile } = await supabaseAdmin.from('profiles').select('email, name').eq('id', id).maybeSingle();
      const email = (profile as any)?.email || authUser.email;
      if (!email) return res.status(400).json({ error: "Ce membre n'a pas d'adresse e-mail enregistrée." });
      const name = (profile as any)?.name || '';

      // Un compte invité mais jamais confirmé accepte un nouveau lien d'invitation ;
      // si Supabase le refuse (compte confirmé sans connexion), un lien de
      // récupération ouvre la même page de choix du mot de passe.
      const appUrl = process.env.APP_URL || 'http://localhost:3000';
      const redirectTo = `${appUrl}/reset-password`;
      let { data: linkData, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
        type: 'invite', email, options: { data: { name }, redirectTo },
      });
      if (linkErr || !linkData?.properties?.action_link) {
        ({ data: linkData, error: linkErr } = await supabaseAdmin.auth.admin.generateLink({
          type: 'recovery', email, options: { redirectTo },
        }));
      }
      const actionLink: string | undefined = linkData?.properties?.action_link;
      if (linkErr || !actionLink) {
        return res.status(500).json({ error: linkErr?.message || "Le lien d'invitation n'a pas pu être généré." });
      }
      const sent = await sendInviteMail(tenantId, email, name, actionLink);
      await traceInvite(req, tenantId, name || email, id, "Renvoi de l'invitation", sent);
      res.json({ success: true, emailSent: sent.emailSent, emailError: sent.emailError, inviteLink: actionLink });
    } catch (e: any) {
      console.error("[POST /api/team/:id/resend-invite]", e);
      res.status(e.status || 500).json({ error: e.status ? e.message : "Échec du renvoi de l'invitation" });
    }
  });

  // Réinitialise la double authentification d'un membre qui a perdu son
  // application d'authentification : tous ses facteurs sont supprimés, il se
  // reconnecte avec son mot de passe seul et réactive le second facteur dans ses
  // réglages. Supprimer un facteur vérifié ferme aussi ses sessions ouvertes
  // (comportement de l'API d'administration de Supabase Auth). Garde-fous :
  //  - réservé aux administrateurs, avec `confirm: true` dans le corps (une
  //    erreur de clic ou un appel d'agent ne suffit pas) ;
  //  - jamais sur soi-même : retirer SA protection n'est pas à faire par ce
  //    chemin, et un compte administrateur dérobé ne doit pas pouvoir s'en servir ;
  //  - jamais sur un compte qui exerce aussi dans un autre cabinet : la double
  //    authentification protège le COMPTE, pas ce cabinet-ci, et un administrateur
  //    d'un cabinet n'a pas à l'affaiblir pour les autres (voir « Plusieurs
  //    cabinets pour une même personne ») ;
  //  - tracée dans le journal d'activité, et la personne en est prévenue par
  //    e-mail : une réinitialisation que personne n'a demandée doit se voir.
  app.post("/api/team/:id/reset-mfa", async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { id } = req.params;
      if (req.body?.confirm !== true) {
        return res.status(400).json({ error: 'Confirmation requise.', code: 'CONFIRM_REQUIRED' });
      }
      if (id === req.user.id) {
        return res.status(400).json({
          error: "Vous ne pouvez pas réinitialiser votre propre double authentification depuis la gestion d'équipe. Demandez à un autre administrateur ou contactez le support.",
          code: 'MFA_RESET_SELF',
        });
      }
      if (!(await findMembership(supabaseAdmin, id, tenantId))) {
        return res.status(404).json({ error: 'Membre introuvable dans ce cabinet' });
      }
      const memberships = await listMembershipsWithTenants(supabaseAdmin, id);
      if (memberships.some((m) => m.tenantId !== tenantId)) {
        return res.status(409).json({
          error: "Cette personne exerce aussi dans un autre cabinet : sa double authentification protège le compte entier et ne peut pas être réinitialisée depuis un seul cabinet. Contactez le support.",
          code: 'MFA_RESET_SHARED_ACCOUNT',
        });
      }

      const { data: listed, error: listErr } = await supabaseAdmin.auth.admin.mfa.listFactors({ userId: id });
      if (listErr) {
        console.error('[POST /api/team/:id/reset-mfa] list failed:', listErr.message);
        return res.status(502).json({ error: "Les facteurs de ce compte n'ont pas pu être lus. Réessayez dans un instant." });
      }
      const factors: Array<{ id: string }> = listed?.factors ?? [];
      let removed = 0;
      for (const factor of factors) {
        const { error: deleteErr } = await supabaseAdmin.auth.admin.mfa.deleteFactor({ id: factor.id, userId: id });
        if (deleteErr) {
          console.error('[POST /api/team/:id/reset-mfa] delete failed:', deleteErr.message);
          return res.status(502).json({
            error: `La réinitialisation s'est arrêtée après ${removed} facteur(s) supprimé(s) sur ${factors.length}. Réessayez.`,
            removed,
          });
        }
        removed += 1;
      }

      const { data: profile } = await supabaseAdmin.from('profiles').select('email, name').eq('id', id).maybeSingle();
      const email = (profile as any)?.email as string | undefined;
      const memberLabel = (profile as any)?.name || email || id;
      if (removed > 0 && logActivity && getUserName) {
        try {
          const adminName = await getUserName(tenantId, req.user.id, req.user.email);
          await logActivity(
            tenantId, req.user.id, adminName,
            `Réinitialisation de la double authentification de ${memberLabel}`, memberLabel, id, 'user', 'Équipe',
          );
        } catch (traceErr: any) {
          console.error('[POST /api/team/:id/reset-mfa] activity log failed:', traceErr?.message);
        }
      }

      let emailSent = false;
      if (removed > 0 && email) {
        const { data: settings } = await supabaseAdmin.from('settings').select('*').eq('tenant_id', tenantId).maybeSingle();
        const cabinetName = escapeHtml((settings as any)?.agency_name || 'ArchiOffice');
        emailSent = await sendPlatformMail(
          email,
          `Votre double authentification ArchiOffice a été réinitialisée`,
          `<div style="font-family: sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
            <p>Bonjour ${escapeHtml((profile as any)?.name || '')},</p>
            <p>Un administrateur du cabinet <strong>${cabinetName}</strong> a réinitialisé la double authentification de votre compte ArchiOffice. Vous pouvez vous reconnecter avec votre mot de passe, puis réactiver la double authentification dans vos réglages.</p>
            <p style="color: #666; font-size: 14px;">Si vous n'êtes pas à l'origine de cette demande, changez votre mot de passe sans attendre et prévenez votre administrateur.</p>
          </div>`,
        );
      }
      res.json({ success: true, removed, emailSent });
    } catch (e: any) {
      console.error("[POST /api/team/:id/reset-mfa]", e);
      res.status(e.status || 500).json({ error: e.status ? e.message : "Échec de la réinitialisation de la double authentification" });
    }
  });

  app.get("/api/team/join-requests", async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { data, error } = await supabaseAdmin
        .from('join_requests')
        .select('id, email, name, created_at')
        .eq('tenant_id', tenantId)
        .eq('status', 'pending')
        .order('created_at', { ascending: true });
      if (error) throw error;
      res.json(data || []);
    } catch (e: any) {
      console.error("[GET /api/team/join-requests]", e); res.status(e.status || 500).json({ error: e.message }); }
  });

  app.post("/api/team/join-requests/:id/approve", async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { data: request } = await supabaseAdmin.from('join_requests').select('*').eq('id', req.params.id).eq('tenant_id', tenantId).eq('status', 'pending').single();
      if (!request) return res.status(404).json({ error: 'Demande introuvable' });

      await checkQuota(tenantId, 'users');

      // Un rattachement de plus, pas un remplacement : la personne peut déjà
      // exercer ailleurs. Seule une demande visant un cabinet dont elle est
      // DÉJÀ membre n'a plus d'objet.
      if (await findMembership(supabaseAdmin, request.user_id, tenantId)) {
        return res.status(409).json({ error: 'Cet utilisateur appartient déjà à ce cabinet' });
      }

      const { data: existingProfile } = await supabaseAdmin.from('profiles').select('tenant_id').eq('id', request.user_id).single();
      const isFirstTenant = !existingProfile?.tenant_id;

      await addMembership(supabaseAdmin, {
        userId: request.user_id, tenantId, role: 'Member', systemRole: 'user',
        // Le premier cabinet devient le cabinet d'ouverture de session ; un
        // second rattachement ne déplace pas celui sur lequel la personne
        // travaille déjà.
        makeDefault: isFirstTenant,
      });

      const { error: profileErr } = await supabaseAdmin.from('profiles').update({
        email: request.email, name: request.name,
        ...(isFirstTenant ? { tenant_id: tenantId, role: 'Member', system_role: 'user' } : {}),
      }).eq('id', request.user_id);
      invalidateMembershipCache();
      if (profileErr) return res.status(500).json({ error: profileErr.message });

      await supabaseAdmin.from('join_requests').update({ status: 'approved', decided_at: new Date().toISOString(), decided_by: req.user.id }).eq('id', request.id);
      res.json({ success: true });
    } catch (e: any) {
      console.error("[POST /api/team/join-requests/:id/approve]", e); res.status(e.status || 500).json({ error: e.message }); }
  });

  app.post("/api/team/join-requests/:id/reject", async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { data, error } = await supabaseAdmin
        .from('join_requests')
        .update({ status: 'rejected', decided_at: new Date().toISOString(), decided_by: req.user.id })
        .eq('id', req.params.id).eq('tenant_id', tenantId).eq('status', 'pending')
        .select().single();
      if (error || !data) return res.status(404).json({ error: 'Demande introuvable' });
      res.json({ success: true });
    } catch (e: any) {
      console.error("[POST /api/team/join-requests/:id/reject]", e); res.status(e.status || 500).json({ error: e.message }); }
  });
}
