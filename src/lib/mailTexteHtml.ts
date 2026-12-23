// ── Corps d'un mail : texte et HTML ──────────────────────────────────────────
// Tout message et tout brouillon part en HTML enrichi, avec sa version texte. Partagé navigateur et serveur,
// sans DOM :
//   - `texteMailEnHtml` : texte (saisi, modèle, ou rédigé par un agent) en HTML : paragraphes, listes, titres,
//     gras, italique, citations, liens cliquables. Tout le reste est échappé ;
//   - `stylerMailHtml`  : pose les styles en ligne avant l'envoi (les messageries ignorent les feuilles de style) ;
//   - `mailHtmlEnTexte` : version texte d'un corps HTML.
// Une ligne vide est un paragraphe vide et un paragraphe n'a pas de marge : le message reçu a exactement les
// interlignes saisis.

const echapper = (v: string): string =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const COULEUR_LIEN = '#206bc4';
/** Lien écrit [texte](https://…), ou adresse web écrite telle quelle. */
const LIENS = /\[([^\]\n]+)\]\((https?:\/\/[^\s()<>"]+)\)|https?:\/\/[^\s<>"«»]+/gi;
/** Ponctuation de fin de phrase collée à l'adresse : elle n'en fait pas partie. */
const PONCTUATION_FINALE = /[.,;:!?)\]'’*]+$/;

const lien = (url: string, libelle: string): string =>
  `<a href="${echapper(url)}" style="color:${COULEUR_LIEN};text-decoration:underline">${echapper(libelle)}</a>`;

/** Une ligne : liens, gras (**x**) et italique (*x*). Les liens sont mis de côté pour que leur adresse reste intacte. */
function enLigne(ligne: string): string {
  const liens: string[] = [];
  const garder = (html: string) => `\u0000${liens.push(html) - 1}\u0000`;
  const texte = ligne.replace(/\u0000/g, '').replace(LIENS, (tout, libelle?: string, url?: string) => {
    if (libelle && url) return garder(lien(url, libelle.replace(/\*\*/g, '')));
    const fin = PONCTUATION_FINALE.exec(tout)?.[0] ?? '';
    const adresse = tout.slice(0, tout.length - fin.length);
    return garder(lien(adresse, adresse)) + fin;
  });
  return echapper(texte)
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[\s(>])\*(?=[^\s*])([^*]+?)(?<=\S)\*(?=$|[\s.,;:!?)<])/g, '$1<em>$2</em>')
    .replace(/\u0000(\d+)\u0000/g, (_m, i) => liens[Number(i)]);
}

const TITRE = /^(#{1,4})\s+(\S.*)$/;
const PUCE = /^\s*[-*•]\s+(\S.*)$/;
const NUMERO = /^\s*(\d{1,2})[.)]\s+(\S.*)$/;
const CITATION = /^>\s?(.*)$/;

/** Texte en HTML enrichi, sans mise en page (l'éditeur le reprend tel quel ; `stylerMailHtml` avant l'envoi). */
export function texteMailEnHtml(texte: string): string {
  const lignes = String(texte ?? '').replace(/\r\n?/g, '\n').replace(/\s+$/, '').split('\n');
  const blocs: string[] = [];
  let i = 0;
  /** Lignes consécutives qui répondent au motif, sans le marqueur. */
  const suite = (motif: RegExp, groupe: number): string[] => {
    const prises: string[] = [];
    for (let m = motif.exec(lignes[i] ?? ''); m && i < lignes.length; m = motif.exec(lignes[i] ?? '')) {
      prises.push(m[groupe]);
      i += 1;
    }
    return prises;
  };
  const liste = (balise: string, ouverture: string, items: string[]) =>
    blocs.push(`<${ouverture}>${items.map(x => `<li><p>${enLigne(x.trimEnd())}</p></li>`).join('')}</${balise}>`);

  while (i < lignes.length) {
    const ligne = lignes[i];
    if (!ligne.trim()) { blocs.push('<p></p>'); i += 1; continue; }
    const titre = TITRE.exec(ligne);
    if (titre) {
      const h = titre[1].length >= 3 ? 'h3' : 'h2';
      blocs.push(`<${h}>${enLigne(titre[2].trimEnd())}</${h}>`);
      i += 1;
      continue;
    }
    if (CITATION.test(ligne)) { blocs.push(`<blockquote>${texteMailEnHtml(suite(CITATION, 1).join('\n'))}</blockquote>`); continue; }
    if (PUCE.test(ligne)) { liste('ul', 'ul', suite(PUCE, 1)); continue; }
    const numero = NUMERO.exec(ligne);
    if (numero) {
      const debut = Number(numero[1]);
      liste('ol', debut === 1 ? 'ol' : `ol start="${debut}"`, suite(NUMERO, 2));
      continue;
    }
    const para: string[] = [];
    while (i < lignes.length && lignes[i].trim() && ![TITRE, CITATION, PUCE, NUMERO].some(m => m.test(lignes[i]))) {
      para.push(enLigne(lignes[i].trimEnd()));
      i += 1;
    }
    blocs.push(`<p>${para.join('<br>')}</p>`);
  }
  return blocs.join('');
}

const OUVERTURE = '<div class="mail-corps" style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1a1a1a">';
const STYLES: Record<string, string> = {
  p: 'margin:0',
  h2: 'margin:12px 0 4px;font-size:18px;line-height:1.3;font-weight:bold',
  h3: 'margin:10px 0 4px;font-size:16px;line-height:1.3;font-weight:bold',
  ul: 'margin:4px 0;padding-left:24px',
  ol: 'margin:4px 0;padding-left:24px',
  li: 'margin:0',
  blockquote: 'margin:8px 0;padding-left:12px;border-left:2px solid #c8c8c8;color:#555555',
  hr: 'border:0;border-top:1px solid #c8c8c8;margin:12px 0',
  a: `color:${COULEUR_LIEN};text-decoration:underline`,
};

/** Styles en ligne et police du message. Une balise qui porte déjà un style le garde ; sans effet sur un corps déjà mis en page. */
export function stylerMailHtml(html: string): string {
  if (html.includes('class="mail-corps"')) return html;
  const corps = html
    .replace(/<p([^>]*)>\s*<\/p>/gi, '<p$1><br></p>')
    .replace(/<(p|h2|h3|ul|ol|li|blockquote|hr|a)(\s[^>]*)?>/gi, (tout, balise: string, attributs = '') =>
      /\sstyle\s*=/i.test(attributs) ? tout : `<${balise}${attributs} style="${STYLES[balise.toLowerCase()]}">`);
  return `${OUVERTURE}${corps}</div>`;
}

const ENTITES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decoder = (v: string): string =>
  v.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (tout, dec, hex, nom) => {
    if (nom) return ENTITES[nom.toLowerCase()] ?? tout;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });

/** Texte d'un corps HTML, avant décodage des entités. */
function versTexte(html: string): string {
  let h = html;
  // Citations, de la plus profonde à la plus externe.
  const citation = /<blockquote[^>]*>((?:(?!<blockquote)[\s\S])*?)<\/blockquote>/i;
  for (let m = citation.exec(h); m; m = citation.exec(h)) {
    const lignes = versTexte(m[1]).replace(/^\n+|\s+$/g, '').split('\n').map(l => `&gt; ${l}`.trimEnd());
    h = `${h.slice(0, m.index)}<div>${lignes.join('<br>')}</div>${h.slice(m.index + m[0].length)}`;
  }
  return h
    .replace(/<ol([^>]*)>([\s\S]*?)<\/ol>/gi, (_m, attributs: string, contenu: string) => {
      let n = Number(/start="?(\d+)/i.exec(attributs)?.[1] ?? 1);
      return contenu.replace(/<li[^>]*>/gi, () => `<li>${n++}. `);
    })
    .replace(/<li>(\d+\. )/gi, '$1')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<a\s[^>]*?href="(https?:[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_m, url: string, libelle: string) => {
      const nu = libelle.replace(/<[^>]+>/g, '').trim();
      return !nu || nu === url || `${nu}/` === url || url.replace(/^https?:\/\//, '').replace(/\/$/, '') === nu ? nu || url : `${nu} (${url})`;
    })
    .replace(/<\/p>\s*<\/li>/gi, '</p>')
    .replace(/<br\s*\/?>\s*<\/(p|div|h[1-6])>/gi, '</$1>')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<\/t[dh]>/gi, ' ')
    .replace(/<[^>]+>/g, '');
}

export function mailHtmlEnTexte(html: string | null | undefined): string {
  if (!html) return '';
  const nettoye = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/[ \t\r\n]+/g, ' ');
  return decoder(versTexte(nettoye))
    .split('\n').map(l => l.replace(/[ \t\u00a0]+/g, ' ').trim()).join('\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .replace(/^\n+/, '')
    .trimEnd();
}
