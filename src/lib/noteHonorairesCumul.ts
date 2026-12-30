// Cumul facturé par TOUT le groupement sur les notes d'honoraires. Les
// honoraires du contrat (`projects.remuneration`) sont ceux de l'équipe
// entière : les rapporter à la seule part de l'agence donnait un avancement
// trop bas et un « reste à facturer » qui ne tombait jamais à zéro.
import { arrondiCentime } from './invoiceTotals';

interface IntervenantNote { montant_ht?: number | string | null; payeur?: string | null; paiement_direct_moa?: boolean | null }
export interface NotePourCumul {
  montant_ht?: number | string | null;
  cotraitants_facturation?: IntervenantNote[] | null;
  sous_traitants_facturation?: IntervenantNote[] | null;
}

const nombre = (v: unknown) => Number(v) || 0;
export const paieParMoa = (st: Pick<IntervenantNote, 'payeur' | 'paiement_direct_moa'>) => (st.payeur ?? (st.paiement_direct_moa ? 'moa' : 'agence')) === 'moa';

/**
 * HT d'une note pour l'équipe : agence, cotraitants, et sous-traitants réglés
 * en direct par le maître d'ouvrage. Un sous-traitant réglé par un membre est
 * déjà compris dans le montant de ce membre.
 */
export const montantGroupementNote = (note: NotePourCumul): number => arrondiCentime(
  nombre(note.montant_ht)
  + (note.cotraitants_facturation ?? []).reduce((s, ct) => s + nombre(ct.montant_ht), 0)
  + (note.sous_traitants_facturation ?? []).filter(paieParMoa).reduce((s, st) => s + nombre(st.montant_ht), 0),
);

export const cumulGroupement = (notes: readonly NotePourCumul[]): number =>
  arrondiCentime(notes.reduce((s, n) => s + montantGroupementNote(n), 0));

/** Part des honoraires de l'équipe déjà facturée, en pour cent, de 0 à 100. */
export const pctCumulGroupement = (notes: readonly NotePourCumul[], honorairesEquipe: number): number =>
  honorairesEquipe > 0 ? Math.min(100, arrondiCentime(cumulGroupement(notes) / honorairesEquipe * 100)) : 0;
