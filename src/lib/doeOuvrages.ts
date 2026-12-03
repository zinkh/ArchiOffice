// ── Ouvrages exécutés extraits des DOE ───────────────────────────────────────
// Logique pure : nettoyage de ce que renvoie le modèle, rapprochement avec la bibliothèque d'ouvrages,
// découpage du texte d'un document par pages. Rien ici ne touche la base ni le modèle.
import { normaliserComposition, type ComposanteDoe } from './doeAtelier';

export type StatutOuvrage = 'propose' | 'valide' | 'rejete';

export interface OuvrageExecute {
  designation: string;
  unite: string;
  quantite: number | null;
  localisation: string;
  marque: string;
  reference: string;
  caracteristiques: string;
  garantie: string;
  source_page: string;
}

export const OUVRAGES_MAX = 200;

const texte = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : typeof v === 'number' ? String(v) : '');

/** Ouvrages du modèle, nettoyés : désignation obligatoire, textes bornés, quantité numérique positive, doublons écartés. */
export function normaliserOuvrages(brut: unknown): OuvrageExecute[] {
  if (!Array.isArray(brut)) return [];
  const vus = new Set<string>();
  const sortie: OuvrageExecute[] = [];
  for (const l of brut) {
    if (!l || typeof l !== 'object') continue;
    const o = l as Record<string, unknown>;
    const designation = texte(o.designation, 300);
    if (!designation) continue;
    const q = typeof o.quantite === 'number' ? o.quantite : parseFloat(String(o.quantite ?? '').replace(',', '.'));
    const cle = `${cleRecherche(designation)}|${texte(o.marque, 80).toLowerCase()}|${texte(o.reference, 80).toLowerCase()}|${texte(o.localisation, 120).toLowerCase()}`;
    if (vus.has(cle)) continue;
    vus.add(cle);
    sortie.push({
      designation, unite: texte(o.unite, 20), quantite: Number.isFinite(q) && q > 0 ? q : null,
      localisation: texte(o.localisation, 200), marque: texte(o.marque, 120), reference: texte(o.reference, 120),
      caracteristiques: texte(o.caracteristiques, 1000), garantie: texte(o.garantie, 200), source_page: texte(o.source_page, 40),
    });
    if (sortie.length >= OUVRAGES_MAX) break;
  }
  return sortie;
}

const MOTS_VIDES = new Set(['les', 'des', 'une', 'pour', 'avec', 'sans', 'dans', 'sur', 'par', 'type', 'ouvrage', 'fourniture', 'pose', 'et']);

/** Désignation ramenée à ses mots utiles : minuscules, sans accents ni ponctuation, mots de 3 lettres et plus. */
export function cleRecherche(s: string): string {
  return jetons(s).join(' ');
}
function jetons(s: string): string[] {
  return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ')
    .split(' ').filter(m => m.length >= 3 && !MOTS_VIDES.has(m));
}

export interface ArticleBibliotheque { id: string; designation: string | null; unite?: string | null }

/** Articles de la bibliothèque qui ressemblent à une désignation (recouvrement des mots utiles), les plus proches d'abord. */
export function rapprocherArticles(designation: string, articles: ArticleBibliotheque[], max = 3, seuil = 0.4): Array<{ id: string; designation: string; score: number }> {
  const a = new Set(jetons(designation));
  if (!a.size) return [];
  const res: Array<{ id: string; designation: string; score: number }> = [];
  for (const art of articles) {
    const b = new Set(jetons(art.designation ?? ''));
    if (!b.size) continue;
    let commun = 0;
    for (const m of a) if (b.has(m)) commun += 1;
    const score = commun / (a.size + b.size - commun);
    if (score >= seuil) res.push({ id: art.id, designation: art.designation ?? '', score: Math.round(score * 100) / 100 });
  }
  return res.sort((x, y) => y.score - x.score).slice(0, max);
}

/** Découpe un texte lu par OCR (« --- page n --- ») ou par pages en liste de pages ; sans repère, une seule page. */
export function decouperPages(texteBrut: string): string[] {
  const morceaux = texteBrut.split(/^--- page (\d+) ---\s*$/m);
  if (morceaux.length < 3) return [texteBrut.trim()];
  const pages: string[] = [];
  for (let i = 1; i < morceaux.length; i += 2) pages[Number(morceaux[i]) - 1] = (morceaux[i + 1] ?? '').trim();
  return Array.from(pages, p => p ?? '');
}

/** Extraits de pages pour un prompt : budget réparti entre les pages, repère « page n » conservé. */
export function extraitsPourPrompt(pages: string[], budget: number): string {
  const part = Math.max(150, Math.floor(budget / Math.max(1, pages.length)));
  return pages.map((p, i) => `--- page ${i + 1} ---\n${p.replace(/\s+\n/g, '\n').trim().slice(0, part)}`).join('\n\n').slice(0, budget);
}

/** Composition proposée par le modèle : lignes nettoyées, avis à analyser, jamais enregistrée d'office. */
export function composerProposition(brut: unknown, nouvelId?: () => string): ComposanteDoe[] {
  const liste = Array.isArray(brut) ? brut : (brut as any)?.composition;
  return normaliserComposition(Array.isArray(liste) ? liste.map((l: any) => ({ ...l, id: undefined, avis: 'pending', commentaire: null })) : [], nouvelId);
}
