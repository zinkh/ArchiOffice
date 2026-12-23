// Corps d'un message sortant (envoi, réponse, brouillon) : toujours en HTML enrichi, avec sa version
// texte. Un appelant qui n'a que du texte (agents, modèles, envois en série) obtient le HTML
// correspondant ; un HTML fourni est gardé tel quel. Tout nouveau chemin d'envoi passe par `corpsMail`.
import { mailHtmlEnTexte, stylerMailHtml, texteMailEnHtml } from '../src/lib/mailTexteHtml';

export interface CorpsMail { text: string; html: string }

const renseigne = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';

export function corpsMail(corps: { text?: unknown; html?: unknown }): CorpsMail {
  if (renseigne(corps.html)) {
    // La lecture d'un message masque ses images distantes (server/mailSanitize.ts) : leur adresse est
    // remise avant de réécrire un brouillon relu.
    const html = corps.html.replace(/<img\b[^>]*\sdata-blocked-src="([^"]*)"[^>]*>/gi, (img, adresse: string) =>
      img.replace(/\sdata-blocked-src="[^"]*"/i, '').replace(/\ssrc="[^"]*"/i, () => ` src="${adresse}"`));
    return { text: renseigne(corps.text) ? corps.text : mailHtmlEnTexte(html), html };
  }
  const text = typeof corps.text === 'string' ? corps.text : '';
  return { text, html: stylerMailHtml(texteMailEnHtml(text)) };
}

/** Pose la réponse au-dessus du message d'origine déjà cité par Outlook (createReply). */
export function reponseAvecCitation(html: string, origine: { contentType?: string; content?: string }): string {
  const cite = origine.content || '';
  if (String(origine.contentType).toLowerCase() === 'text') return `${html}<br>${stylerMailHtml(texteMailEnHtml(cite))}`;
  const balise = /<body\b[^>]*>/i.exec(cite);
  if (!balise) return `${html}${cite}`;
  const fin = balise.index + balise[0].length;
  return `${cite.slice(0, fin)}${html}${cite.slice(fin)}`;
}

/**
 * Corps d'un brouillon de réponse Outlook : la réponse puis la citation posée par createReply. Le paramètre
 * `comment` de Graph est un texte simple, d'où cette écriture en deux temps. Une citation illisible est une
 * erreur : réécrire le corps sans elle l'effacerait.
 */
export async function corpsReponseOutlook(accessToken: string, brouillon: any, html: string): Promise<{ contentType: 'HTML'; content: string }> {
  let origine = brouillon?.body;
  if (typeof origine?.content !== 'string') {
    const resp = await fetch(`https://graph.microsoft.com/v1.0/me/messages/${encodeURIComponent(brouillon.id)}?$select=body`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok || typeof data.body?.content !== 'string') {
      throw new Error(data.error?.message || "Lecture du message d'origine impossible dans Outlook");
    }
    origine = data.body;
  }
  return { contentType: 'HTML', content: reponseAvecCitation(html, origine) };
}
