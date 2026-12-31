// Contrôle des normes citées dans un CCTP. Sans IA : les NF DTU sont comparés à la liste officielle (table
// ref_dtu, BNTEC, janvier 2026). Les autres textes (NF EN, arrêtés, Eurocodes) n'ont pas de liste ici : ils
// sont relevés pour relecture, jamais déclarés corrects.
import type { DPGF, Ligne } from '../types/dpgf';
import type { ProIssue } from './proValidation';

export interface DtuOfficiel { code: string; numero: string; titre: string }
export interface NormeCitee { libelle: string; titre: string; postes: string[] }
export interface ControleNormes { issues: ProIssue[]; dtu: NormeCitee[]; autres: NormeCitee[] }

const E = '[\\s\\u00a0\\u202f]';
const DTU = new RegExp(`\\bDTU${E}*(?:n[°o]${E}*)?(\\d{1,3}(?:\\.\\d+)*)(?!\\d)((?:${E}*(?:,|;|/|et|ou)${E}*\\d{2}\\.\\d{1,3}(?![\\d.]*\\d)(?!${E}*(?:mm|cm|ml|m²|m³|m|kg|kN|kW|W|°|%|€)))*)`, 'giu');
const AUTRE = new RegExp(`\\b(?:NF${E}+(?:EN(?:${E}+ISO)?|ISO|C|P|S|D|X)${E}?\\d[\\d.\\-/]*|(?<!NF${E})EN(?:${E}+ISO)?${E}?\\d{3,}[\\d.\\-/]*|Eurocode${E}?\\d|(?:arrêté|décret)${E}+du${E}+\\d{1,2}(?:er)?${E}+\\p{L}+${E}+\\d{4})`, 'giu');

/** « NF DTU 20.1, 26.1 et 21 » : seuls les numéros à point sont suivis dans une énumération, « 21 » serait trop ambigu. */
export function citations(texte: string | undefined): { dtu: string[]; autres: string[] } {
  const t = (texte ?? '').replace(/\[\/?\w+\]/g, '');
  const dtu = [...t.matchAll(DTU)].flatMap(m => [m[1], ...(m[2].match(/\d{2}\.\d{1,3}/g) ?? [])]);
  const autres = [...t.matchAll(AUTRE)].map(m => m[0].replace(/[\s\u00a0\u202f]+/g, ' ').replace(/[.\-/]+$/, ''));
  return { dtu: [...new Set(dtu)], autres: [...new Set(autres)] };
}

/** Lit les textes des lots, des chapitres et des articles. `officiels` vide : aucun DTU n'est jugé. */
export function controlerNormes(doc: DPGF, officiels: DtuOfficiel[]): ControleNormes {
  const parNumero = new Map<string, DtuOfficiel>();
  for (const d of officiels) if (!parNumero.has(d.numero) || d.code.startsWith('NF')) parNumero.set(d.numero, d);
  const issues: ProIssue[] = [];
  const dtu = new Map<string, NormeCitee>(), autres = new Map<string, NormeCitee>();
  const noter = (m: Map<string, NormeCitee>, cle: string, libelle: string, titre: string, poste: string) => {
    const n = m.get(cle) ?? { libelle, titre, postes: [] };
    if (!n.postes.includes(poste)) n.postes.push(poste);
    m.set(cle, n);
  };
  const lire = (id: string, nom: string, texte?: string) => {
    const c = citations(texte);
    for (const numero of c.dtu) {
      const officiel = parNumero.get(numero);
      if (officiel || !officiels.length) noter(dtu, numero, officiel?.code ?? `DTU ${numero}`, officiel?.titre ?? '', id);
      else issues.push({ severity: 'warning', code: 'dtu_inconnu', articleId: id, detail: numero, message: `${nom} : le DTU ${numero} est absent de la liste officielle de janvier 2026 (inexistant, remplacé ou mal numéroté).` });
    }
    for (const a of c.autres) noter(autres, a.toLowerCase(), a, '', id);
  };
  const articles = (lignes: Ligne[]) => lignes.forEach(l => {
    lire(l.id, `${l.numero} ${l.designation}`.trim(), `${l.designation ?? ''}\n${l.cctpDescription ?? ''}`);
    if (l.children?.length) articles(l.children);
  });
  for (const lot of doc.lots) {
    lire(lot.id, `${lot.numero} ${lot.titre}`.trim(), (lot as { cctpDescription?: string }).cctpDescription);
    for (const chap of lot.chapitres ?? []) {
      lire(chap.id, `${chap.numero} ${chap.titre}`.trim(), chap.cctpDescription);
      articles(chap.lignes ?? []);
    }
  }
  const tri = (m: Map<string, NormeCitee>) => [...m.values()].sort((a, b) => a.libelle.localeCompare(b.libelle, 'fr', { numeric: true }));
  return { issues, dtu: tri(dtu), autres: tri(autres) };
}

/** Consigne donnée au rédacteur IA. Vide si l'instance n'a pas la liste. */
export function consigneDtu(officiels: DtuOfficiel[]): string {
  if (!officiels.length) return '';
  return `\n\nListe officielle des DTU en vigueur. Ne cite AUCUN autre numéro de DTU, et seulement pour un ouvrage que son titre concerne. Si aucun ne convient, écris « [référence à confirmer] » :\n${officiels.map(d => `- ${d.code} : ${d.titre}`).join('\n')}`;
}
