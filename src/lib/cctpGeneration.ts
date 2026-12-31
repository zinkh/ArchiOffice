// Conversion de la proposition renvoyée par POST /api/projects/:id/cctp/generate
// (server/routes/cctpGeneration.ts) en lots de l'arbre DPGF/CCTP. Pure, pour
// être testée sans l'éditeur : numérotation, articles marqués « CCTP et
// DPGF » (quantité et prix à 0, à chiffrer ensuite), provenance IA posée.
import type { Chapitre, Ligne, Lot } from '../types/dpgf';

export type CctpGenerationEngine = 'llm' | 'nomic';

export interface GeneratedArticle { designation: string; unite: string; localisation: string; description: string }
export interface GeneratedChapitre { titre: string; description: string; articles: GeneratedArticle[] }
export interface GeneratedLot { titre: string; description: string; chapitres: GeneratedChapitre[] }

export function lotsDepuisGeneration(
  generated: GeneratedLot[],
  lotsExistants: number,
  engine: CctpGenerationEngine,
  uid: () => string,
): Lot[] {
  return generated.map((g, li) => {
    const numeroLot = String(lotsExistants + li + 1).padStart(2, '0');
    const chapitres: Chapitre[] = g.chapitres.map((c, ci) => {
      const numeroChap = `${numeroLot}.${ci + 1}`;
      const lignes: Ligne[] = c.articles.map((a, ai) => ({
        id: uid(),
        numero: `${numeroChap}.${ai + 1}`,
        designation: a.designation,
        unite: a.unite || '',
        quantite: 0,
        prixUnitaire: 0,
        prixTotal: 0,
        type: 'ouvrage',
        cctpOnly: false,
        cctpDescription: a.description,
        ...(a.localisation ? { localisation: a.localisation } : {}),
        genereParIa: engine,
        children: [],
      }));
      return { id: uid(), numero: numeroChap, titre: c.titre, lignes, cctpOnly: false, cctpDescription: c.description };
    });
    const lot: Lot & { cctpDescription?: string } = {
      id: uid(),
      numero: numeroLot,
      titre: g.titre,
      chapitres,
      sousTotal: 0,
      cctpDescription: g.description,
    };
    return lot;
  });
}

/** Lot déjà présent dans le document, annoncé au modèle pour qu'il en reprenne les intitulés. */
export interface LotExistant { titre: string; articles: string[] }

const cle = (s: string) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/^\s*lot\s+(n°\s*)?[\w.]+\s*[-:.·]?\s+/, '').replace(/[’']/g, ' ').replace(/\s+/g, ' ').trim();
const feuilles = (lignes: Ligne[]): Ligne[] => lignes.flatMap(l => (l.children?.length ? feuilles(l.children) : [l]));
const vide = (s?: string) => !(s ?? '').trim();

export const lotsExistants = (lots: Lot[]): LotExistant[] => lots.map(l => ({
  titre: l.titre, articles: (l.chapitres ?? []).flatMap(c => feuilles(c.lignes ?? [])).filter(a => a.type === 'ouvrage' && vide(a.cctpDescription)).map(a => a.designation),
}));

/**
 * Range une proposition dans le document. Un lot de même intitulé est complété au lieu d'être créé une seconde
 * fois : un article déjà présent (repris de l'avant-métré par exemple) reçoit le texte s'il n'en a pas, et garde
 * quantité et prix. Un texte déjà écrit, ou un article en cours d'édition, n'est jamais touché.
 */
export function fusionnerGeneration(existants: Lot[], generated: GeneratedLot[], engine: CctpGenerationEngine, uid: () => string): { lots: Lot[]; touches: string[] } {
  const lots: Lot[] = structuredClone(existants);
  const touches: string[] = [];
  for (const g of generated) {
    const lot = lots.find(l => cle(l.titre) === cle(g.titre)) as (Lot & { cctpDescription?: string }) | undefined;
    if (!lot) {
      const [nouveau] = lotsDepuisGeneration([g], lots.length, engine, uid);
      lots.push(nouveau); touches.push(nouveau.id);
      continue;
    }
    touches.push(lot.id);
    lot.chapitres ??= [];
    if (vide(lot.cctpDescription)) lot.cctpDescription = g.description;
    const presents = lot.chapitres.flatMap(c => feuilles(c.lignes ?? []));
    const servis = new Set<string>();
    for (const c of g.chapitres) {
      const nouveaux: GeneratedArticle[] = [];
      for (const a of c.articles) {
        const memes = presents.filter(l => cle(l.designation) === cle(a.designation));
        if (!memes.length) { nouveaux.push(a); continue; }
        const cible = memes.find(l => !servis.has(l.id) && vide(l.cctpDescription) && l.marqueur?.statut !== 'en_cours');
        if (!cible) continue;
        servis.add(cible.id);
        cible.cctpDescription = a.description;
        cible.genereParIa = engine;
        if (vide(cible.unite)) cible.unite = a.unite;
        if (vide(cible.localisation) && a.localisation) cible.localisation = a.localisation;
      }
      const chapitre = lot.chapitres.find(x => cle(x.titre) === cle(c.titre) && !(x.cctpOnly && nouveaux.length));
      if (chapitre && vide(chapitre.cctpDescription)) chapitre.cctpDescription = c.description;
      if (!nouveaux.length && (chapitre || vide(c.description))) continue;
      const [modele] = lotsDepuisGeneration([{ titre: g.titre, description: '', chapitres: [{ ...c, articles: nouveaux }] }], 0, engine, uid)[0].chapitres;
      const cibleChapitre: Chapitre = chapitre ?? { ...modele, numero: String(lot.chapitres.length + 1), lignes: [] };
      if (!chapitre) lot.chapitres.push(cibleChapitre);
      cibleChapitre.lignes ??= [];
      const prefixe = `${cibleChapitre.numero}.`;
      let rang = Math.max(0, ...cibleChapitre.lignes.map(l => (String(l.numero).startsWith(prefixe) ? parseInt(String(l.numero).slice(prefixe.length), 10) || 0 : 0)));
      cibleChapitre.lignes.push(...modele.lignes.map(l => ({ ...l, numero: `${prefixe}${++rang}` })));
    }
  }
  return { lots, touches };
}
