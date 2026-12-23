// Logique pure du registre du courrier : numéro, état affiché, échéances et filtres.
// Partagée par l'écran, les exports et le serveur (rappels). Tests : src/lib/__tests__/courriers.test.ts.
import type { Courrier } from '../types';

/** Délai après le dépôt au-delà duquel un AR non revenu déclenche un rappel. */
export const DELAI_RAPPEL_AR_JOURS = 15;

export type EtatCourrier =
  | 'a_deposer' | 'attente_ar' | 'ar_recu' | 'refuse' | 'non_reclame'
  | 'attente_decharge' | 'decharge_signee' | 'reponse_attendue' | 'a_traiter' | 'en_cours' | 'traite';

export const jourIso = (d: Date = new Date()): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export function ajouterJours(jour: string, n: number): string {
  const d = new Date(`${jour.slice(0, 10)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** « S-2026-031 » : sens, année, numéro d'ordre. */
export function referenceCourrier(c: Pick<Courrier, 'sens' | 'annee' | 'numero'>): string {
  return `${c.sens === 'sortant' ? 'S' : 'E'}-${c.annee}-${String(c.numero).padStart(3, '0')}`;
}

type Suivi = Pick<Courrier, 'sens' | 'mode_envoi' | 'statut' | 'date_depot' | 'date_ar' | 'issue' | 'reponse_avant'>;

/** Un recommandé AR sortant déposé, dont ni l'avis ni un refus ou un retour n'est connu. */
export function arAttendu(c: Suivi): boolean {
  return c.sens === 'sortant' && c.mode_envoi === 'recommande_ar' && !!c.date_depot && !c.date_ar
    && c.issue !== 'refuse' && c.issue !== 'non_reclame';
}

export function dateRappelAr(c: Suivi): string | null {
  return arAttendu(c) ? ajouterJours(c.date_depot as string, DELAI_RAPPEL_AR_JOURS) : null;
}

export function arEnRetard(c: Suivi, today: string): boolean {
  const limite = dateRappelAr(c);
  return !!limite && limite <= today;
}

/** L'échéance de réponse ne compte que tant que le courrier n'est pas traité. */
export function reponseAttendue(c: Suivi): boolean {
  return !!c.reponse_avant && c.statut !== 'traite';
}

export function reponseEnRetard(c: Suivi, today: string): boolean {
  return reponseAttendue(c) && (c.reponse_avant as string).slice(0, 10) < today;
}

/** L'état montré dans le registre : le suivi postal d'un envoi d'abord, sinon l'avancement. */
export function etatCourrier(c: Suivi): EtatCourrier {
  if (c.sens === 'sortant' && c.mode_envoi === 'recommande_ar') {
    if (c.issue === 'refuse' || c.issue === 'non_reclame') return c.issue;
    if (c.date_ar) return 'ar_recu';
    return c.date_depot ? 'attente_ar' : 'a_deposer';
  }
  if (c.sens === 'sortant' && c.mode_envoi === 'main_propre') return c.date_ar ? 'decharge_signee' : 'attente_decharge';
  return reponseAttendue(c) ? 'reponse_attendue' : c.statut;
}

/** Page de suivi de La Poste, ou null sans numéro exploitable. */
export function lienSuiviLaPoste(numero: string | null | undefined): string | null {
  const code = (numero || '').replace(/\s/g, '').toUpperCase();
  return /^[A-Z0-9]{8,20}$/.test(code) ? `https://www.laposte.fr/outils/suivre-vos-envois?code=${code}` : null;
}

export type VueCourrier = 'tout' | 'entrant' | 'sortant' | 'recommandes';

export interface FiltresCourrier {
  vue: VueCourrier;
  recherche: string;
  /** 'all' ou l'identifiant d'une affaire. */
  affaire: string;
  mode: string;
  etat: string;
  /** 'all', une année (« 2026 ») ou un mois (« 2026-12 »), d'après la date du courrier. */
  periode: string;
}

export const FILTRES_COURRIER: FiltresCourrier = { vue: 'tout', recherche: '', affaire: 'all', mode: 'all', etat: 'all', periode: 'all' };

const sansAccents = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function filtrerCourriers(courriers: Courrier[], f: FiltresCourrier): Courrier[] {
  const cherche = sansAccents(f.recherche.trim());
  const chercheCompacte = cherche.replace(/\s/g, '');
  return courriers.filter(c => {
    if (f.vue === 'recommandes' ? c.mode_envoi !== 'recommande_ar' : f.vue !== 'tout' && c.sens !== f.vue) return false;
    if (f.affaire !== 'all' && c.project_id !== f.affaire) return false;
    if (f.mode !== 'all' && c.mode_envoi !== f.mode) return false;
    if (f.etat !== 'all' && etatCourrier(c) !== f.etat) return false;
    if (f.periode !== 'all' && !c.date_courrier.startsWith(f.periode)) return false;
    if (!cherche) return true;
    const texte = sansAccents([referenceCourrier(c), c.objet, c.correspondant_nom, c.correspondant_societe, c.notes].filter(Boolean).join(' '));
    // Le numéro de recommandé se tape avec ou sans espaces.
    return texte.includes(cherche) || sansAccents(c.numero_suivi || '').replace(/\s/g, '').includes(chercheCompacte);
  });
}

export function trierCourriers(courriers: Courrier[]): Courrier[] {
  return [...courriers].sort((a, b) =>
    b.date_courrier.localeCompare(a.date_courrier) || (b.created_at || '').localeCompare(a.created_at || ''));
}

export interface SyntheseCourrier { arAttendus: number; arEnRetard: number; retournes: number; reponses: number; reponsesEnRetard: number }

/** Ce qu'il faut surveiller. Un pli refusé ou non réclamé compte tant que le courrier n'est pas traité. */
export function syntheseCourriers(courriers: Courrier[], today: string): SyntheseCourrier {
  const compte = (test: (c: Courrier) => boolean) => courriers.filter(test).length;
  return {
    arAttendus: compte(arAttendu),
    arEnRetard: compte(c => arEnRetard(c, today)),
    retournes: compte(c => (c.issue === 'refuse' || c.issue === 'non_reclame') && c.statut !== 'traite'),
    reponses: compte(reponseAttendue),
    reponsesEnRetard: compte(c => reponseEnRetard(c, today)),
  };
}
