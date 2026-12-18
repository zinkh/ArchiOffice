// ── Complétude d'une offre poste par poste (module ACT, F4) ──────────────────────────────────────────────
// Une entreprise qui saisit ou remet un bordereau ne chiffre pas toujours tous les postes du DPGF de référence
// (exemple GEA, lot 7 : plusieurs postes sans prix). Son total, plus bas que celui des autres, ne dit alors rien du
// vrai prix du lot : l'offre ne doit ni être classée ni passer pour moins-disante tant qu'elle n'est pas complétée.
//
// Cette fonction compare les prix d'une entreprise aux articles de BASE du lot du document de référence :
//  - un prix numérique (0 compris) ou « pour mémoire » (`null`) vaut réponse : l'entreprise a vu le poste ;
//  - un article absent de `prix` (`undefined`) est MANQUANT ;
//  - les articles hors base (options, PSE, variantes) ne sont jamais exigés ;
//  - les articles de quantité nulle ne sont pas exigés non plus (rien à chiffrer).
// Le résultat alimente le signalement automatique `incomplete` (actRegularite.ts), levable par un motif écrit,
// et l'assistant de régularisation (F3). Aucun montant n'est inventé : la valeur estimée des postes manquants est
// donnée à titre indicatif, jamais ajoutée au total de l'offre.
import type { Lot } from '../types/dpgf';
import { chapitresDuLot, estHorsBase, type PrixSaisi } from './comparatifPrix';

export interface PosteManquant {
  id: string;
  code: string;
  titre: string;
  chapitre: string;
  unite: string;
  quantite: number;
  /** Estimation du maître d'œuvre pour ce poste (P.U. x quantité), indicative. */
  estimation: number;
}

export interface Completude {
  /** Articles de base à chiffrer dans le lot. */
  attendus: number;
  /** Articles ayant une réponse (prix ou pour mémoire). */
  repondus: number;
  manquants: PosteManquant[];
  /** Part des articles attendus qui ont une réponse, de 0 à 1 (1 quand il n'y a rien à chiffrer). */
  couverture: number;
  /** Valeur estimée des postes manquants, indicative. */
  estimationManquante: number;
  /** Vrai quand au moins un poste attendu n'a aucune réponse. */
  incomplete: boolean;
  /** Vrai tant que l'entreprise n'a chiffré AUCUN article : le lot n'est pas saisi poste par poste, rien à contrôler. */
  aucunPrix: boolean;
}

/** Contrôle la complétude des prix d'une entreprise sur le lot du document de référence. */
export function controlerCompletude(lot: Lot, prix: Record<string, PrixSaisi>): Completude {
  const manquants: PosteManquant[] = [];
  let attendus = 0;
  let repondus = 0;
  let estimationManquante = 0;
  for (const c of chapitresDuLot(lot)) {
    for (const l of c.lignes) {
      if (estHorsBase(l) || !(l.quantite > 0)) continue;
      attendus++;
      if (prix[l.id] !== undefined) { repondus++; continue; }
      const estimation = (l.prixUnitaire || 0) * l.quantite;
      estimationManquante += estimation;
      manquants.push({
        id: l.id, code: l.numero ?? '', titre: l.designation ?? '', chapitre: c.titre, unite: l.unite ?? '',
        quantite: l.quantite, estimation,
      });
    }
  }
  return {
    attendus,
    repondus,
    manquants,
    couverture: attendus === 0 ? 1 : repondus / attendus,
    estimationManquante,
    incomplete: manquants.length > 0,
    aucunPrix: repondus === 0,
  };
}

/** Motif du signalement automatique « offre incomplète », qui cite les postes manquants (les premiers seulement). */
export function motifIncomplete(c: Completude, lotLibelle: string, max = 5): string {
  const n = c.manquants.length;
  const liste = c.manquants.slice(0, max).map(p => [p.code, p.titre].filter(Boolean).join(' ')).join(', ');
  const suite = n > max ? ` et ${n - max} autre${n - max > 1 ? 's' : ''}` : '';
  return `Offre incomplète, ${lotLibelle} : ${n} poste${n > 1 ? 's' : ''} sur ${c.attendus} sans prix (${liste}${suite}).`;
}
