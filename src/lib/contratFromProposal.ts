// Ce qu'un contrat MOE reprend d'une proposition validée. Logique pure, partagée par
// la modale de contrat (`Contrats.tsx`) et testée. Elle reproduit le découpage que le
// serveur applique à l'acceptation (`PUT /api/proposals/:id`) : missions classées par
// catégorie, part de chaque mission rapportée au total de toutes les missions, cotraitants avec
// leur quote-part, tranche ferme seule ou toutes les tranches selon `contrat_tranches`.
import type { ContratCotraitant, ContratMOE, ContratMOEMission, ContratMissionCategory, ContratSousTraitant, Proposal, ProposalSpecialty } from '../types';
import { calendrierDeProposition, detailsDepuisProposition, echeancesDuContrat, numeroDepuisReference } from './contratDetails';
import { operationNature } from './proposalSurfaces';
import { DEFAULT_CONTRAT_MISSIONS } from './contratMissions';
import { positiveNumber } from './contratFromProject';
import { partAgenceDeMission, partsMissionsDeContact } from './repartitionContrat';
import { estMissionVide, honorairesDuContrat } from './totalHonoraires';
import { listeTranches, tranchesActives, trancheDeMission } from './tranches';

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** Catégories de la répartition des propositions (libellés en clair) vers le vocabulaire fermé du contrat. */
export function categorieDeMission(label?: string): ContratMissionCategory {
  if (label === 'Mission Exécution') return 'exe';
  if (label === 'Missions complémentaires') return 'complementaire';
  return 'base';
}

/** Une proposition validée : acceptée, ou convertie en affaire (archivée d'office). */
export function estPropositionValidee(p: Pick<Proposal, 'status' | 'archive_reason'>): boolean {
  return p.status === 'Accepted' || p.archive_reason === 'converted';
}

/** Adresse des travaux d'une proposition : l'adresse du terrain suivie du code postal et de la ville. */
export function adresseTravauxProposition(p: Pick<Proposal, 'adresse_terrain' | 'cp_ville_terrain'>): string | undefined {
  const rue = text(p.adresse_terrain);
  const ville = text(p.cp_ville_terrain);
  // L'adresse choisie dans l'autocomplétion porte déjà le code postal et la ville : ne pas les répéter.
  if (ville && rue.toLowerCase().includes(ville.toLowerCase())) return rue;
  return [rue, ville].filter(Boolean).join(', ') || undefined;
}

export const estSousTraitant = (s: Pick<ProposalSpecialty, 'role'>): boolean => s.role === 'sous_traitant';

/** Membres du groupement : les intervenants de la proposition, sous-traitants exclus. */
export function cotraitantsDe<T extends Pick<ProposalSpecialty, 'role'>>(specialites: T[] | null | undefined): T[] {
  return (specialites ?? []).filter(s => !estSousTraitant(s));
}

const centimes = (n: number): number => Math.round(n * 100) / 100;

type MissionRepartie = { amount?: number; percentages?: Record<string, number> | null };

const partDe = (m: MissionRepartie, cle: string | undefined): number =>
  (cle ? Number(m.percentages?.[cle]) || 0 : 0);

const montantDe = (missions: MissionRepartie[], cle: string | undefined): number =>
  missions.reduce((acc, m) => acc + (m.amount || 0) * partDe(m, cle) / 100, 0);

/**
 * Part de l'agence sur une mission. Un sous-traitant est réglé par l'agence sur ses propres
 * honoraires : sa part revient donc à l'agence vis-à-vis du maître d'ouvrage.
 */
function partAgenceAvecSousTraitants(m: MissionRepartie, sousTraitants: ProposalSpecialty[]): number | undefined {
  const agence = partAgenceDeMission(m);
  if (agence === undefined) return undefined;
  return agence + sousTraitants.reduce((acc, s) => acc + partDe(m, s.contact_id || s.id), 0);
}

function sousTraitantsDuContrat(specialites: ProposalSpecialty[], missions: MissionRepartie[], coefficient: number): ContratSousTraitant[] {
  return specialites.map(s => ({
    id: crypto.randomUUID(),
    contact_id: s.contact_id || undefined,
    contact_name: s.contact_name || s.specialty_name || '',
    specialty: s.specialty_name || '',
    montant: centimes(montantDe(missions, s.contact_id || s.id) * coefficient),
    payeur: 'agence',
  }));
}

/**
 * Le contrat brouillon créé à l'acceptation. Sans répartition d'honoraires dans la
 * proposition, il part de la répartition type du cabinet, à ajuster dans Contrats.
 */
export function contratBrouillonDepuisProposition(p: Proposal): Partial<ContratMOE> {
  const numero = numeroDepuisReference(p.reference);
  return {
    type_contrat: 'construction_neuve',
    type_moa: 'prive',
    ...(numero ? { numero } : {}),
    status: 'Brouillon',
    mode_honoraires: 'forfait',
    clause_mediation: true,
    clause_propriete_intellectuelle: true,
    missions_list: DEFAULT_CONTRAT_MISSIONS.map(m => ({ ...m })),
    cotraitants: [],
    sous_traitants: [],
    ...contratFieldsFromProposal(p),
  };
}

/**
 * Les champs du contrat que la proposition renseigne, à fusionner dans le formulaire.
 *
 * - Identité (client, intitulé), lieu, surface : une valeur non vide de la proposition
 *   remplace celle du formulaire (choisir une autre proposition change de dossier).
 * - Dates et délais : ceux du planning de la proposition (date de démarrage, durée de chaque mission).
 * - Montants, missions et équipe : ceux de la proposition, car c'est le devis que le
 *   client a validé ; ce que la proposition ne porte pas n'est jamais vidé.
 */
export function contratFieldsFromProposal(p: Proposal): Partial<ContratMOE> {
  const calendrier = calendrierDeProposition(p);
  const out: Partial<ContratMOE> = {
    type_contrat: operationNature(p) === 'rehabilitation' ? 'rehabilitation' : 'construction_neuve',
    details: detailsDepuisProposition(p),
  };
  if (calendrier.dateDebut) out.date_debut = calendrier.dateDebut;

  if (p.client_id) out.client_id = p.client_id;
  if (p.type_moa) out.type_moa = p.type_moa;
  if (text(p.title)) out.intitule_projet = text(p.title);

  const adresse = adresseTravauxProposition(p);
  if (adresse) out.adresse_travaux = adresse;

  const surface = positiveNumber(p.surface_plancher);
  if (surface) out.surface_plancher = surface;

  const budget = positiveNumber(p.construction_cost);
  if (budget) out.budget_previsionnel = budget;

  // Ferme seule : le montant du contrat est celui de la tranche ferme, pas le total. Les montants
  // des intervenants portent la même remise que le contrat (coefficient net / avant remise).
  const { donnees, montant: montantContrat, coefficient } = honorairesDuContrat(p);
  const missions = donnees?.missions ?? [];
  const montant = positiveNumber(montantContrat);
  if (montant) {
    out.montant_honoraires = montant;
    out.mode_honoraires = 'forfait';
  }

  const intervenants = p.specialties_list || [];
  const specialites = cotraitantsDe(intervenants);
  const sousTraitants = intervenants.filter(estSousTraitant);
  if (sousTraitants.length > 0) out.sous_traitants = sousTraitantsDuContrat(sousTraitants, missions, coefficient);

  if (donnees && missions.length > 0) {
    const tranches = listeTranches(donnees);
    const avecTranches = tranchesActives(donnees);
    // Les notes d'honoraires et le prévisionnel appliquent cette part au montant du contrat, qui
    // couvre toutes les missions : elle se rapporte donc au total, jamais à la seule base.
    const totalMissions = missions.reduce((acc, m) => acc + (m.amount || 0), 0);
    out.missions_list = missions.map((m): ContratMOEMission => {
      const part_agence = partAgenceAvecSousTraitants(m, sousTraitants);
      return {
        id: m.id,
        name: m.name,
        // Une ligne sans montant ni pourcentage n'est ni imprimée ni planifiée dans la proposition.
        incluse: !estMissionVide(m),
        pct: totalMissions > 0 ? (m.amount || 0) / totalMissions * 100 : 0,
        category: categorieDeMission(m.category),
        ...(avecTranches ? { tranche: trancheDeMission(m, tranches).label } : {}),
        ...(part_agence !== undefined ? { part_agence } : {}),
        ...calendrier.missions.get(m.id),
      };
    });

    const totalHonoraires = montant || totalMissions || 1;
    out.cotraitants = specialites.map((s): ContratCotraitant => {
      const montant_honoraires = centimes(montantDe(missions, s.contact_id) * coefficient);
      // La part de chaque mission est conservée : `fee_pct` n'en est que la
      // moyenne, et une note d'honoraires doit repartir du 60/40 de l'esquisse
      // comme du 35/65 de l'APD, pas d'une même part pour toutes.
      const parts_missions = partsMissionsDeContact(missions, s.contact_id);
      return {
        id: crypto.randomUUID(),
        contact_id: s.contact_id || undefined,
        contact_name: s.contact_name || s.specialty_name || '',
        specialty: s.specialty_name || '',
        montant_honoraires,
        fee_pct: montant_honoraires / totalHonoraires * 100,
        ...(parts_missions ? { parts_missions } : {}),
      };
    });
  } else if (specialites.length > 0) {
    // Sans répartition enregistrée, l'équipe est reprise sans quote-part.
    out.cotraitants = specialites.map((s): ContratCotraitant => ({
      id: crypto.randomUUID(),
      contact_id: s.contact_id || undefined,
      contact_name: s.contact_name || s.specialty_name || '',
      specialty: s.specialty_name || '',
      fee_pct: 0,
      montant_honoraires: 0,
    }));
  }

  return { ...out, ...echeancesDuContrat(out) };
}
