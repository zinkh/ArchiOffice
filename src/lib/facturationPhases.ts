// Ce qui est facturé et ce qui reste à facturer sur chaque phase, pour TOUT le groupement (les
// honoraires d'une phase sont ceux de l'équipe). Logique pure.
//
// - Agence : ses factures émises (ni brouillon ni annulée), avoirs déduits, par mission.
// - Cotraitants et sous-traitants réglés par le maître d'ouvrage : les notes dont la facture est émise.
// - Une note sans facture émise est « en préparation », sauf si elle est marquée envoyée ou payée.
import { arrondiCentime } from './invoiceTotals';
import { montantGroupementNote, paieParMoa } from './noteHonorairesCumul';
import { ventilerFactures, type FactureLue } from './previsionnelMissions';
import type { PhaseRepartie } from './repartitionPhases';

interface PhaseNote { phase_id?: string; phase_name?: string; montant_phase?: number | string | null }
interface IntervenantNote {
  montant_ht?: number | string | null;
  phases?: PhaseNote[] | null;
  payeur?: string | null;
  paiement_direct_moa?: boolean | null;
}
export interface NoteFacturable {
  status?: string;
  invoice_id?: string | null;
  montant_ht?: number | string | null;
  phases?: PhaseNote[] | null;
  cotraitants_facturation?: IntervenantNote[] | null;
  sous_traitants_facturation?: IntervenantNote[] | null;
}

export interface FacturationPhases {
  parPhase: Record<string, { facture: number; reste: number }>;
  /** Total facturé, montants sans phase compris. */
  facture: number;
  reste: number;
  /** Facturé qui ne correspond à aucune phase du contrat (facture sans mission...). */
  sansPhase: number;
  /** Notes préparées dont la facture n'est pas encore émise : comprises dans le reste. */
  enPreparation: number;
}

const FACTURES_EMISES = ['Sent', 'Paid', 'Overdue'];
/** Les montants facturés sont arrondis membre par membre : un ou deux centimes ne sont pas un reste. */
const TOLERANCE_ARRONDI = 0.025;

const nombre = (v: unknown) => Number(v) || 0;
const soldeNet = (n: number) => (Math.abs(n) <= TOLERANCE_ARRONDI ? 0 : arrondiCentime(n));

export function facturationParPhase(phases: PhaseRepartie[], factures: FactureLue[], notes: NoteFacturable[]): FacturationPhases {
  const statuts = new Map(factures.map(f => [f.id, f.status]));
  const factureEmise = (n: NoteFacturable) => !!n.invoice_id && FACTURES_EMISES.includes(statuts.get(n.invoice_id) ?? '');
  const envoyeeSansFacture = (n: NoteFacturable) => !n.invoice_id && (n.status === 'Envoyée' || n.status === 'Payée');

  const parPhase = new Map(phases.map(p => [p.id, 0]));
  let sansPhase = 0;
  const ajouter = (phaseId: string | null | undefined, montant: number) => {
    if (phaseId && parPhase.has(phaseId)) parPhase.set(phaseId, parPhase.get(phaseId)! + montant);
    else sansPhase += montant;
  };
  const ajouterVentile = (lignes: PhaseNote[] | null | undefined, total: number) => {
    let ventile = 0;
    for (const l of lignes ?? []) {
      ajouter(l.phase_id, nombre(l.montant_phase));
      ventile += nombre(l.montant_phase);
    }
    sansPhase += soldeNet(total - ventile);
  };

  for (const v of ventilerFactures(factures, phases)) ajouter(v.missionId, v.montant / 100);
  let enPreparation = 0;
  for (const note of notes) {
    if (!factureEmise(note) && !envoyeeSansFacture(note)) {
      enPreparation += montantGroupementNote(note);
      continue;
    }
    // La part de l'agence d'une note facturée est déjà comptée par sa facture.
    if (envoyeeSansFacture(note)) ajouterVentile(note.phases, nombre(note.montant_ht));
    const tiers = [...(note.cotraitants_facturation ?? []), ...(note.sous_traitants_facturation ?? []).filter(paieParMoa)];
    for (const membre of tiers) ajouterVentile(membre.phases, nombre(membre.montant_ht));
  }

  const lignes = phases.map(p => {
    const facture = arrondiCentime(parPhase.get(p.id)!);
    return [p.id, { facture, reste: soldeNet(p.montant - facture) }] as const;
  });
  const facture = arrondiCentime(lignes.reduce((s, [, l]) => s + l.facture, 0) + sansPhase);
  return {
    parPhase: Object.fromEntries(lignes),
    facture,
    reste: soldeNet(phases.reduce((s, p) => s + p.montant, 0) - facture),
    sansPhase: soldeNet(sansPhase),
    enPreparation: arrondiCentime(enPreparation),
  };
}
