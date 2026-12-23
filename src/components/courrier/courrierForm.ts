import type { Courrier } from '../../types';

/** Valeurs du formulaire : tout est texte, vide = non renseigné. */
export const CHAMPS_FORMULAIRE = [
  'date_courrier', 'objet', 'notes', 'correspondant_nom', 'correspondant_societe', 'contact_id', 'project_id', 'responsable_id',
  'statut', 'reponse_avant', 'mode_envoi', 'numero_suivi', 'affranchissement', 'date_depot', 'date_presentation', 'issue', 'date_issue', 'date_ar',
] as const;
export type ChampCourrier = (typeof CHAMPS_FORMULAIRE)[number];
export type FormulaireCourrier = Record<ChampCourrier, string>;

export function versFormulaire(c: Partial<Courrier>): FormulaireCourrier {
  return Object.fromEntries(CHAMPS_FORMULAIRE.map(champ => {
    const v = c[champ];
    return [champ, v == null ? '' : String(v)];
  })) as FormulaireCourrier;
}

/** Seuls les champs modifiés partent au serveur : la saisie d'un collègue sur un autre champ n'est pas réécrite. */
export function champsModifies(form: FormulaireCourrier, base: FormulaireCourrier): Record<string, unknown> {
  return Object.fromEntries(CHAMPS_FORMULAIRE.filter(c => form[c] !== base[c]).map(c => [c, valeur(c, form[c])]));
}

export function versCorps(form: FormulaireCourrier): Record<string, unknown> {
  return Object.fromEntries(CHAMPS_FORMULAIRE.map(c => [c, valeur(c, form[c])]));
}

function valeur(champ: ChampCourrier, v: string): unknown {
  const texte = v.trim();
  if (!texte) return champ === 'objet' ? '' : null;
  return champ === 'affranchissement' ? Number(texte.replace(',', '.')) : texte;
}
