// Pièces administratives des entreprises, sous-traitants et cotraitants.
// Logique pure, partagée par le serveur et les écrans : catalogue des pièces,
// statut DÉDUIT de chaque pièce (jamais saisi), échéances, relances et messages.

export const ROLES_TIERS = ['entreprise', 'sous_traitant', 'cotraitant'] as const;
export type RoleTiers = (typeof ROLES_TIERS)[number];
export const ROLE_TIERS_LABELS: Record<RoleTiers, string> = {
  entreprise: 'Entreprise', sous_traitant: 'Sous-traitant', cotraitant: 'Cotraitant',
};

export interface TypePiece {
  key: string;
  label: string;
  description: string;
  /** Durée de validité à compter de l'émission ; null : sans échéance. */
  validiteMois: number | null;
  /** Rôles pour lesquels la pièce est exigée par défaut. */
  requisPour: readonly RoleTiers[];
}

const TOUS = ROLES_TIERS;
const TRAVAUX = ['entreprise', 'sous_traitant'] as const;

export const TYPES_PIECES: readonly TypePiece[] = [
  { key: 'kbis', label: "Extrait Kbis ou attestation d'immatriculation", description: 'Extrait Kbis ou attestation du Registre national des entreprises.', validiteMois: 6, requisPour: TOUS },
  { key: 'urssaf', label: 'Attestation de vigilance URSSAF', description: 'Attestation de fourniture des déclarations et de paiement des cotisations, à renouveler tous les 6 mois.', validiteMois: 6, requisPour: TOUS },
  { key: 'fiscale', label: 'Attestation de régularité fiscale', description: 'Délivrée par le service des impôts.', validiteMois: 12, requisPour: TOUS },
  { key: 'travailleurs_etrangers', label: 'Liste des salariés étrangers soumis à autorisation de travail', description: "Liste nominative, ou attestation de non-emploi de salariés étrangers soumis à autorisation.", validiteMois: 6, requisPour: TRAVAUX },
  { key: 'decennale', label: "Attestation d'assurance décennale", description: 'Couvrant les travaux ou missions confiés.', validiteMois: 12, requisPour: TOUS },
  { key: 'rc_pro', label: 'Attestation de responsabilité civile professionnelle', description: 'Attestation en cours de validité.', validiteMois: 12, requisPour: TOUS },
  { key: 'conges_payes', label: 'Certificat de la caisse de congés payés du BTP', description: 'Certificat de la caisse CIBTP.', validiteMois: 12, requisPour: [] },
  { key: 'qualification', label: 'Qualification (Qualibat, Qualifelec, RGE)', description: 'Certificat de qualification en cours de validité.', validiteMois: 12, requisPour: [] },
  { key: 'ordre', label: "Attestation d'inscription à l'Ordre ou à un organisme professionnel", description: 'Pour les cotraitants de la maîtrise d’œuvre.', validiteMois: 12, requisPour: [] },
  { key: 'rib', label: 'Relevé d’identité bancaire', description: 'RIB au nom de la société.', validiteMois: null, requisPour: [] },
];

export const typePiece = (key: unknown): TypePiece | null =>
  TYPES_PIECES.find(t => t.key === key) ?? null;

export function piecesExigees(role: RoleTiers, surcharge?: unknown): string[] {
  if (Array.isArray(surcharge)) return TYPES_PIECES.filter(t => surcharge.includes(t.key)).map(t => t.key);
  return TYPES_PIECES.filter(t => t.requisPour.includes(role)).map(t => t.key);
}

export interface ReglagesTiers {
  reminder_enabled: boolean;
  reminder_interval_days: number;
  reminder_max: number;
  preavis_jours: number;
  instructions: string | null;
}

export const REGLAGES_TIERS_DEFAUT: ReglagesTiers = {
  reminder_enabled: true, reminder_interval_days: 7, reminder_max: 4, preavis_jours: 30, instructions: null,
};

const borne = (v: unknown, min: number, max: number, defaut: number): number => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : defaut;
};

export function normaliserReglages(brut: any): ReglagesTiers {
  const d = REGLAGES_TIERS_DEFAUT;
  return {
    reminder_enabled: brut?.reminder_enabled !== false,
    reminder_interval_days: borne(brut?.reminder_interval_days ?? d.reminder_interval_days, 2, 60, d.reminder_interval_days),
    reminder_max: borne(brut?.reminder_max ?? d.reminder_max, 0, 10, d.reminder_max),
    preavis_jours: borne(brut?.preavis_jours ?? d.preavis_jours, 7, 90, d.preavis_jours),
    instructions: typeof brut?.instructions === 'string' && brut.instructions.trim() ? brut.instructions.trim().slice(0, 4000) : null,
  };
}

// ── Dates (AAAA-MM-JJ) ───────────────────────────────────────────────────────

export function dateIso(v: unknown): string | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v)) return null;
  const jour = v.slice(0, 10);
  const d = new Date(`${jour}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === jour ? jour : null;
}

/** Ajoute des mois, en restant dans le mois d'arrivée (31/08 + 6 mois = 28/02). */
export function ajouterMois(jour: string, mois: number): string {
  const [a, m, j] = jour.split('-').map(Number);
  const dernier = new Date(Date.UTC(a, m - 1 + mois + 1, 0)).getUTCDate();
  return new Date(Date.UTC(a, m - 1 + mois, Math.min(j, dernier))).toISOString().slice(0, 10);
}

export const joursEntre = (de: string, a: string): number =>
  Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86_400_000);

/** Échéance retenue : celle portée sur la pièce, à défaut émission + durée de validité. */
export function echeance(type: string, emission: string | null, expiration: string | null): string | null {
  if (expiration) return expiration;
  const mois = typePiece(type)?.validiteMois;
  return emission && mois ? ajouterMois(emission, mois) : null;
}

export const formaterJour = (jour: string | null): string =>
  jour ? jour.split('-').reverse().join('/') : '';

// ── Statuts ──────────────────────────────────────────────────────────────────

export type StatutPiece = 'manquante' | 'a_verifier' | 'valide' | 'expire_bientot' | 'expiree' | 'refusee';
export type StatutTiers = 'non_conforme' | 'a_verifier' | 'a_renouveler' | 'conforme';

export interface DocumentTiers {
  id: string;
  doc_type: string;
  statut: 'a_verifier' | 'valide' | 'refuse';
  date_emission?: string | null;
  date_expiration?: string | null;
  uploaded_at?: string | null;
  commentaire?: string | null;
  name?: string;
}

export interface EtatPiece {
  type: string;
  label: string;
  requise: boolean;
  statut: StatutPiece;
  /** Échéance de la pièce en cours (valide ou périmée). */
  expire_le: string | null;
  commentaire: string | null;
}

export function etatPiece(type: string, requise: boolean, documents: DocumentTiers[], today: string, preavisJours: number): EtatPiece {
  const siens = documents.filter(d => d.doc_type === type)
    .sort((a, b) => String(a.uploaded_at || '').localeCompare(String(b.uploaded_at || '')));
  const valides = siens.filter(d => d.statut === 'valide')
    .map(d => echeance(type, dateIso(d.date_emission), dateIso(d.date_expiration)));
  const enCours = valides.filter(e => e === null || e >= today);
  const attente = siens.some(d => d.statut === 'a_verifier');
  const derniere = siens[siens.length - 1];
  const base = { type, label: typePiece(type)?.label ?? type, requise, commentaire: null as string | null };
  if (enCours.length) {
    const fin = enCours.includes(null) ? null : (enCours as string[]).sort().pop()!;
    const bientot = !!fin && joursEntre(today, fin) <= preavisJours;
    return { ...base, statut: bientot ? (attente ? 'a_verifier' : 'expire_bientot') : 'valide', expire_le: fin };
  }
  const perimee = (valides.filter(Boolean) as string[]).sort().pop() ?? null;
  if (attente) return { ...base, statut: 'a_verifier', expire_le: perimee };
  if (derniere?.statut === 'refuse') return { ...base, statut: 'refusee', expire_le: perimee, commentaire: derniere.commentaire ?? null };
  if (perimee) return { ...base, statut: 'expiree', expire_le: perimee };
  return { ...base, statut: 'manquante', expire_le: null };
}

/** Une ligne par pièce exigée, plus les pièces facultatives déjà déposées. */
export function etatDossier(exigees: string[], documents: DocumentTiers[], today: string, preavisJours: number): EtatPiece[] {
  return TYPES_PIECES
    .filter(t => exigees.includes(t.key) || documents.some(d => d.doc_type === t.key))
    .map(t => etatPiece(t.key, exigees.includes(t.key), documents, today, preavisJours));
}

export function statutTiers(pieces: EtatPiece[]): StatutTiers {
  const requises = pieces.filter(p => p.requise);
  if (requises.some(p => p.statut === 'manquante' || p.statut === 'expiree' || p.statut === 'refusee')) return 'non_conforme';
  if (pieces.some(p => p.statut === 'a_verifier')) return 'a_verifier';
  if (requises.some(p => p.statut === 'expire_bientot')) return 'a_renouveler';
  return 'conforme';
}

/** Ce que la société doit encore remettre (les pièces en attente d'avis ne dépendent plus d'elle). */
export const piecesARemettre = (pieces: EtatPiece[]): EtatPiece[] =>
  pieces.filter(p => p.requise && (p.statut === 'manquante' || p.statut === 'expiree' || p.statut === 'refusee' || p.statut === 'expire_bientot'));

export function libelleBesoin(p: EtatPiece): string {
  if (p.statut === 'manquante') return `${p.label} : à fournir`;
  if (p.statut === 'expiree') return `${p.label} : périmée depuis le ${formaterJour(p.expire_le)}`;
  if (p.statut === 'expire_bientot') return `${p.label} : expire le ${formaterJour(p.expire_le)}`;
  return `${p.label} : refusée${p.commentaire ? ` (${p.commentaire})` : ''}`;
}

/** Empreinte de la situation à signaler au responsable ; vide quand il n'y a rien à dire. */
export function signatureAlerte(pieces: EtatPiece[], sansReponse: boolean): string {
  const items = piecesARemettre(pieces).filter(p => p.statut !== 'manquante')
    .map(p => `${p.type}:${p.statut}:${p.expire_le ?? ''}`);
  if (sansReponse) items.push('sans_reponse');
  return items.sort().join('|');
}

export interface SuiviRelance {
  sent_at?: string | null;
  last_reminder_at?: string | null;
  reminder_count?: number | null;
}

/** Date de la prochaine relance automatique, ou null si aucune n'est prévue. */
export function prochaineRelance(suivi: SuiviRelance, reglages: ReglagesTiers, aRemettre: number): Date | null {
  if (!reglages.reminder_enabled || !aRemettre || !suivi.sent_at) return null;
  if ((suivi.reminder_count ?? 0) >= reglages.reminder_max) return null;
  const dernier = new Date(suivi.last_reminder_at || suivi.sent_at).getTime();
  return new Date(dernier + reglages.reminder_interval_days * 86_400_000);
}

// ── Messages ─────────────────────────────────────────────────────────────────

const echapper = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export interface ParamsMessage {
  cabinet: string;
  societe: string;
  lien: string;
  besoins: string[];
  instructions: string | null;
  relance: boolean;
  numero: number;
}

export function construireMessage(p: ParamsMessage): { subject: string; html: string } {
  const objet = p.relance
    ? `Relance ${p.numero} : pièces administratives à transmettre (${p.cabinet})`
    : `Pièces administratives à transmettre (${p.cabinet})`;
  const html = [
    '<p>Bonjour,</p>',
    p.relance
      ? `<p>Sauf erreur de notre part, les pièces administratives suivantes de <strong>${echapper(p.societe)}</strong> restent à transmettre ou à renouveler :</p>`
      : `<p>Dans le cadre de nos opérations, merci de transmettre les pièces administratives suivantes de <strong>${echapper(p.societe)}</strong> :</p>`,
    `<ul>${p.besoins.map(b => `<li>${echapper(b)}</li>`).join('')}</ul>`,
    p.instructions ? `<p>${echapper(p.instructions).replace(/\n/g, '<br>')}</p>` : '',
    `<p><a href="${echapper(p.lien)}">Déposer mes documents</a> (lien personnel, sans compte à créer).</p>`,
    `<p>Cordialement,<br>${echapper(p.cabinet)}</p>`,
  ].join('\n');
  return { subject: objet, html };
}
