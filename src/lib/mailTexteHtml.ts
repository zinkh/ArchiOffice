// ── Texte d'un mail en HTML ──────────────────────────────────────────────────
// Un message composé en texte part aussi en HTML. Les adresses web y deviennent de vrais liens : plusieurs
// messageries (Outlook, webmails) n'activent pas une adresse simplement écrite dans un mail HTML, et l'entreprise
// ne voyait alors aucun lien à ouvrir (lien personnel de dépôt des offres). Partagé navigateur et serveur.

const echapper = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const ADRESSE = /https?:\/\/[^\s<>"«»]+/gi;
/** Ponctuation de fin de phrase collée à l'adresse : elle n'en fait pas partie. */
const PONCTUATION_FINALE = /[.,;:!?)\]'’]+$/;

function lien(adresse: string): string {
  const fin = PONCTUATION_FINALE.exec(adresse)?.[0] ?? '';
  const url = echapper(adresse.slice(0, adresse.length - fin.length));
  return `<a href="${url}" style="color:#206bc4;text-decoration:underline">${url}</a>${echapper(fin)}`;
}

/** Texte brut en un paragraphe HTML : contenu échappé, retours à la ligne gardés, adresses web cliquables. */
export function texteMailEnHtml(texte: string): string {
  let html = '';
  let position = 0;
  for (const m of texte.matchAll(ADRESSE)) {
    html += echapper(texte.slice(position, m.index)) + lien(m[0]);
    position = m.index! + m[0].length;
  }
  html += echapper(texte.slice(position));
  return `<p>${html.replace(/\r?\n/g, '<br>')}</p>`;
}
