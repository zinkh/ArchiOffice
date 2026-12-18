// ── Versement d'un DPGF ou d'un BPU, et de ses offres, vers le comparatif ACT ─
// Le module ACT (src/components/ACTModule.tsx) possède déjà un comparatif
// détaillé par article, avec son écran de comparaison, sa notation et son
// générateur de RAO. Ses articles sont aujourd'hui saisis un par un à la main.
// Le DPGF ou le BPU les produisent, et les offres importées remplissent les
// prix — l'un ou l'autre, selon lequel des deux le cabinet a fait chiffrer.
//
// À la demande, jamais automatiquement et jamais dans les deux sens : le
// comparatif ACT est éditable par l'architecte, une synchronisation
// automatique se battrait contre lui.
//
// `versComparatif` opère sur les types de BASE (Lot/Ligne, dpgf.ts) et non sur
// BPU spécifiquement : un DPGF et un BPU partagent le même arbre, et
// `projectLotId` vit maintenant sur Lot pour cette raison précise — la même
// fonction sert donc les deux documents. `bpuVersComparatif` reste exporté
// comme alias : c'est le nom que le code et les tests existants connaissent.
import type { Lot, Ligne, OffreDocument, PosteAjoute } from '../types/dpgf';
import { articleRattache, montantPoste } from './postesAjoutes';
import { estArticleChiffrable } from './ligneChiffrable';

const estHorsBaseLigne = (l: Ligne) => !!l.nature && l.nature !== 'base';
import { quantiteRetenue, quantitesAcceptees, quantitesDifferent, quantitesEntreprise, type BaseQuantites } from './quantitesOffre';

/** Forme des articles attendue par ACTModule (voir son ComparatifArticle). */
export interface ComparatifArticle {
  id: string;
  code: string;
  titre: string;
  unite?: string;
  quantite?: number;
  estimatif?: number;
  prix: Record<string, number>;
  is_section_header?: boolean;
  is_subtotal?: boolean;
  /**
   * Nom de l'entreprise qui a ajouté ce poste : il n'était pas prévu au
   * marché, seule cette entreprise l'a chiffré. Sert à le colorer et à le
   * signaler dans l'analyse des offres.
   */
  ajoute_par?: string;
  /**
   * Propositions que des entreprises ont rattachées à cet article du document (postes ajoutés rattachés) : leur
   * montant est déjà compté dans `prix` de l'entreprise, la liste sert à le signaler.
   */
  propositions?: { entrepriseId: string; entrepriseNom: string; designation: string; montant: number }[];
  /**
   * Entreprises qui ont remis une quantité différente de celle du document (quantité, acceptée ou non, P.U.).
   * Les montants de `prix` suivent la base de quantités demandée (voir `versComparatif`).
   */
  ecartsQuantites?: Record<string, { quantite: number; acceptee: boolean; prixUnitaire: number | null }>;
  /** Option, PSE ou variante (nature portée par l'article ou un parent) : comparée, jamais comptée dans le sous-total. */
  hors_base?: boolean;
}

export interface ComparatifLot {
  lot_id: string;
  articles: ComparatifArticle[];
}

export interface VersementResultat {
  comparatif: ComparatifLot[];
  /** Lots du BPU sans rattachement à un lot du projet : rien n'est versé pour eux. */
  lotsNonRattaches: { numero: string; titre: string }[];
}

/**
 * Projette un document (DPGF ou BPU) et les offres retenues vers la structure
 * du comparatif. Les montants par article suivent la base de quantités : `moe` (défaut, les quantités du
 * document, sauf celles que l'architecte a acceptées) ou `entreprise` (les quantités de chaque entreprise).
 *
 * ComparatifLot.lot_id désigne un project_lots.id, pas un lot interne au
 * document : un lot non rattaché ne peut pas être versé. Ils sont rapportés à
 * l'appelant plutôt que laissés tomber en silence.
 */
export function versComparatif(lots: Lot[], offres: OffreDocument[], base: BaseQuantites = 'moe'): VersementResultat {
  const comparatif: ComparatifLot[] = [];
  const lotsNonRattaches: { numero: string; titre: string }[] = [];
  const retenues = offres.filter(o => o.statut !== 'ecartee' && o.entrepriseId);
  const quantitesParEntreprise = new Map(
    [...new Set(retenues.map(o => o.entrepriseId!))].map(id => [id, { q: quantitesEntreprise(offres, id), ok: quantitesAcceptees(offres, id) }]),
  );

  for (const lot of lots) {
    if (!lot.projectLotId) {
      lotsNonRattaches.push({ numero: lot.numero, titre: lot.titre });
      continue;
    }

    const articles: ComparatifArticle[] = [];

    // Postes ajoutés que l'entreprise a rattachés à un article du document : ils comptent sur la ligne de cet
    // article (en plus de son P.U. éventuel) au lieu de figurer dans la section des postes ajoutés. Un rattachement
    // vers un article qui n'existe plus est ignoré : le poste reste alors un poste ajouté ordinaire.
    const idsFeuilles = new Set<string>();
    const collecter = (ls: Ligne[]) => { for (const l of ls) { if (l.children?.length) collecter(l.children); else if (estArticleChiffrable(l)) idsFeuilles.add(l.id); } };
    for (const chap of lot.chapitres) collecter(chap.lignes);
    const tous = retenues.flatMap(o => (o.postesAjoutes ?? []).filter(p => p.lotId === lot.id).map(p => ({ o, p })));
    const rattaches = new Map<string, { o: OffreDocument; p: PosteAjoute }[]>();
    const libres: { o: OffreDocument; p: PosteAjoute }[] = [];
    for (const x of tous) {
      const cible = articleRattache(x.p, idsFeuilles);
      if (!cible) { libres.push(x); continue; }
      rattaches.set(cible, [...(rattaches.get(cible) ?? []), x]);
    }

    for (const chap of lot.chapitres) {
      articles.push({
        id: chap.id, code: chap.numero, titre: chap.titre,
        prix: {}, is_section_header: true,
      });

      const walk = (lignes: Ligne[], horsBaseParent = false) => {
        for (const l of lignes) {
          const horsBase = horsBaseParent || estHorsBaseLigne(l);
          // Un article parent porte la somme de ses enfants : il ne se chiffre
          // pas et n'a donc rien à faire dans un comparatif de prix.
          if (l.children?.length) { walk(l.children, horsBase); continue; }
          // Même règle que les totaux, la saisie et l'écran comparatif (ligneChiffrable.ts) : un titre resté sans
          // sous-article n'est pas un article.
          if (!estArticleChiffrable(l)) continue;
          const prix: Record<string, number> = {};
          const ecarts: NonNullable<ComparatifArticle['ecartsQuantites']> = {};
          for (const o of retenues) {
            const pu = o.prix?.[l.id];
            const { q, ok } = quantitesParEntreprise.get(o.entrepriseId!)!;
            const moe = l.quantite || 0;
            // Un poste non chiffré reste absent : l'écrire à 0 fausserait le
            // classement des offres.
            if (pu != null) prix[o.entrepriseId!] = pu * quantiteRetenue(base, moe, l.id, q, ok);
            if (typeof q[l.id] === 'number' && moe > 0 && quantitesDifferent(q[l.id], moe)) {
              ecarts[o.entrepriseId!] = { quantite: q[l.id], acceptee: ok.has(l.id), prixUnitaire: typeof o.prix?.[l.id] === 'number' ? (o.prix[l.id] as number) : (typeof pu === 'number' ? pu : null) };
            }
          }
          const propositions = (rattaches.get(l.id) ?? []).map(({ o, p }) => {
            const eid = o.entrepriseId!;
            if (p.prixUnitaire != null) prix[eid] = (prix[eid] ?? 0) + montantPoste(p);
            return { entrepriseId: eid, entrepriseNom: o.entrepriseNom, designation: p.designation, montant: montantPoste(p) };
          });
          articles.push({
            id: l.id, code: l.numero, titre: l.designation, unite: l.unite,
            quantite: l.quantite, estimatif: l.prixTotal || undefined, prix,
            ...(horsBase ? { hors_base: true } : {}),
            ...(Object.keys(ecarts).length ? { ecartsQuantites: ecarts } : {}),
            ...(propositions.length ? { propositions } : {}),
          });
        }
      };
      walk(chap.lignes);
    }

    // Postes que des entreprises ont ajoutés à leur offre : ils ne sont pas
    // dans le document, seule l'entreprise concernée les chiffre.
    const ajouts = libres;
    if (ajouts.length) {
      articles.push({
        id: `${lot.id}__ajouts`, code: '', titre: 'Postes ajoutés par les entreprises',
        prix: {}, is_section_header: true,
      });
      for (const { o, p } of ajouts) {
        articles.push({
          id: p.id, code: p.numero, titre: p.designation, unite: p.unite || undefined,
          quantite: p.quantite ?? undefined,
          prix: p.prixUnitaire != null ? { [o.entrepriseId!]: montantPoste(p) } : {},
          ajoute_par: o.entrepriseNom,
        });
      }
    }

    // Sous-total du lot, par entreprise.
    const sousTotaux: Record<string, number> = {};
    for (const o of retenues) {
      const total = articles.reduce(
        // Une option, une PSE ou une variante se compare ligne à ligne mais ne compte pas dans le total de base.
        (s, a) => s + (a.is_section_header || a.hors_base ? 0 : (a.prix[o.entrepriseId!] ?? 0)), 0,
      );
      if (total > 0) sousTotaux[o.entrepriseId!] = total;
    }
    articles.push({
      id: `${lot.id}__soustotal`, code: '', titre: `Sous-total ${lot.numero} — ${lot.titre}`,
      estimatif: lot.sousTotal || undefined, prix: sousTotaux, is_subtotal: true,
    });

    comparatif.push({ lot_id: lot.projectLotId, articles });
  }

  return { comparatif, lotsNonRattaches };
}

/** Alias conservé pour le code et les tests qui connaissent déjà ce nom. */
export function bpuVersComparatif(bpu: { lots: Lot[] }, offres: OffreDocument[]): VersementResultat {
  return versComparatif(bpu.lots, offres);
}

/**
 * Même chose pour un DPGF (ou tout document dont l'arbre est déjà des Lot[]) :
 * un alias nommé, plutôt que d'obliger chaque appelant à écrire `.lots`.
 */
export function dpgfVersComparatif(dpgf: { lots: Lot[] }, offres: OffreDocument[]): VersementResultat {
  return versComparatif(dpgf.lots, offres);
}
