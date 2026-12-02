// ── Analyse détaillée des offres (module ACT) ────────────────────────────────
// Les commentaires que le maître d'œuvre ajoute à l'analyse : par offre (analyse financière, analyse technique,
// conclusion, pistes d'économie) et par lot (négociations, propositions). Ils alimentent la version DÉTAILLÉE du RAO.
// Tout vit dans la consultation (jsonb) sous des clés facultatives : aucune migration, une consultation ancienne reste valide.

export type PropositionMoe = 'attribution' | 'negociation' | 'relance' | 'infructueux' | 'autre';

export const PROPOSITIONS_MOE: Record<PropositionMoe, string> = {
  attribution: 'Attribution',
  negociation: 'Négociation avec mise au point du marché',
  relance: 'Relance',
  infructueux: 'Lot infructueux',
  autre: 'Autre (voir le texte)',
};

/** Commentaires d'une offre, portés par l'offre elle-même (`Offre`). */
export interface AnalyseOffre {
  analyse_financiere?: string;
  analyse_technique?: string;
  conclusion?: string;
  pistes_economie?: string;
}

export const CHAMPS_ANALYSE_OFFRE: { cle: keyof AnalyseOffre; libelle: string; aide: string }[] = [
  { cle: 'analyse_financiere', libelle: 'Analyse financière', aide: "Quantités modifiées, postes dont le prix paraît très élevé ou très bas, écart à l'estimation." },
  { cle: 'analyse_technique', libelle: 'Analyse technique', aide: 'Mémoire technique, pièces manquantes, fiches techniques fournies ou non.' },
  { cle: 'conclusion', libelle: 'Conclusion', aide: "Offre recevable, irrégulière, écart de prix important par rapport à l'estimation..." },
  { cle: 'pistes_economie', libelle: "Pistes d'économie", aide: 'Variantes ou modifications de prestations qui feraient baisser le prix.' },
];

/** Analyse d'un lot (`Consultation.analyses_lots`, par identifiant de lot). */
export interface AnalyseLot {
  /** Ce que la négociation doit porter (prix élevés à confirmer, fiches techniques à compléter...). */
  negociations?: string;
  proposition_moe?: PropositionMoe;
  /** Précisions sur la proposition de la maîtrise d'œuvre (variantes à demander, lot à relancer en procédure adaptée...). */
  proposition_moe_texte?: string;
  /** Décision de la commission d'attribution, quand elle est prise. */
  proposition_commission?: string;
}

/** Un texte saisi, découpé en paragraphes (lignes vides) ; une ligne qui commence par « - » devient une puce. */
export interface BlocTexte { puce: boolean; texte: string }

export function blocsDeTexte(texte?: string): BlocTexte[] {
  return (texte ?? '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean)
    .map(l => (/^[-•*]\s+/.test(l) ? { puce: true, texte: l.replace(/^[-•*]\s+/, '') } : { puce: false, texte: l }));
}

export const aDuTexte = (t?: string) => !!t && t.trim().length > 0;
