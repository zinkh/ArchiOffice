// Cartouche de l'agence posé sous la signature des envois groupés (DCE, convocations, diffusion
// des comptes-rendus et des réserves) : logo et coordonnées tirés des réglages du cabinet
// (Réglages > Agence). Rien n'est écrit en dur : un champ vide n'apparaît pas, et sans nom
// d'agence ni logo il n'y a pas de cartouche.
//
// Le logo est enregistré en data URL dans `settings.logo_url` : il part en pièce jointe
// « inline » (cid), seul format que Gmail et Outlook affichent ; une URL https est citée telle quelle.

export const CARTOUCHE_CID = 'cartouche-agence-logo';
const LOGO_MAX_OCTETS = 500 * 1024;

export interface PieceInline { filename: string; content: Buffer; contentType: string; cid: string }
export interface Cartouche { html: string; text: string; inline: PieceInline[] }

const echapper = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const net = (v: unknown): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '');

function logoDepuisReglage(brut: unknown): { src: string; inline?: PieceInline } | null {
  const v = typeof brut === 'string' ? brut.trim() : '';
  const m = v.match(/^data:(image\/(?:png|jpeg|jpg|gif|webp));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (m) {
    const content = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
    if (!content.length || content.length > LOGO_MAX_OCTETS) return null;
    const type = m[1].toLowerCase().replace('jpg', 'jpeg');
    const ext = type.split('/')[1] === 'jpeg' ? 'jpg' : type.split('/')[1];
    return { src: `cid:${CARTOUCHE_CID}`, inline: { filename: `logo.${ext}`, content, contentType: type, cid: CARTOUCHE_CID } };
  }
  if (/^https:\/\/[^\s"'<>]+$/i.test(v)) return { src: v };
  return null;
}

/** Cartouche du cabinet d'après sa ligne `settings` (colonnes snake_case), ou null s'il n'y a rien à montrer. */
export function cartoucheAgence(settings: any): Cartouche | null {
  if (!settings) return null;
  const nom = net(settings.agency_name);
  const logo = logoDepuisReglage(settings.logo_url);
  if (!nom && !logo) return null;
  const adresse = net(settings.address);
  const contact = [net(settings.phone) && `Tél : ${net(settings.phone)}`, net(settings.email) && `Mail : ${net(settings.email)}`].filter(Boolean).join(' - ');
  const legal = [
    net(settings.siret) && `SIRET ${net(settings.siret)}`,
    net(settings.oa_number) && `OA : ${net(settings.oa_number)}`,
    net(settings.vat_number) && `TVA : ${net(settings.vat_number)}`,
  ].filter(Boolean).join(' - ');
  const lignes = [adresse, contact, legal].filter(Boolean);

  const texte = [nom, ...lignes].filter(Boolean).join('\n');
  const cellLogo = logo
    ? `<td style="padding:0 12px 0 0;vertical-align:middle"><img src="${echapper(logo.src)}" alt="${echapper(nom || 'Logo')}" height="56" style="height:56px;max-width:160px;display:block;border:0"></td>`
    : '';
  const cellTexte = `<td style="padding:0 0 0 12px;vertical-align:middle;border-left:1px solid #bdbdbd;font-family:Arial,Helvetica,sans-serif;font-size:11px;line-height:1.45;color:#555555">`
    + (nom ? `<div style="font-size:12px;font-weight:bold;color:#222222">${echapper(nom)}</div>` : '')
    + lignes.map(l => `<div>${echapper(l)}</div>`).join('')
    + '</td>';
  const html = `<table role="presentation" cellpadding="0" cellspacing="0" border="0" class="cartouche-agence" style="margin-top:16px;border-collapse:collapse"><tr>${cellLogo}${cellTexte}</tr></table>`;
  return { html, text: texte, inline: logo?.inline ? [logo.inline] : [] };
}

const texteEnHtml = (t: string): string => `<p>${echapper(t).replace(/\r?\n/g, '<br>')}</p>`;

/**
 * Ajoute le cartouche à un message : sous le texte, et sous le HTML (créé depuis le texte quand
 * l'appelant n'en fournit pas, pour que le logo s'affiche). Ne l'ajoute pas deux fois.
 */
export function appliquerCartouche<T extends { text?: string; html?: string }>(mail: T, cartouche: Cartouche | null): T & { html?: string; inline: PieceInline[] } {
  if (!cartouche) return { ...mail, inline: [] };
  const html = mail.html ?? (typeof mail.text === 'string' ? texteEnHtml(mail.text) : '');
  if (html.includes('class="cartouche-agence"')) return { ...mail, inline: [] };
  return {
    ...mail,
    text: typeof mail.text === 'string' && cartouche.text ? `${mail.text.replace(/\s+$/, '')}\n\n--\n${cartouche.text}` : mail.text,
    html: `${html}${cartouche.html}`,
    inline: cartouche.inline,
  };
}

/** Lit la demande de cartouche d'un corps de requête (JSON ou multipart). */
export const cartoucheDemande = (v: unknown): boolean => v === true || v === '1' || v === 'true';

/** Cartouche du cabinet `tenantId`, lu dans ses réglages ; null en cas d'échec de lecture (le message part sans). */
export async function chargerCartouche(supabaseAdmin: any, tenantId: string): Promise<Cartouche | null> {
  const { data, error } = await supabaseAdmin.from('settings')
    .select('agency_name, address, phone, email, siret, oa_number, vat_number, logo_url').eq('tenant_id', tenantId).maybeSingle();
  if (error) { console.warn('[mailCartouche] réglages illisibles', error.message); return null; }
  return cartoucheAgence(data);
}
