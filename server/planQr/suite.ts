// Indice en vigueur d'un plan imprimé. Logique pure, testée sans base.
//
// L'erreur à ne jamais commettre est de déclarer « à jour » un plan remplacé : en cas de doute sur la suite
// (indice intermédiaire supprimé), on rapproche les plans orphelins de même nom.

export interface PlanSuite {
  id: string;
  name: string;
  index?: string | null;
  version?: number | null;
  parent_id?: string | null;
  uploaded_at: string;
  file_url?: string;
}

export interface LienPlan {
  plan_id: string;
  anchor_plan_id: string;
  plan_name: string;
}

export type StatutPlan = 'a_jour' | 'perime' | 'retire';

const rang = (p: PlanSuite) => p.version ?? 1;
const temps = (p: PlanSuite) => new Date(p.uploaded_at).getTime() || 0;

/** Tous les plans reliés (par « nouvel indice ») au plan imprimé, présents dans l'affaire. */
export function suiteDuPlan<T extends PlanSuite>(plans: T[], lien: LienPlan): T[] {
  const presents = new Set(plans.map(p => p.id));
  const ids = new Set([lien.plan_id, lien.anchor_plan_id]);
  const noms = new Set([lien.plan_name, ...plans.filter(p => ids.has(p.id)).map(p => p.name)]);
  const orphelin = (p: T) => !!p.parent_id && !presents.has(p.parent_id);
  for (let avant = -1; avant !== ids.size;) {
    avant = ids.size;
    for (const p of plans) {
      const relie = ids.has(p.id) || (!!p.parent_id && ids.has(p.parent_id)) || (orphelin(p) && noms.has(p.name));
      if (!relie) continue;
      ids.add(p.id);
      noms.add(p.name);
      if (p.parent_id) ids.add(p.parent_id);
    }
  }
  return plans.filter(p => ids.has(p.id));
}

export function etatDuPlan<T extends PlanSuite>(plans: T[], lien: LienPlan): { statut: StatutPlan; enVigueur: T | null } {
  const [enVigueur] = suiteDuPlan(plans, lien).sort((a, b) => rang(b) - rang(a) || temps(b) - temps(a));
  if (!enVigueur) return { statut: 'retire', enVigueur: null };
  return { statut: enVigueur.id === lien.plan_id ? 'a_jour' : 'perime', enVigueur };
}
