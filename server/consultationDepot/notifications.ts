// Ce qui part vers le cabinet et vers l'entreprise quand une remise arrive :
// l'accusé de réception par e-mail (preuve de dépôt) et la notification des
// personnes de l'affaire. Meilleur effort partout : une notification ratée ne
// doit jamais faire perdre un dépôt déjà enregistré.
import nodemailer from 'nodemailer';
import { isValidEmail } from '../../src/lib/crDiffusion';
import { construireAccuse, type ParametresAccuse } from '../../src/lib/consultationDepot';
import { notifyUsers } from '../push';
import { listTenantAdminIds } from '../tenantMemberships';
import { echapperHtml } from './accuseAdditif';

/** Envoie l'accusé par le SMTP du cabinet (repli : SMTP de la plateforme). Rend vrai si le message est parti. */
export async function envoyerAccuse(
  supabaseAdmin: any,
  tenantId: string,
  destinataire: string | null | undefined,
  params: ParametresAccuse,
): Promise<boolean> {
  try {
    if (!isValidEmail(destinataire)) return false;
    const { data: settings } = await supabaseAdmin.from('settings').select('*').eq('tenant_id', tenantId).maybeSingle();
    const s: any = settings || {};
    const host = s.smtp_host || process.env.SMTP_HOST;
    const port = s.smtp_port || process.env.SMTP_PORT || '587';
    const user = s.smtp_user || process.env.SMTP_USER;
    const pass = s.smtp_pass || process.env.SMTP_PASS;
    if (!host || !user || !pass) return false;

    const { subject, html } = construireAccuse(params);
    const agence = isValidEmail(s.email) ? String(s.email).trim() : undefined;
    const transporter = nodemailer.createTransport({
      host,
      port: parseInt(String(port), 10),
      secure: String(port) === '465',
      auth: { user, pass },
    });
    await transporter.sendMail({
      from: `"${String(params.cabinet).replace(/["\\\r\n]/g, '')}" <${agence || user}>`,
      to: String(destinataire).trim(),
      replyTo: agence,
      subject,
      html,
    });
    return true;
  } catch (err: any) {
    console.error('[consultation-depot] Accusé de réception non envoyé :', err?.message);
    return false;
  }
}

/** Les membres de l'affaire, et à défaut (ou en plus) les administrateurs du cabinet. */
export async function destinatairesAffaire(supabaseAdmin: any, tenantId: string, projectId: string): Promise<string[]> {
  const ids = new Set<string>();
  try {
    const { data } = await supabaseAdmin
      .from('project_members').select('user_id').eq('tenant_id', tenantId).eq('project_id', projectId);
    (data || []).forEach((m: any) => m.user_id && ids.add(String(m.user_id)));
  } catch { /* meilleur effort */ }
  try {
    (await listTenantAdminIds(supabaseAdmin, tenantId)).forEach(id => ids.add(id));
  } catch { /* meilleur effort */ }
  return [...ids];
}

export async function notifierDepot(
  supabaseAdmin: any,
  tenantId: string,
  projectId: string,
  texte: { titre: string; corps: string },
): Promise<void> {
  const destinataires = await destinatairesAffaire(supabaseAdmin, tenantId, projectId);
  await notifyUsers(supabaseAdmin, tenantId, destinataires, {
    title: texte.titre,
    body: texte.corps,
    url: `/projects/${projectId}?tab=ACT`,
    category: 'Projets',
    tag: `depot-offre-${projectId}`,
  });
}

export interface MailQuestion {
  entreprise: string;
  operation: string;
  objet: string;
  question: string;
  lot?: string | null;
  url: string;
}

/** Texte du mail envoyé au cabinet : tout ce qui vient de l'entreprise est échappé (saisie libre, non fiable). */
export function construireMailQuestion(q: MailQuestion): { subject: string; html: string } {
  const e = echapperHtml;
  const subject = `Question d'une entreprise : ${q.entreprise} (${q.operation})`.replace(/[\r\n]+/g, ' ');
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:#222;line-height:1.5">
<p><strong>${e(q.entreprise)}</strong> a posé une question sur la plateforme de consultation de l'opération <strong>${e(q.operation)}</strong>.</p>
<table style="border-collapse:collapse;margin:12px 0"><tbody>
<tr><td style="padding:2px 12px 2px 0;color:#666">Objet</td><td>${e(q.objet || 'Sans objet')}</td></tr>
${q.lot ? `<tr><td style="padding:2px 12px 2px 0;color:#666">Lot</td><td>${e(q.lot)}</td></tr>` : ''}
</tbody></table>
<blockquote style="margin:0 0 12px 0;padding:8px 12px;border-left:3px solid #999;background:#f5f5f5;white-space:pre-wrap">${e(q.question)}</blockquote>
<p>Répondre depuis l'onglet ACT, rubrique « Questions / Réponses » : <a href="${e(q.url)}">${e(q.url)}</a></p>
<p style="color:#888;font-size:12px">La réponse saisie dans ArchiOffice fait foi ; elle n'est communiquée aux autres entreprises que si vous le choisissez.</p>
</div>`;
  return { subject, html };
}

/** Adresses e-mail des personnes de l'affaire (membres et administrateurs), sans doublon. */
async function emailsAffaire(supabaseAdmin: any, tenantId: string, projectId: string): Promise<string[]> {
  const ids = await destinatairesAffaire(supabaseAdmin, tenantId, projectId);
  if (!ids.length) return [];
  const { data } = await supabaseAdmin.from('profiles').select('id, email').in('id', ids);
  const parId = new Map<string, string>(((data || []) as any[]).map(p => [String(p.id), String(p.email || '').trim()]));
  const out = new Set<string>();
  for (const id of ids) {
    let mail = parId.get(id) || '';
    if (!isValidEmail(mail)) {
      // `profiles.email` peut être vide (compte né d'une connexion Google) : l'adresse existe côté Auth.
      try { mail = String((await supabaseAdmin.auth.admin.getUserById(id))?.data?.user?.email || '').trim(); } catch { mail = ''; }
    }
    if (isValidEmail(mail)) out.add(mail.toLowerCase());
  }
  return [...out];
}

/**
 * Prévient PAR E-MAIL les personnes de l'affaire qu'une entreprise a posé une question. SMTP du cabinet,
 * repli sur celui de la plateforme ; un message par personne. Meilleur effort : ne lève jamais, la question
 * est déjà enregistrée. Rend le nombre de messages partis.
 */
export async function envoyerMailQuestion(supabaseAdmin: any, tenantId: string, projectId: string, q: MailQuestion): Promise<number> {
  try {
    const { data: settings } = await supabaseAdmin.from('settings').select('*').eq('tenant_id', tenantId).maybeSingle();
    const s: any = settings || {};
    const host = s.smtp_host || process.env.SMTP_HOST;
    const port = s.smtp_port || process.env.SMTP_PORT || '587';
    const user = s.smtp_user || process.env.SMTP_USER;
    const pass = s.smtp_pass || process.env.SMTP_PASS;
    if (!host || !user || !pass) { console.warn('[consultation-depot] SMTP non configuré : mail de question non envoyé.'); return 0; }
    const destinataires = await emailsAffaire(supabaseAdmin, tenantId, projectId);
    if (!destinataires.length) return 0;
    const { subject, html } = construireMailQuestion(q);
    const transporter = nodemailer.createTransport({ host, port: parseInt(String(port), 10), secure: String(port) === '465', auth: { user, pass } });
    const from = `"ArchiOffice" <${isValidEmail(s.email) ? String(s.email).trim() : user}>`;
    let partis = 0;
    for (const to of destinataires) {
      try { await transporter.sendMail({ from, to, subject, html }); partis++; }
      catch (err: any) { console.error('[consultation-depot] Mail de question non envoyé :', err?.message); }
    }
    return partis;
  } catch (err: any) {
    console.error('[consultation-depot] Mail de question non envoyé :', err?.message);
    return 0;
  }
}
