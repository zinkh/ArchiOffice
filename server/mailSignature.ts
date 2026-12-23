// Signature personnelle (profiles.mail_signature, Réglages → Mon profil) ajoutée
// aux e-mails partis de POST /api/send-email : factures, propositions, appels
// d'offres, etc. Le compositeur de messages (MailComposeModal) pose déjà la
// signature dans le corps : on ne la double jamais si elle y figure.

import { signatureParDefaut } from '../src/lib/mailSignatureCabinet';
import { mailHtmlEnTexte } from '../src/lib/mailTexteHtml';

const escapeHtml = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const normalize = (v: string): string => v.replace(/\r\n/g, '\n').trim();

/** Texte comparable quelle que soit la mise en page (sauts de ligne, paragraphes, espaces). */
const aPlat = (v: string): string => v.replace(/\s+/g, ' ').trim();

const signatureToHtml = (signature: string): string => escapeHtml(signature).replace(/\n/g, '<br>');

export interface MailBody { text?: string; html?: string }

export function applyMailSignature(body: MailBody, rawSignature: unknown): MailBody {
  const signature = typeof rawSignature === 'string' ? normalize(rawSignature) : '';
  if (!signature) return body;
  const out: MailBody = { ...body };
  if (typeof body.text === 'string' && !normalize(body.text).includes(signature)) {
    out.text = `${body.text.replace(/\s+$/, '')}\n\n${signature}`;
  }
  if (typeof body.html === 'string' && !aPlat(mailHtmlEnTexte(body.html)).includes(aPlat(signature))) {
    out.html = `${body.html}<br><br><div class="mail-signature">${signatureToHtml(signature)}</div>`;
  }
  return out;
}

/**
 * Signature de l'expéditeur dans un cabinet : sa signature personnelle, sinon celle du
 * cabinet composée depuis ses réglages (nom, agence, adresse, contact). Chaîne vide si
 * rien n'est renseigné. Même règle que POST /api/send-email et le compositeur.
 */
export async function resolveSenderSignature(db: any, tenantId: string, userId: string): Promise<string> {
  const { data: profile } = await db.from('profiles').select('mail_signature, name').eq('id', userId).maybeSingle();
  const personal = typeof profile?.mail_signature === 'string' ? profile.mail_signature.trim() : '';
  if (personal) return personal;
  const { data: identite } = await db.from('settings')
    .select('agency_name, address, phone, email, architect_name').eq('tenant_id', tenantId).maybeSingle();
  return signatureParDefaut({
    nom: identite?.architect_name || profile?.name,
    agencyName: identite?.agency_name, address: identite?.address,
    phone: identite?.phone, email: identite?.email,
  });
}

/**
 * Retire d'un corps rédigé par un agent la signature qu'il s'est donnée (« Sophie,
 * Coordinateur de missions, Cabinet ... ») : la vraie signature est celle de
 * l'expéditeur, ajoutée à l'envoi. Seul un bloc final qui commence par le nom de
 * l'agent, dans les six dernières lignes, est retiré ; la formule de politesse reste.
 */
export function stripAgentSignature(body: string | null | undefined, agentName: string | null | undefined): string {
  const text = String(body ?? '');
  const name = String(agentName ?? '').trim().toLowerCase();
  if (!text || !name) return text;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let last = lines.length - 1;
  while (last >= 0 && !lines[last].trim()) last -= 1;
  for (let i = last; i >= Math.max(0, last - 5); i -= 1) {
    const line = lines[i].trim().toLowerCase().replace(/[,.;]+$/, '');
    if (line === name || line.startsWith(name + ',') || line.startsWith(name + ' -') || line.startsWith(name + ' (')) {
      return lines.slice(0, i).join('\n').replace(/\s+$/, '');
    }
  }
  return text;
}
