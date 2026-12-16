// ── Récapitulatif dynamique du RAO (module ACT) ─────────────────────────────────────────────────────────────
// SOURCE UNIQUE du récapitulatif : l'écran, la route serveur (`server/routes/actRecapitulatif.ts`) et les exports PDF et
// Excel appellent tous `construireRecapitulatif`. Rien n'est saisi ni enregistré : tout se déduit de la consultation, donc
// se recalcule à chaque modification (offre irrégulière, négociation, attribution, estimation).
//
// Par lot : statut (attribué, infructueux, à relancer, sans offre régulière, en cours), classement avec le statut de
// chaque offre (retenue, classée, irrégulière, partielle), entreprise retenue, montant HT, écart à l'estimation.
// Pour l'opération : total retenu HT et TTC, écart à l'estimation des lots attribués, lots infructueux.
//
// Réutilise `syntheseRetenues`, `estimationDuLot`, `offresAuPrixCourant` et `parametresDe` : aucune règle recopiée.
import {
  estimationDuLot, syntheseRetenues,
  type AttributionRao, type EntrepriseRao, type LotRao, type OffreRao,
} from './actRaoSynthese';
import { offresAuPrixCourant, parametresDe, type DonneesNegociation } from './actNegociation';
import type { AnalyseLot } from './actAnalyseDetail';
import { irregularitesActives, type Irregularite } from './actRegularite';

export type StatutLotRecap = 'attribue' | 'infructueux' | 'a_relancer' | 'sans_offre_reguliere' | 'sans_offre' | 'en_cours';

export const LIBELLES_STATUT_LOT: Record<StatutLotRecap, string> = {
  attribue: 'Attribué',
  infructueux: 'Infructueux',
  a_relancer: 'À relancer',
  sans_offre_reguliere: 'Aucune offre régulière',
  sans_offre: 'Aucune offre',
  en_cours: 'En cours',
};

export type StatutOffreRecap = 'retenue' | 'classee' | 'irreguliere' | 'partielle' | 'sans_montant';

export const LIBELLES_STATUT_OFFRE: Record<StatutOffreRecap, string> = {
  retenue: 'Retenue',
  classee: 'Classée',
  irreguliere: 'Irrégulière',
  partielle: 'Partielle',
  sans_montant: 'Sans montant',
};

export interface OffreRecap extends OffreRao {
  motif_nc?: string;
  irregularites?: Irregularite[];
}

export interface EntreeRecapitulatif extends DonneesNegociation {
  lots: LotRao[];
  entreprises: EntrepriseRao[];
  offres: OffreRecap[];
  attributions: AttributionRao[];
  analyses_lots?: Record<string, AnalyseLot>;
  comparatif?: { lot_id: string; articles: { is_subtotal?: boolean; estimatif?: number }[] }[];
}

export interface LigneClassementRecap {
  entrepriseId: string;
  nom: string;
  montantHT: number;
  statut: StatutOffreRecap;
  /** Rang parmi les offres classables (régulières, complètes, chiffrées) ; null hors classement. */
  rang: number | null;
  /** Motif d'irrégularité, pour que la ligne soit lisible sans ouvrir l'offre. */
  motif?: string;
}

export interface LigneRecapitulatif {
  lotId: string;
  lot: string;
  statut: StatutLotRecap;
  estimationHT: number | null;
  retenue: { entrepriseId: string; nom: string; montantHT: number; rang: number | null; directe: boolean } | null;
  ecartEstimationEuros: number | null;
  ecartEstimationPct: number | null;
  classement: LigneClassementRecap[];
  nbOffres: number;
  nbIrregulieres: number;
}

export interface Recapitulatif {
  lignes: LigneRecapitulatif[];
  lotsAttribues: number;
  totalLots: number;
  tvaPct: number;
  totalRetenuHT: number;
  tva: number;
  totalRetenuTTC: number;
  /** Estimation des seuls lots attribués (HT) ; null si l'un d'eux n'en a pas. */
  totalEstimationAttribuesHT: number | null;
  ecartEstimationEuros: number | null;
  ecartEstimationPct: number | null;
  lotsInfructueux: { lotId: string; lot: string; statut: StatutLotRecap }[];
}

const arrondi = (n: number) => Math.round(n * 100) / 100;
const pct = (n: number, ref: number) => Math.round((n / ref) * 1000) / 10;

function statutDuLot(
  nbOffres: number, nbClassables: number, attribue: boolean, proposition: AnalyseLot['proposition_moe'],
): StatutLotRecap {
  if (attribue) return 'attribue';
  if (proposition === 'infructueux') return 'infructueux';
  if (proposition === 'relance') return 'a_relancer';
  if (nbOffres === 0) return 'sans_offre';
  if (nbClassables === 0) return 'sans_offre_reguliere';
  return 'en_cours';
}

export function construireRecapitulatif(e: EntreeRecapitulatif): Recapitulatif {
  const params = parametresDe(e);
  // Les offres sont lues au prix courant (après négociation), comme l'analyse, l'attribution et le RAO.
  const offres = offresAuPrixCourant(e.offres, e.negociations);
  const estimations = Object.fromEntries(e.lots.map(l => [l.id, estimationDuLot(l.id, e.synthese, e.comparatif)]));
  const synthese = syntheseRetenues(e.lots, e.entreprises, offres, e.attributions, estimations);
  const nom = (id: string) => e.entreprises.find(x => x.id === id)?.nom || '-';

  const lignes = synthese.lignes.map((s): LigneRecapitulatif => {
    const offresLot = offres.filter(o => o.lot_id === s.lotId);
    // Même règle que `syntheseRetenues` et `offresComparables` : ni irrégulière, ni partielle, ni sans montant.
    const classables = offresLot
      .filter(o => o.conforme !== false && !o.partielle && o.montant_base > 0)
      .sort((a, b) => a.montant_base - b.montant_base);
    const attribution = e.attributions.find(a => a.lot_id === s.lotId);
    const classement: LigneClassementRecap[] = [...offresLot]
      .sort((a, b) => {
        const ra = classables.indexOf(a); const rb = classables.indexOf(b);
        if (ra >= 0 && rb >= 0) return ra - rb;
        if (ra >= 0) return -1;
        if (rb >= 0) return 1;
        return nom(a.entreprise_id).localeCompare(nom(b.entreprise_id), 'fr');
      })
      .map(o => {
        const rang = classables.indexOf(o);
        const irreguliere = o.conforme === false;
        const statut: StatutOffreRecap = irreguliere ? 'irreguliere'
          : o.partielle ? 'partielle'
            : !(o.montant_base > 0) ? 'sans_montant'
              : attribution?.entreprise_id === o.entreprise_id ? 'retenue' : 'classee';
        const motif = irreguliere
          ? (irregularitesActives(o).map(i => i.motif).join(' ; ') || o.motif_nc || 'Motif non précisé')
          : undefined;
        return { entrepriseId: o.entreprise_id, nom: nom(o.entreprise_id), montantHT: o.montant_base, statut, rang: rang >= 0 ? rang + 1 : null, motif };
      });
    const nbIrregulieres = offresLot.filter(o => o.conforme === false).length;
    const statut = statutDuLot(offresLot.length, classables.length, !!attribution, e.analyses_lots?.[s.lotId]?.proposition_moe);
    const ecartEuros = s.montant !== null && s.estimation ? arrondi(s.montant - s.estimation) : null;
    return {
      lotId: s.lotId, lot: s.lot, statut, estimationHT: s.estimation,
      retenue: attribution && s.retenue !== null
        ? { entrepriseId: attribution.entreprise_id, nom: s.retenue, montantHT: attribution.montant, rang: s.rang, directe: s.directe }
        : null,
      ecartEstimationEuros: ecartEuros, ecartEstimationPct: s.ecartEstimationPct,
      classement, nbOffres: offresLot.length, nbIrregulieres,
    };
  });

  const totalHT = arrondi(synthese.totalRetenuHT);
  const tva = arrondi(totalHT * (params.tva_pct / 100));
  const estim = synthese.totalEstimationAttribues;
  return {
    lignes,
    lotsAttribues: synthese.lotsAttribues,
    totalLots: synthese.totalLots,
    tvaPct: params.tva_pct,
    totalRetenuHT: totalHT,
    tva,
    totalRetenuTTC: arrondi(totalHT + tva),
    totalEstimationAttribuesHT: estim,
    ecartEstimationEuros: estim ? arrondi(totalHT - estim) : null,
    ecartEstimationPct: estim ? pct(totalHT - estim, estim) : null,
    lotsInfructueux: lignes
      .filter(l => l.statut === 'infructueux' || l.statut === 'a_relancer' || l.statut === 'sans_offre_reguliere')
      .map(l => ({ lotId: l.lotId, lot: l.lot, statut: l.statut })),
  };
}
