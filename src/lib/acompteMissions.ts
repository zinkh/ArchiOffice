// Montant de chaque mission pour une facture d'acompte de l'agence : la part de
// la mission dans le CONTRAT, puis la part de l'agence sur cette mission, comme
// dans les notes d'honoraires. Les pourcentages types ne servent que sans contrat.
import { partAgenceMission } from './repartitionContrat';

export interface MissionType { id: string; name: string; default_pct: number }
export interface MissionAcompte { id: string; name: string; montant: number }

/** Le contrat note « pro » ce que les factures d'acompte notent « projet ». */
const canonique = (id: string) => (id === 'projet' ? 'pro' : id);

export function missionsAcompte(contrat: any, remuneration: number, types: readonly MissionType[]): MissionAcompte[] {
  const missions: any[] = (contrat?.missions_list ?? []).filter((m: any) => m?.id && m.incluse !== false);
  if (!missions.length) return types.map(m => ({ id: m.id, name: m.name, montant: remuneration * m.default_pct / 100 }));
  return missions.map(m => ({
    id: m.id, name: m.name,
    montant: remuneration * (Number(m.pct) || 0) / 100 * partAgenceMission(contrat, m.id) / 100,
  }));
}

export const missionDe = (missions: readonly MissionAcompte[], id: string): MissionAcompte | undefined =>
  missions.find(m => canonique(m.id) === canonique(id));

/** Contrat qui fait foi pour une affaire : le signé, à défaut le premier lié. */
export const contratDeLAffaire = <T extends { project_id?: string | null; status?: string | null }>(contrats: readonly T[], projectId?: string | null): T | undefined => {
  const lies = projectId ? contrats.filter(c => c.project_id === projectId) : [];
  return lies.find(c => c.status === 'Signé') ?? lies[0];
};
