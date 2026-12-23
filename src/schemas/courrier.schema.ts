// Valide POST /api/courriers et PUT /api/courriers/:id. Source unique du vocabulaire du registre.
import { z } from 'zod';

export const COURRIER_SENS = ['entrant', 'sortant'] as const;
export const COURRIER_STATUTS = ['a_traiter', 'en_cours', 'traite'] as const;
export const COURRIER_MODES = ['simple', 'suivi', 'recommande_ar', 'main_propre', 'autre'] as const;
export const COURRIER_ISSUES = ['distribue', 'refuse', 'non_reclame'] as const;

/** Date réelle au format YYYY-MM-DD (refuse 2026-02-31, que Postgres rejetterait en 500). */
const jour = z.string().refine(
  v => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v),
  'date au format YYYY-MM-DD attendue',
);
const jourFacultatif = z.union([jour, z.literal('')]).nullish();
const texte = (max: number) => z.string().trim().max(max).nullish();

export const createCourrierSchema = z.object({
  sens: z.enum(COURRIER_SENS),
  date_courrier: jour,
  objet: z.string().trim().min(1, 'objet requis').max(500),
  notes: texte(10_000),
  correspondant_nom: texte(300),
  correspondant_societe: texte(300),
  contact_id: z.string().nullish(),
  project_id: z.string().nullish(),
  responsable_id: z.string().nullish(),
  statut: z.enum(COURRIER_STATUTS).optional(),
  reponse_avant: jourFacultatif,
  mode_envoi: z.enum(COURRIER_MODES).optional(),
  numero_suivi: texte(60),
  affranchissement: z.number().min(0).max(100_000).nullish(),
  date_depot: jourFacultatif,
  date_presentation: jourFacultatif,
  issue: z.enum(COURRIER_ISSUES).nullish(),
  date_issue: jourFacultatif,
  date_ar: jourFacultatif,
});

// Le sens et le numéro sont figés à la création : la liste blanche de la route les ignore.
export const updateCourrierSchema = createCourrierSchema.omit({ sens: true }).partial().extend({
  /** `updated_at` lu par l'écran : refuse d'écraser la saisie d'un collègue (409 DOC_STALE). */
  base_updated_at: z.string().optional(),
});
