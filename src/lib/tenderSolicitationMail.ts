// Demande de collaboration (sollicitation d'un cotraitant) : pièces du DCE proposées en pièces
// jointes et phrases ajoutées au message. Pur, sans réseau.
import { isPlatformHome } from '../../shared/dceUrl';
import { normalizeWebLink } from '../../shared/webLink';
import { MAX_EMAIL_TOTAL_BYTES, type AttachableDocument } from './emailAttachments';

/** Même plafond que le serveur (server/emailAttachments.ts). */
export const MAX_PIECES_PAR_MESSAGE = 20;

export interface PieceDce extends AttachableDocument {
  category?: string | null;
  size_bytes?: number | null;
}

const sansAccent = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** « 01_RC phase candidature.pdf », « Règlement de la consultation.pdf » ; jamais « RCP » ni « marché ». */
export function estReglementConsultation(nom: string): boolean {
  const n = sansAccent(nom);
  return /reglement.{0,8}consultation/.test(n) || /(^|[^a-z])rc([^a-z]|$)/.test(n);
}

/** Fichier de verrouillage laissé par Word ou Excel (« ~$programme.docx ») : jamais une pièce. */
const estTemporaire = (nom: string) => nom.startsWith('~$');

/** Pièces du DCE déposées sur l'appel d'offres, RC en tête puis ordre alphabétique. */
export function piecesDuDce(documents: readonly PieceDce[]): PieceDce[] {
  return documents
    .filter(d => !estTemporaire(d.name) && ((d.category || '').trim().toUpperCase() === 'DCE' || estReglementConsultation(d.name)))
    .sort((a, b) => Number(estReglementConsultation(b.name)) - Number(estReglementConsultation(a.name))
      || a.name.localeCompare(b.name, 'fr', { numeric: true }));
}

export const poidsPieces = (pieces: readonly PieceDce[]): number => pieces.reduce((s, p) => s + (Number(p.size_bytes) || 0), 0);

export const tropPourUnMessage = (octets: number, nombre: number): boolean =>
  octets > MAX_EMAIL_TOTAL_BYTES || nombre > MAX_PIECES_PAR_MESSAGE;

/** Tout le DCE s'il tient dans un message, sinon le RC seul (le reste passe par le lien). */
export function selectionParDefaut(pieces: readonly PieceDce[]): string[] {
  const retenues = tropPourUnMessage(poidsPieces(pieces), pieces.length)
    ? pieces.filter(p => estReglementConsultation(p.name))
    : pieces;
  return retenues.map(p => p.id);
}

function phrasePieces(pieces: readonly PieceDce[]): string | null {
  const rc = pieces.some(p => estReglementConsultation(p.name));
  const autres = pieces.filter(p => !estReglementConsultation(p.name)).length;
  if (!pieces.length) return null;
  const pluriel = autres > 1 ? 's' : '';
  const suite = `${autres} ${rc ? `autre${pluriel} ` : ''}pièce${pluriel} du dossier de consultation (DCE)`;
  if (rc && autres) return `Vous trouverez ci-joint le règlement de la consultation (RC) et ${suite}.`;
  return `Vous trouverez ci-joint ${rc ? 'le règlement de la consultation (RC)' : suite}.`;
}

function phraseLien(dceUrl: string | null | undefined): string | null {
  const url = normalizeWebLink(dceUrl);
  if (!url) return null;
  return isPlatformHome(url)
    ? `Le dossier de consultation est à retirer sur le profil d'acheteur : ${url}`
    : `Le dossier de consultation complet est disponible à cette adresse : ${url}`;
}

/** Ajoute les phrases avant la formule de politesse du modèle, ou à la fin s'il n'y en a pas. */
export function completerMessage(texte: string, pieces: readonly PieceDce[], dceUrl?: string | null): string {
  const ajout = [phrasePieces(pieces), phraseLien(dceUrl)].filter(Boolean).join('\n');
  if (!ajout) return texte;
  const lignes = texte.split('\n');
  const politesse = lignes.findLastIndex(l => /^\s*(bien\s+)?(cordialement|salutations|sinceres salutations)/.test(sansAccent(l)));
  if (politesse < 0) return `${texte.trimEnd()}\n\n${ajout}`;
  return `${lignes.slice(0, politesse).join('\n').trimEnd()}\n\n${ajout}\n\n${lignes.slice(politesse).join('\n')}`.trimStart();
}
