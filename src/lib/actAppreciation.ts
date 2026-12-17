// ── Rédaction assistée des appréciations (ACT, étape 4, F6) ──────────────────
// Le modèle ne reçoit QUE ce que l'architecte a saisi (notes, barèmes, observations) : il met en forme, il n'invente rien.
// Sa réponse est une PROPOSITION : elle n'est jamais enregistrée par le serveur. Le texte n'entre dans l'offre
// (`analyse_technique`) que sur une action explicite de la personne (« Insérer »), qui peut l'avoir modifié avant.
import type { LigneSousCritere } from './actSousCriteres';
import { mentionBonusVisite } from './actSousCriteres';

export const OBSERVATIONS_MAX = 3000;
export const PROPOSITION_MAX = 4000;

export interface DemandeAppreciation {
  entreprise: string;
  lot: string;
  critere: { nom: string; points: number; points_max: number };
  /** Sous-critères notés (vide si le critère est noté directement). */
  sous_criteres: { nom: string; memoire: number; bonus: number; total: number; points_max: number; mention_bonus: string | null }[];
  /** Éléments factuels relevés par l'architecte dans le mémoire (texte libre). */
  observations: string;
}

/** Demande à envoyer au serveur, construite depuis le détail calculé du critère. */
export function demandeDepuisDetail(
  entreprise: string, lot: string, critere: { nom: string; points: number; points_max: number },
  lignes: LigneSousCritere[], observations: string,
): DemandeAppreciation {
  return {
    entreprise, lot, critere,
    sous_criteres: lignes.map(l => ({
      nom: l.sous.nom, memoire: l.memoire, bonus: l.bonus, total: l.total, points_max: l.sous.points_max, mention_bonus: mentionBonusVisite(l),
    })),
    observations,
  };
}

/** Validation d'une demande reçue par le serveur : message d'erreur, ou null si elle est recevable. */
export function validerDemande(d: any): string | null {
  if (!d || typeof d !== 'object') return 'Demande illisible.';
  if (typeof d.entreprise !== 'string' || !d.entreprise.trim()) return 'Entreprise requise.';
  if (typeof d.critere?.nom !== 'string' || !d.critere.nom.trim()) return 'Critère requis.';
  if (!Number.isFinite(Number(d.critere?.points)) || !Number.isFinite(Number(d.critere?.points_max)) || Number(d.critere.points_max) <= 0) return 'Note du critère invalide.';
  if (!Array.isArray(d.sous_criteres) || d.sous_criteres.length > 20) return 'Sous-critères invalides.';
  if (typeof d.observations !== 'string' || !d.observations.trim()) return 'Saisissez d\'abord vos observations sur le mémoire : la rédaction ne repose que sur elles.';
  if (d.observations.length > OBSERVATIONS_MAX) return `Observations trop longues (${OBSERVATIONS_MAX} caractères au plus).`;
  return null;
}

const nettoyer = (s: unknown, max = 300) => String(s ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max);

/** Consigne envoyée au modèle. Les notes sont des faits fournis ; le bonus de visite est cité comme élément extérieur au mémoire. */
export function construireConsigne(d: DemandeAppreciation): string {
  const lignes = d.sous_criteres.map(s => {
    const detail = s.bonus > 0
      ? `${s.memoire} pour le mémoire + ${s.bonus} de bonus de visite (extérieur au mémoire) = ${s.total}`
      : `${s.total}`;
    return `- ${nettoyer(s.nom)} : ${detail} sur ${s.points_max}${s.mention_bonus ? ` (${nettoyer(s.mention_bonus, 400)})` : ''}`;
  });
  return [
    'Tu rédiges, pour un rapport d\'analyse des offres d\'architecte, l\'appréciation du critère ci-dessous.',
    'Règles impératives :',
    '- Appuie-toi UNIQUEMENT sur les notes et les observations fournies. N\'invente aucun fait, aucun chiffre, aucune référence, aucun nom.',
    '- Si les observations ne permettent pas de justifier un point, ne le justifie pas.',
    '- Le bonus de visite de site, s\'il existe, récompense la visite et non le mémoire : ne l\'attribue jamais à la qualité du mémoire.',
    '- Style sobre et factuel, français, sans tiret long, trois à six phrases au plus, sans titre ni liste, sans formule d\'introduction.',
    '- Réponds par le seul texte de l\'appréciation.',
    '',
    `Entreprise : ${nettoyer(d.entreprise, 120)}`,
    d.lot ? `Lot : ${nettoyer(d.lot, 120)}` : '',
    `Critère : ${nettoyer(d.critere.nom, 120)}, note ${d.critere.points} sur ${d.critere.points_max}`,
    ...(lignes.length ? ['Sous-critères :', ...lignes] : []),
    '',
    'Observations de l\'architecte sur le mémoire (seule source des faits) :',
    '"""',
    nettoyer(d.observations, OBSERVATIONS_MAX).replace(/"""/g, '"'),
    '"""',
  ].filter(l => l !== '').join('\n');
}

/** Texte renvoyé au client : nettoyé des balises de mise en forme et borné. */
export function nettoyerProposition(texte: string): string {
  return texte.replace(/^```[a-z]*\s*|\s*```$/gi, '').replace(/[\u2013\u2014]/g, ' : ').trim().slice(0, PROPOSITION_MAX);
}
