// Liaison entre les mesures sur plan et le métré des articles (DPGF, CCTP, Estimation). Fonctions pures.
// Une ligne de métré liée garde le poste, la page et la valeur reprise. Le document n'est jamais modifié
// tout seul : on signale l'écart et l'utilisateur actualise. Une ligne retouchée à la main n'est pas écrasée.
import { appliquerMetre, calculerSaisie } from './quantites';
import { forEachLigne, recomputeLot } from '../components/pro/treeOps';
import type { DonneesMetres } from './metresApi';
import type { Ligne, Lot, QuantiteDetail } from '../types/dpgf';

export interface MesurePlan {
  posteId: string;
  pageId: string;
  repere: string;
  poste: string;
  page: string;
  valeur: number;
  unite: string;
  couleur: string;
  lotId: string | null;
}

export type EtatLigne = 'a_jour' | 'perimee' | 'modifiee' | 'disparue';

export const mesuresDesPlans = (donnees: Pick<DonneesMetres, 'pages' | 'postes'>): MesurePlan[] =>
  donnees.postes.flatMap(p => donnees.pages.flatMap(page => (p.parPage[page.id] === undefined ? [] : [{
    posteId: p.id, pageId: page.id, repere: p.repere, poste: p.nom, page: page.nom,
    valeur: p.parPage[page.id], unite: p.unite, couleur: p.couleur, lotId: p.lot_id ?? null,
  }])));

const enSaisie = (n: number) => String(n).replace('.', ',');

export function ligneDeMesure(m: MesurePlan, batimentId?: string): QuantiteDetail {
  return {
    id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    libelle: `${m.repere} ${m.poste}, ${m.page}`.slice(0, 200),
    expression: enSaisie(m.valeur),
    quantite: m.valeur,
    mesure: { posteId: m.posteId, pageId: m.pageId, valeur: m.valeur },
    ...(batimentId ? { batimentId } : {}),
  };
}

export const memeMesure = (d: QuantiteDetail, m: Pick<MesurePlan, 'posteId' | 'pageId'>): boolean =>
  d.mesure?.posteId === m.posteId && d.mesure?.pageId === m.pageId;

/** `null` pour une ligne saisie à la main, sans lien avec un plan. */
export function etatLigne(d: QuantiteDetail, mesures: readonly MesurePlan[]): EtatLigne | null {
  if (!d.mesure) return null;
  const saisie = d.expression === undefined ? { ok: true as const, valeur: d.quantite } : calculerSaisie(d.expression);
  if (!saisie.ok || saisie.valeur !== d.mesure.valeur) return 'modifiee';
  const source = mesures.find(m => memeMesure(d, m));
  if (!source) return 'disparue';
  return source.valeur === d.mesure.valeur ? 'a_jour' : 'perimee';
}

/** Les lignes d'un métré, avec les valeurs périmées remplacées par celles des plans. */
export function actualiserDetails(details: readonly QuantiteDetail[], mesures: readonly MesurePlan[]): QuantiteDetail[] {
  return details.map(d => {
    if (etatLigne(d, mesures) !== 'perimee') return d;
    const { valeur } = mesures.find(m => memeMesure(d, m))!;
    return { ...d, expression: enSaisie(valeur), quantite: valeur, mesure: { ...d.mesure!, valeur } };
  });
}

/**
 * Reporte les mesures changées dans tout le document. `articles` : nombre mis à jour ; `refuses` : ceux dont
 * le métré deviendrait invalide (total négatif), laissés tels quels. Sans changement, `lots` est rendu à l'identique.
 */
export function actualiserDocument(lots: Lot[], mesures: readonly MesurePlan[]): { lots: Lot[]; articles: number; refuses: number } {
  let articles = 0;
  let refuses = 0;
  const majLigne = (l: Ligne): Ligne => {
    const children = l.children?.map(majLigne);
    const base = children && children.some((c, i) => c !== l.children![i]) ? { ...l, children } : l;
    const details = base.quantiteDetails;
    if (!details?.some(d => etatLigne(d, mesures) === 'perimee')) return base;
    const patch = appliquerMetre(base, actualiserDetails(details, mesures), { parBatiment: base.quantitesBatiments !== undefined });
    if (!patch) { refuses += 1; return base; }
    articles += 1;
    return { ...base, ...patch };
  };
  const suivants = lots.map(lot => {
    const chapitres = lot.chapitres.map(c => {
      const lignes = c.lignes.map(majLigne);
      return lignes.some((l, i) => l !== c.lignes[i]) ? { ...c, lignes } : c;
    });
    return chapitres.some((c, i) => c !== lot.chapitres[i]) ? recomputeLot({ ...lot, chapitres }) : lot;
  });
  return { lots: articles ? suivants : lots, articles, refuses };
}

/** Pour chaque poste, les numéros des articles dont le métré en reprend une mesure. */
export function articlesParPoste(lots: Lot[]): Record<string, string[]> {
  const usages: Record<string, string[]> = {};
  forEachLigne(lots as any, (l: Ligne) => {
    for (const posteId of new Set((l.quantiteDetails ?? []).flatMap(d => (d.mesure ? [d.mesure.posteId] : [])))) {
      (usages[posteId] ??= []).push(l.numero || l.designation);
    }
  });
  return usages;
}

const unite = (u: string) => {
  const s = u.trim().toLowerCase().replace(/²/g, '2').replace(/³/g, '3').replace(/\.$/, '');
  return s === 'm' ? 'ml' : s;
};

export const uniteCompatible = (article: string | undefined, poste: string): boolean =>
  !article?.trim() || unite(article) === unite(poste);
