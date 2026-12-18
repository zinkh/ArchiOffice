// Répartition des honoraires d'un contrat MOE, mission par mission, entre
// l'agence et ses cotraitants. La proposition fixe une part par mission (une
// esquisse à 60/40, un APS à 50/50...) : le contrat la conserve dans
// `ContratCotraitant.parts_missions` et `ContratMOEMission.part_agence`, et la
// note d'honoraires en repart. `fee_pct`, part globale du cotraitant, ne sert
// plus que de repli pour un contrat saisi à la main ou une mission ajoutée
// après coup.

const pct = (v: unknown): number | undefined => {
  const n = Number(v);
  return v !== null && v !== undefined && v !== '' && Number.isFinite(n) ? n : undefined;
};

interface MissionAvecParts {
  id?: string;
  percentages?: Record<string, number> | null;
}

/**
 * Parts d'un membre (contact du cotraitant) sur chaque mission de la
 * proposition. Une mission où il n'apparaît pas vaut 0 : la proposition l'a
 * explicitement écarté de cette mission. Sans `contactId`, rien n'est relu.
 */
export function partsMissionsDeContact(
  missions: MissionAvecParts[] | undefined,
  contactId: string | null | undefined,
): Record<string, number> | undefined {
  if (!contactId || !Array.isArray(missions) || missions.length === 0) return undefined;
  const out: Record<string, number> = {};
  for (const m of missions) {
    if (!m?.id) continue;
    out[m.id] = pct(m.percentages?.[contactId]) ?? 0;
  }
  return out;
}

/** Part de l'agence sur une mission de la proposition (`percentages.architect`). */
export function partAgenceDeMission(m: MissionAvecParts | undefined): number | undefined {
  return pct(m?.percentages?.architect);
}

/** Part contractuelle d'un cotraitant sur une mission. */
export function partCotraitantMission(ct: any, missionId: string): number {
  return pct(ct?.parts_missions?.[missionId]) ?? pct(ct?.fee_pct) ?? 0;
}

/**
 * Part contractuelle de l'agence sur une mission : celle reprise de la
 * proposition, sinon le solde des parts des cotraitants sur cette mission.
 */
export function partAgenceMission(contrat: any, missionId: string): number {
  const mission = (contrat?.missions_list || []).find((m: any) => m?.id === missionId);
  const reprise = pct(mission?.part_agence);
  if (reprise !== undefined) return reprise;
  const cotraitants: any[] = contrat?.cotraitants || [];
  return Math.max(0, 100 - cotraitants.reduce((s, ct) => s + partCotraitantMission(ct, missionId), 0));
}
