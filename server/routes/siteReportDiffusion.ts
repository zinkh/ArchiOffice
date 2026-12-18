// Diffusion d'un compte-rendu de chantier par e-mail : le PDF en pièce jointe,
// et dans le corps de CHAQUE message les seules observations qui concernent le
// destinataire (src/lib/crDiffusion.ts).
//
// Le client envoie le PDF (généré dans le navigateur, avec les photos) et les
// identifiants des contacts cochés. Il n'envoie JAMAIS d'adresse : le serveur
// rejoue la liste des destinataires depuis l'opération (lots, intervenants,
// observations du compte-rendu, intervenants des entreprises) et n'écrit qu'à
// ceux-là, à l'adresse de leur fiche contact ou de leur ligne d'intervenant
// (clé `intervenant:<id>`). Un identifiant étranger à l'opération est ignoré.
//
// L'envoi passe par le SMTP du cabinet, comme les autres envois avec pièce
// jointe (POST /api/send-email) : les comptes Gmail/Outlook connectés n'ont pas
// encore de chemin d'envoi avec pièce jointe. Le compte-rendu ne passe au statut
// « diffusé » que si au moins un message est parti.
import type { Express } from 'express';
import nodemailer from 'nodemailer';
import { sendEmailLimiter } from '../rateLimit';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { handleDocumentUpload } from '../documentUpload';
import { resolveEmailSender } from '../emailSender';
import { hydraterIntervenants } from '../lotIntervenantsRead';
import { hasOwnSmtp, sendViaBestRoute } from '../mailRoute';
import { copiePour, lireCopie } from '../mailCopie';
import { appliquerCartouche, cartoucheAgence } from '../mailCartouche';
import {
  buildDiffusionMail, buildDiffusionRecipients, MAX_DIFFUSION_RECIPIENTS,
  type DiffusionRecipient,
} from '../../src/lib/crDiffusion';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
}

const SMTP_CONNECT_TIMEOUT_MS = 15_000;
/** Le téléversement d'un PDF de plusieurs Mo peut être lent, mais reste sous le délai des passerelles (~60 s). */
const SMTP_SOCKET_TIMEOUT_MS = 40_000;

/** Réponse « en cours » donnée avant le délai des passerelles (~60 s), pour ne jamais finir en 504 muet. */
export const DIFFUSION_RESPONSE_DEADLINE_MS = 45_000;
/** Même quand le téléversement a déjà consommé le budget, on laisse cette fenêtre aux envois rapides avant de répondre « en cours ». */
const MIN_RESPONSE_WINDOW_MS = 2_000;

/** Un compte-rendu avec ses photos reste sous ce poids ; au-delà, la plupart des boîtes refuseraient le message. */
const MAX_PDF_BYTES = 20 * 1024 * 1024;

/** Envois simultanés en mode arrière-plan : assez pour aller vite, peu pour ne pas saturer le SMTP ni la mémoire (le PDF est en mémoire). */
const BACKGROUND_SEND_CONCURRENCY = 3;
/** Un envoi « en cours » plus ancien que cela est considéré comme perdu (redémarrage du serveur) : un nouvel envoi est permis. */
const JOB_STALE_MS = 15 * 60 * 1000;
/** Un envoi terminé reste consultable ce temps, puis est oublié. */
const JOB_KEEP_MS = 30 * 60 * 1000;

/** Avancement d'un envoi en arrière-plan, en mémoire : au pire perdu au redémarrage, le client relit alors le statut du compte-rendu. */
interface DiffusionJob {
  total: number;
  done: number;
  sent: { contact_id: string; name: string; email: string; observations: number }[];
  failed: { contact_id: string; name: string; email: string; error: string }[];
  skipped: { contact_id: string; name: string }[];
  finished: boolean;
  statut: string;
  error?: string;
  startedAt: number;
  updatedAt: number;
}
const diffusionJobs = new Map<string, DiffusionJob>();

/** Exécute `worker` sur chaque élément, `limit` à la fois. Le worker ne doit jamais lever (les envois rapportent leurs échecs). */
async function runPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await worker(item);
    }
  });
  await Promise.all(lanes);
}

const parseContactIds = (raw: unknown): string[] => {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? [...new Set(parsed.filter((v): v is string => typeof v === 'string' && v.length <= 64))] : [];
  } catch {
    return [];
  }
};

const MAX_SUBJECT_CHARS = 300;
const MAX_NOTE_CHARS = 4000;

/** Texte saisi par la personne (objet, remarque) : chaîne tronquée, vide si absente ou d'un autre type. */
const cleanText = (raw: unknown, max: number): string => (typeof raw === 'string' ? raw.slice(0, max).trim() : '');

const safeFilename = (name: unknown, fallback: string): string => {
  const base = typeof name === 'string' ? name.replace(/[\r\n\\/"]/g, '_').trim() : '';
  return (base || fallback).slice(0, 120);
};

export function registerSiteReportDiffusionRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName, logActivity }: RouteDeps) {
  // Avancement d'un envoi lancé avec `background=1` : le client l'interroge pour animer la progression.
  // Les listes détaillées ne sont rendues qu'à la fin.
  app.get("/api/reports/:reportId/diffuse/progress", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const job = diffusionJobs.get(`${tenantId}:${req.params.reportId}`);
      if (!job) return res.json({ found: false });
      const base = { found: true, total: job.total, done: job.done, finished: job.finished, statut: job.statut, age_ms: Date.now() - job.startedAt };
      if (!job.finished) return res.json({ ...base, sent: job.sent.length, failed: job.failed.length });
      return res.json({ ...base, sent: job.sent, failed: job.failed, skipped: job.skipped, error: job.error });
    } catch (error: any) {
      console.error('[GET /api/reports/:reportId/diffuse/progress]', error);
      res.status(500).json({ error: 'Avancement indisponible.' });
    }
  });

  // `startedAt` est pris AVANT le téléversement du PDF : sur une connexion lente il peut durer plusieurs dizaines
  // de secondes, et la passerelle compte son délai depuis le début de la requête, pas depuis la fin de l'envoi du fichier.
  const markStart = (req: any, _res: any, next: any) => { req.diffusionStartedAt = Date.now(); next(); };
  app.post("/api/reports/:reportId/diffuse", sendEmailLimiter, markStart, handleDocumentUpload('file'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { reportId } = req.params;

      const file = req.file;
      if (!file?.buffer?.length) return res.status(400).json({ error: 'Le PDF du compte-rendu est manquant.' });
      if (file.buffer.length > MAX_PDF_BYTES) return res.status(413).json({ error: 'Le PDF dépasse 20 Mo : réduisez le nombre de photos.' });
      if (file.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') return res.status(400).json({ error: 'Le fichier joint n\'est pas un PDF.' });

      const requestedIds = parseContactIds(req.body?.contact_ids);
      if (requestedIds.length === 0) return res.status(400).json({ error: 'Aucun destinataire sélectionné.' });
      const copie = lireCopie(req.body?.cc);
      if ('erreur' in copie) return res.status(400).json({ error: copie.erreur });
      if (requestedIds.length > MAX_DIFFUSION_RECIPIENTS) {
        return res.status(400).json({ error: `Au plus ${MAX_DIFFUSION_RECIPIENTS} destinataires par diffusion.` });
      }

      const { data: report } = await tenantScopedFrom(supabaseAdmin, tenantId, 'site_reports').select('*').eq('id', reportId).maybeSingle();
      if (!report) return res.status(404).json({ error: 'Compte-rendu introuvable.' });
      const projectId = (report as any).project_id;
      const background = ['1', 'true'].includes(String(req.body?.background));
      const jobKey = `${tenantId}:${reportId}`;
      if (background) {
        // Oublie les anciens envois, puis refuse un second lancement tant que le premier tourne : sinon un double clic enverrait en double.
        for (const [key, job] of diffusionJobs) if (job.finished && Date.now() - job.updatedAt > JOB_KEEP_MS) diffusionJobs.delete(key);
        const running = diffusionJobs.get(jobKey);
        if (running && !running.finished && Date.now() - running.updatedAt < JOB_STALE_MS) {
          return res.status(409).json({ error: 'Un envoi de ce compte-rendu est déjà en cours.', code: 'DIFFUSION_RUNNING' });
        }
      }

      const [projectRes, lotsRes, stakeholdersRes, linksRes, settingsRes, profileRes] = await Promise.all([
        tenantScopedFrom(supabaseAdmin, tenantId, 'projects').select('name, project_code, address').eq('id', projectId).maybeSingle(),
        tenantScopedFrom(supabaseAdmin, tenantId, 'project_lots').select('id, project_id, lot_number, lot_title, contact_id').eq('project_id', projectId),
        tenantScopedFrom(supabaseAdmin, tenantId, 'project_stakeholders').select('id, project_id, name, role, contact_id').eq('project_id', projectId),
        supabaseAdmin.from('observation_reports').select('observation_id').eq('report_id', reportId),
        supabaseAdmin.from('settings').select('*').eq('tenant_id', tenantId).maybeSingle(),
        supabaseAdmin.from('profiles').select('mail_signature').eq('id', req.user.id).maybeSingle(),
      ]);
      const project: any = projectRes.data;
      if (!project) return res.status(404).json({ error: 'Opération introuvable.' });
      const lots: any[] = lotsRes.data || [];
      const stakeholders: any[] = stakeholdersRes.data || [];
      const settings: any = settingsRes.data;
      if (!settings) return res.status(500).json({ error: 'Réglages du cabinet introuvables.' });

      const contactIds = [...new Set([...lots, ...stakeholders].map(x => x.contact_id).filter(Boolean))];
      const observationIds = ((linksRes.data || []) as any[]).map(l => l.observation_id);
      // Option « anciennes observations » : celles de l'opération restées non levées et absentes de ce compte-rendu.
      const includePrevious = ['1', 'true'].includes(String(req.body?.include_previous));
      const [contactsRes, observationsRes, previousRes] = await Promise.all([
        contactIds.length
          ? tenantScopedFrom(supabaseAdmin, tenantId, 'contacts').select('id, first_name, last_name, company_name, email, email_work, email_other, email_home').in('id', contactIds)
          : Promise.resolve({ data: [] }),
        observationIds.length
          ? tenantScopedFrom(supabaseAdmin, tenantId, 'observations').select('*').in('id', observationIds)
          : Promise.resolve({ data: [] }),
        includePrevious
          ? tenantScopedFrom(supabaseAdmin, tenantId, 'observations').select('*').eq('project_id', projectId).neq('statut', 'Levée').neq('statut', 'Refusée')
          : Promise.resolve({ data: [] }),
      ]);
      const previousObservations = ((previousRes.data || []) as any[]).filter(o => !observationIds.includes(o.id));
      // Intervenants saisis par entreprise dans l'onglet DET > Entreprises. Une instance non migrée n'a pas la table :
      // la diffusion reste celle des fiches contacts, sans erreur.
      const intervenantsRes = await tenantScopedFrom(supabaseAdmin, tenantId, 'lot_intervenants')
        .select('id, lot_id, entreprise, nom, role, email, contact_id').eq('project_id', projectId);
      // Nom et adresse relus sur la fiche contact de chaque intervenant (une fiche corrigée corrige l'envoi).
      const intervenants: any[] = intervenantsRes.error ? [] : await hydraterIntervenants(supabaseAdmin, tenantId, intervenantsRes.data || []);

      const allowed = buildDiffusionRecipients({
        lots, stakeholders, contacts: (contactsRes.data || []) as any[], observations: (observationsRes.data || []) as any[],
        previousObservations, intervenants,
      });
      const chosen = allowed.filter(r => requestedIds.includes(r.contactId));
      const addressable = chosen.filter(r => r.email);
      const withoutEmail = chosen.filter(r => !r.email);
      if (addressable.length === 0) {
        return res.status(400).json({ error: 'Aucun destinataire sélectionné ne dispose d\'une adresse e-mail valable.' });
      }

      const smtpHost = settings.smtp_host || process.env.SMTP_HOST;
      const smtpPort = settings.smtp_port || process.env.SMTP_PORT || '587';
      const smtpUser = settings.smtp_user || process.env.SMTP_USER;
      const smtpPass = settings.smtp_pass || process.env.SMTP_PASS;
      // Boîte connectée par défaut de la personne (Gmail, Outlook, IMAP avec son SMTP) : essayée en
      // premier, le SMTP du cabinet ne servant que de repli (ou seul chemin quand aucune boîte n'est connectée).
      const { data: defaultAccount } = await tenantScopedFrom(supabaseAdmin, tenantId, 'email_connections')
        .select('*').eq('user_id', req.user.id).eq('is_default', true).maybeSingle();
      const smtpConfigured = !!(smtpHost && smtpUser && smtpPass);
      const ownSmtp = hasOwnSmtp(settings);
      if (!defaultAccount && !smtpConfigured) {
        return res.status(500).json({ error: 'Aucun moyen d\'envoi : connectez votre boîte mail (Gmail, Outlook) dans la messagerie, ou renseignez le serveur SMTP dans les réglages du cabinet.' });
      }
      const transporter = smtpConfigured ? nodemailer.createTransport({
        host: smtpHost,
        port: parseInt(String(smtpPort)),
        secure: String(smtpPort) === '465',
        auth: { user: smtpUser, pass: smtpPass },
        // Délais courts : sans eux, un SMTP injoignable laisse la requête courir jusqu'au délai de la
        // passerelle (504 sans message) au lieu de répondre par une erreur lisible.
        connectionTimeout: SMTP_CONNECT_TIMEOUT_MS,
        greetingTimeout: SMTP_CONNECT_TIMEOUT_MS,
        socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
      }) : null;

      // Même expéditeur que POST /api/send-email : adresse générale de l'agence ou adresse
      // personnelle de la personne dans CE cabinet (server/emailSender.ts).
      const sender = await resolveEmailSender(supabaseAdmin, { tenantId, userId: req.user.id, settings });
      const from = sender.from;
      const replyTo = sender.replyTo || settings.email || req.user.email || undefined;
      const filename = safeFilename(file.originalname, `CR_${(report as any).report_number}.pdf`);
      // Logo et coordonnées de l'agence sous la signature de chaque message.
      const cartouche = cartoucheAgence(settings);
      const ctx = {
        reportNumber: (report as any).report_number,
        reportDate: (report as any).date,
        nextMeeting: (report as any).nextmeeting,
        projectName: project.name,
        projectCode: project.project_code,
        projectAddress: project.address,
        agencyName: settings.agency_name,
        signature: (profileRes.data as any)?.mail_signature,
        // Modèles du cabinet (Réglages > E-mail), puis objet et remarque saisis pour CETTE diffusion.
        subjectTemplate: settings.cr_mail_subject_template,
        bodyTemplate: settings.cr_mail_body_template,
        subject: cleanText(req.body?.subject, MAX_SUBJECT_CHARS),
        note: cleanText(req.body?.note, MAX_NOTE_CHARS),
      };

      const sent: { contact_id: string; name: string; email: string; observations: number }[] = [];
      const failed: { contact_id: string; name: string; email: string; error: string }[] = [];
      // Un message par destinataire : chacun ne voit que SES observations et aucune adresse des
      // autres (un envoi groupé les dévoilerait). Envoyés en parallèle, pour que la durée totale ne
      // dépasse pas le délai de la passerelle quand il y a plusieurs destinataires.
      const send = async (r: DiffusionRecipient) => {
        const mail = appliquerCartouche(buildDiffusionMail(r, ctx), cartouche);
        const attachments = [{ filename, content: file.buffer, contentType: 'application/pdf' }, ...mail.inline];
        try {
          // SMTP propre au cabinet d'abord, sinon la boîte connectée de la personne : jamais l'adresse du SMTP
          // de la plateforme tant qu'une boîte est connectée (server/mailRoute.ts).
          await sendViaBestRoute(
            { supabaseAdmin, transporter, smtpUser, defaultAccount, ownSmtp, from, replyTo },
            { to: r.email, cc: copiePour(copie.cc, r.email), subject: mail.subject, text: mail.text, html: mail.html, attachments },
          );
          sent.push({ contact_id: r.contactId, name: r.name, email: r.email, observations: r.observations.length + r.previousObservations.length });
        } catch (err: any) {
          console.error('[POST /api/reports/:reportId/diffuse] envoi impossible', r.contactId, err?.message);
          failed.push({ contact_id: r.contactId, name: r.name, email: r.email, error: err?.message || 'Envoi impossible' });
        }
      };
      // Statut et journal : exécutés une seule fois, que la réponse soit déjà partie ou non.
      const finalize = async (): Promise<string> => {
        let statut = (report as any).statut;
        if (sent.length > 0) {
          const { error: updateError } = await tenantScopedFrom(supabaseAdmin, tenantId, 'site_reports').update({ statut: 'diffuse' }).eq('id', reportId);
          if (updateError) console.error('[POST /api/reports/:reportId/diffuse] statut non enregistré', updateError);
          else statut = 'diffuse';
          const userName = await getUserName(tenantId, req.user.id, req.user.email);
          logActivity(tenantId, req.user.id, userName, `Diffusion du compte rendu n° ${(report as any).report_number} à ${sent.map(s => s.name).join(', ')}`, project.name, projectId, 'project', 'Chantier');
        }
        return statut;
      };

      const skipped = withoutEmail.map(r => ({ contact_id: r.contactId, name: r.name }));
      if (background) {
        // Réponse immédiate : les envois se poursuivent sur le serveur, le client suit l'avancement
        // (GET .../diffuse/progress) et la personne continue de travailler pendant ce temps.
        const now = Date.now();
        const job: DiffusionJob = { total: addressable.length, done: 0, sent, failed, skipped, finished: false, statut: (report as any).statut, startedAt: now, updatedAt: now };
        diffusionJobs.set(jobKey, job);
        void runPool(addressable, BACKGROUND_SEND_CONCURRENCY, async (r) => {
          await send(r);
          job.done += 1;
          job.updatedAt = Date.now();
        })
          .then(finalize)
          .then(statut => { job.statut = statut; })
          .catch(err => {
            console.error('[POST /api/reports/:reportId/diffuse] finalisation', err);
            job.error = 'Le statut du compte-rendu n\'a pas pu être mis à jour.';
          })
          .finally(() => { job.finished = true; job.updatedAt = Date.now(); });
        return res.status(202).json({ pending: true, background: true, total: addressable.length, skipped });
      }
      const allDone = Promise.all(addressable.map(send)).then(finalize);
      // Au-delà de DIFFUSION_RESPONSE_DEADLINE_MS, on répond « en cours » avant que la passerelle
      // ne coupe (504 sans corps) : les envois se poursuivent et le statut passe à « diffusé » à
      // leur terme. Le client relit alors le compte-rendu (voir sendDiffusion).
      let timer: NodeJS.Timeout | undefined;
      // Délai restant sur le budget total de la requête (téléversement et lectures déjà écoulés compris).
      const elapsed = Date.now() - (req.diffusionStartedAt ?? Date.now());
      const remaining = Math.max(MIN_RESPONSE_WINDOW_MS, DIFFUSION_RESPONSE_DEADLINE_MS - elapsed);
      const deadline = new Promise<'deadline'>(resolve => { timer = setTimeout(() => resolve('deadline'), remaining); });
      const outcome = await Promise.race([allDone, deadline]);
      clearTimeout(timer);
      if (outcome === 'deadline') {
        allDone.catch(err => console.error('[POST /api/reports/:reportId/diffuse] finalisation', err));
        return res.status(202).json({ pending: true, sent: [], failed: [], skipped, statut: (report as any).statut });
      }
      const statut = outcome;
      if (sent.length === 0) {
        return res.status(502).json({ error: `Aucun message n'a pu être envoyé : ${failed[0]?.error || 'envoi impossible'}`, sent, failed, skipped, statut });
      }
      res.json({ success: true, sent, failed, skipped, statut });
    } catch (error: any) {
      console.error('[POST /api/reports/:reportId/diffuse]', error);
      res.status(500).json({ error: 'La diffusion a échoué.' });
    }
  });
}
