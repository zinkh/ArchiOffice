// ── Synthèses du rapport d'analyse des offres (RAO) ──────────────────────────
// Logique pure : qui a été consulté, qui a répondu, qui est retenu. Le PDF
// (`actAnalysisExport.ts`) ne fait que mettre ces lignes en page. Tout se déduit
// de la consultation déjà enregistrée : aucune migration.

export interface EntrepriseRao {
  id: string;
  nom: string;
  lots_ids?: string[];
  envoyer_dce?: boolean;
  dce_transmis_le?: string;
  offre_recue_le?: string;
  depot_recu_le?: string;
  ne_repond_pas?: boolean;
  offre_hors_archioffice?: boolean;
  /** Visite de site (bonus des sous-critères, actSousCriteres.ts) : créneau affecté et présence pointée. */
  visite_creneau_id?: string;
  visite_presence?: 'prevue' | 'confirmee' | 'presente' | 'absente';
}

export interface OffreRao {
  lot_id: string;
  entreprise_id: string;
  montant_base: number;
  conforme: boolean;
  partielle?: boolean;
}

export interface AttributionRao {
  lot_id: string;
  entreprise_id: string;
  montant: number;
  directe?: boolean;
}

export interface LotRao { id: string; lot_number: string; lot_title: string }

export type ReponseEntreprise = 'offre_remise' | 'ne_repond_pas' | 'sans_reponse' | 'dce_non_transmis';

export const REPONSE_LABELS: Record<ReponseEntreprise, string> = {
  offre_remise: 'Offre remise',
  ne_repond_pas: 'Ne répond pas',
  sans_reponse: 'Sans réponse',
  dce_non_transmis: 'DCE non transmis',
};

/** AAAA-MM-JJ en JJ/MM/AAAA ; toute autre valeur est rendue telle quelle, vide en tiret. */
export function dateFr(iso?: string): string {
  if (!iso) return '-';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

/** Une entreprise a répondu dès qu'une offre est saisie, qu'une réception est datée (dépôt compris) ou déclarée hors ArchiOffice. */
export function aRepondu(e: EntrepriseRao, offres: OffreRao[]): boolean {
  return !!e.offre_recue_le || !!e.depot_recu_le || !!e.offre_hors_archioffice || offres.some(o => o.entreprise_id === e.id);
}

export function reponseEntreprise(e: EntrepriseRao, offres: OffreRao[]): ReponseEntreprise {
  if (aRepondu(e, offres)) return 'offre_remise';
  if (e.ne_repond_pas) return 'ne_repond_pas';
  return e.dce_transmis_le ? 'sans_reponse' : 'dce_non_transmis';
}

export interface LigneConsultee {
  entrepriseId: string;
  nom: string;
  lots: string;
  dceTransmisLe: string;
  reponse: ReponseEntreprise;
  /** Lots pour lesquels l'entreprise a remis une offre (numéros de lot). */
  lotsAvecOffre: string;
}

/** Les entreprises d'un lot (une entreprise sur plusieurs lots figure sous chacun) ; `lot` vide pour « Sans lot assigné ». */
export interface GroupeConsultes {
  lot: string;
  lignes: LigneConsultee[];
}

export interface SyntheseConsultes {
  lignes: LigneConsultee[];
  /** Les mêmes lignes regroupées par lot (ordre des lots), chaque groupe classé par nom ; « Sans lot assigné » en dernier. */
  parLot: GroupeConsultes[];
  consultees: number;
  ayantRepondu: number;
  sansReponse: number;
  /** Part des entreprises consultées qui ont répondu, en pourcentage entier ; null sans entreprise. */
  tauxReponse: number | null;
}

const numeroLot = (lot: LotRao) => lot.lot_number;

/** Les entreprises consultées, classées par nom, avec leur réponse déduite. */
export function syntheseConsultes(entreprises: EntrepriseRao[], offres: OffreRao[], lots: LotRao[]): SyntheseConsultes {
  const lignes = [...entreprises]
    .sort((a, b) => a.nom.localeCompare(b.nom, 'fr', { sensitivity: 'base' }))
    .map((e): LigneConsultee => {
      const lotsEntreprise = lots.filter(l => e.lots_ids?.includes(l.id));
      const avecOffre = lots.filter(l => offres.some(o => o.lot_id === l.id && o.entreprise_id === e.id));
      return {
        entrepriseId: e.id,
        nom: e.nom || '-',
        lots: lotsEntreprise.length ? lotsEntreprise.map(numeroLot).join(', ') : '-',
        dceTransmisLe: dateFr(e.dce_transmis_le),
        reponse: reponseEntreprise(e, offres),
        lotsAvecOffre: avecOffre.length ? avecOffre.map(numeroLot).join(', ') : '-',
      };
    });
  const ayantRepondu = lignes.filter(l => l.reponse === 'offre_remise').length;
  const parLot: GroupeConsultes[] = lots
    .map(lot => ({
      lot: `Lot ${lot.lot_number} : ${lot.lot_title}`,
      lignes: lignes.filter(l => entreprises.find(e => e.id === l.entrepriseId)?.lots_ids?.includes(lot.id)),
    }))
    .filter(g => g.lignes.length > 0);
  const sansLot = lignes.filter(l => !lots.some(lot => entreprises.find(e => e.id === l.entrepriseId)?.lots_ids?.includes(lot.id)));
  if (sansLot.length) parLot.push({ lot: 'Sans lot assigné', lignes: sansLot });
  return {
    lignes,
    parLot,
    consultees: lignes.length,
    ayantRepondu,
    sansReponse: lignes.length - ayantRepondu,
    tauxReponse: lignes.length ? Math.round((ayantRepondu / lignes.length) * 100) : null,
  };
}

export interface LigneRetenue {
  lotId: string;
  lot: string;
  consultees: number;
  offres: number;
  retenue: string | null;
  montant: number | null;
  /** Entreprise désignée sans offre saisie (attribution directe). */
  directe: boolean;
  /** Moins-disant parmi les offres conformes et complètes. */
  moinsDisant: { nom: string; montant: number } | null;
  /** Rang de l'entreprise retenue au prix, parmi les offres conformes et complètes ; null hors classement. */
  rang: number | null;
  /** Écart du montant retenu au moins-disant, en pourcentage ; null sans comparaison. */
  ecartMoinsDisantPct: number | null;
  /** Estimation du lot (HT), quand elle est connue. */
  estimation: number | null;
  /** Écart du montant retenu à l'estimation, en pourcentage ; null sans estimation ou sans attribution. */
  ecartEstimationPct: number | null;
}

export interface SyntheseRetenues {
  lignes: LigneRetenue[];
  lotsAttribues: number;
  totalLots: number;
  totalRetenuHT: number;
  /** Estimation des seuls lots attribués : le total retenu se compare à elle. */
  totalEstimationAttribues: number | null;
}

/** Estimation d'un lot : celle que la consultation porte (`synthese`), à défaut l'estimatif du sous-total du comparatif. */
export function estimationDuLot(
  lotId: string,
  synthese?: Record<string, { estimation_pro_base?: number }>,
  comparatif?: { lot_id: string; articles: { is_subtotal?: boolean; estimatif?: number }[] }[],
): number | null {
  const saisie = synthese?.[lotId]?.estimation_pro_base;
  if (saisie && saisie > 0) return saisie;
  const sousTotal = comparatif?.find(c => c.lot_id === lotId)?.articles.find(a => a.is_subtotal)?.estimatif;
  return sousTotal && sousTotal > 0 ? sousTotal : null;
}

/** Une ligne par lot : entreprise retenue, montant, et sa place par rapport au moins-disant. */
export function syntheseRetenues(
  lots: LotRao[], entreprises: EntrepriseRao[], offres: OffreRao[], attributions: AttributionRao[],
  estimations: Record<string, number | null> = {},
): SyntheseRetenues {
  const nom = (id?: string) => entreprises.find(e => e.id === id)?.nom || '-';
  const lignes = lots.map((lot): LigneRetenue => {
    const offresLot = offres.filter(o => o.lot_id === lot.id);
    // Une offre non conforme ou partielle ne fait pas le prix : elle est écartée ou ne couvre pas tout le lot.
    const classables = offresLot
      .filter(o => o.conforme !== false && !o.partielle && o.montant_base > 0)
      .sort((a, b) => a.montant_base - b.montant_base);
    const meilleure = classables[0];
    const attribution = attributions.find(a => a.lot_id === lot.id);
    const position = attribution ? classables.findIndex(o => o.entreprise_id === attribution.entreprise_id) : -1;
    const ecart = attribution && meilleure && position >= 0
      ? Math.round(((attribution.montant - meilleure.montant_base) / meilleure.montant_base) * 1000) / 10
      : null;
    return {
      lotId: lot.id,
      lot: `Lot ${lot.lot_number} : ${lot.lot_title}`,
      consultees: entreprises.filter(e => e.lots_ids?.includes(lot.id)).length,
      offres: offresLot.length,
      retenue: attribution ? nom(attribution.entreprise_id) : null,
      montant: attribution ? attribution.montant : null,
      directe: !!attribution && (attribution.directe === true || !offresLot.some(o => o.entreprise_id === attribution.entreprise_id)),
      moinsDisant: meilleure ? { nom: nom(meilleure.entreprise_id), montant: meilleure.montant_base } : null,
      rang: position >= 0 ? position + 1 : null,
      ecartMoinsDisantPct: ecart,
      estimation: estimations[lot.id] ?? null,
      ecartEstimationPct: attribution && estimations[lot.id]
        ? Math.round(((attribution.montant - (estimations[lot.id] as number)) / (estimations[lot.id] as number)) * 1000) / 10
        : null,
    };
  });
  const attribues = lignes.filter(l => l.retenue !== null);
  return {
    lignes,
    lotsAttribues: attribues.length,
    totalLots: lots.length,
    totalRetenuHT: attribues.reduce((s, l) => s + (l.montant ?? 0), 0),
    totalEstimationAttribues: attribues.length && attribues.every(l => l.estimation !== null)
      ? attribues.reduce((s, l) => s + (l.estimation ?? 0), 0)
      : null,
  };
}

// ── Réponses, lot par lot ─────────────────────────────────────────────────────

export interface ReponsesLot {
  lot: string;
  /** Entreprises consultées sur ce lot. */
  consultees: number;
  /** Entreprises ayant répondu pour ce lot (offre saisie, ou réception datée sans offre saisie encore). */
  offres: number;
  neRepondPas: number;
  /** DCE transmis, sans réponse. */
  sansReponse: number;
  dceNonTransmis: number;
  entreprisesAvecOffre: string[];
  /** Aucune offre reçue : le lot est à signaler. */
  aucuneReponse: boolean;
}

/** Pour chaque lot du projet : qui a été consulté, qui a répondu, et si le lot reste sans aucune réponse. */
export function reponsesParLot(lots: LotRao[], entreprises: EntrepriseRao[], offres: OffreRao[]): ReponsesLot[] {
  return lots.map(lot => {
    const consultees = entreprises.filter(e => e.lots_ids?.includes(lot.id));
    const aRepondu_ = (e: EntrepriseRao) =>
      offres.some(o => o.lot_id === lot.id && o.entreprise_id === e.id)
      // Une réception datée sans aucune offre saisie vaut réponse sur chacun des lots de l'entreprise.
      || (aRepondu(e, offres) && !offres.some(o => o.entreprise_id === e.id));
    const avec = consultees.filter(aRepondu_);
    const autres = consultees.filter(e => !aRepondu_(e));
    return {
      lot: `Lot ${lot.lot_number} : ${lot.lot_title}`,
      consultees: consultees.length,
      offres: avec.length,
      neRepondPas: autres.filter(e => e.ne_repond_pas).length,
      sansReponse: autres.filter(e => !e.ne_repond_pas && !!e.dce_transmis_le).length,
      dceNonTransmis: autres.filter(e => !e.ne_repond_pas && !e.dce_transmis_le).length,
      entreprisesAvecOffre: avec.map(e => e.nom || '-').sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base' })),
      aucuneReponse: avec.length === 0,
    };
  });
}
