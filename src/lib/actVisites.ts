import { instantParis, jourParis } from './actDateLimite';

export interface CreneauVisite { id: string; date_heure: string }
export type PresenceVisite = 'prevue' | 'confirmee' | 'presente' | 'absente';
export interface EntrepriseVisite {
  id: string; lots_ids: string[]; visite_creneau_id?: string; visite_presence?: PresenceVisite;
  /** Créneau cité dans le dernier message de convocation (ou d'envoi du DCE) et date de ce message. */
  visite_convoquee_creneau_id?: string;
  visite_convoquee_le?: string;
}

/** Lieu et consignes de la visite, saisis une fois pour toute la consultation. */
export interface VisiteSite { lieu?: string; consignes?: string }

/** Ce que le message dit de la visite à une entreprise (dates déjà mises en forme). */
export interface BlocVisite { creneaux: string[]; assigne: boolean; lieu?: string; consignes?: string }

/** L'entreprise a effectué la visite : un créneau lui est affecté et sa présence est pointée « présente ». */
export function aDejaVisite(e: Pick<EntrepriseVisite, 'visite_creneau_id' | 'visite_presence'>): boolean {
  return !!e.visite_creneau_id && e.visite_presence === 'presente';
}

export interface LigneVisiteEffectuee<E> { entreprise: E; creneau: CreneauVisite }

/** Entreprises ayant fait la visite, avec le créneau (donc la date), classées par date puis par nom. */
export function entreprisesAyantVisite<E extends EntrepriseVisite & { nom: string }>(
  entreprises: E[], creneaux: CreneauVisite[],
): LigneVisiteEffectuee<E>[] {
  const lignes: LigneVisiteEffectuee<E>[] = [];
  const vues = new Set<string>();
  for (const entreprise of entreprises) {
    if (!aDejaVisite(entreprise) || vues.has(entreprise.id)) continue;
    const creneau = creneaux.find(c => c.id === entreprise.visite_creneau_id);
    if (!creneau) continue;
    vues.add(entreprise.id);
    lignes.push({ entreprise, creneau });
  }
  return lignes.sort((a, b) => a.creneau.date_heure.localeCompare(b.creneau.date_heure)
    || a.entreprise.nom.localeCompare(b.entreprise.nom, 'fr'));
}

/** L'entreprise a reçu le créneau qui lui est affecté aujourd'hui. */
export function visiteNotifiee(e: Pick<EntrepriseVisite, 'visite_creneau_id' | 'visite_convoquee_creneau_id'>): boolean {
  return !!e.visite_creneau_id && e.visite_convoquee_creneau_id === e.visite_creneau_id;
}

/** Un autre créneau lui a été affecté depuis sa dernière convocation : elle est à prévenir de nouveau. */
export function aRenotifier(e: Pick<EntrepriseVisite, 'visite_creneau_id' | 'visite_convoquee_creneau_id' | 'visite_convoquee_le'>): boolean {
  return !!e.visite_creneau_id && !!e.visite_convoquee_le && e.visite_convoquee_creneau_id !== e.visite_creneau_id;
}

/**
 * Bloc « visite » d'un message à une entreprise : son créneau s'il en a un, sinon les créneaux à venir
 * qu'elle peut choisir. Sans créneau à citer, aucune visite n'est annoncée (le lieu seul ne suffit pas).
 */
export function visitePourMessage(
  e: Pick<EntrepriseVisite, 'visite_creneau_id' | 'visite_presence'>, creneaux: CreneauVisite[], site?: VisiteSite, maintenant: Date = new Date(),
): BlocVisite | undefined {
  // Une entreprise pointée « présente » a déjà visité : rien n'est annoncé ni proposé (renvoi du DCE).
  if (aDejaVisite(e)) return undefined;
  const tries = [...creneaux].sort((a, b) => a.date_heure.localeCompare(b.date_heure));
  const lieu = site?.lieu?.trim() || undefined;
  const consignes = site?.consignes?.trim() || undefined;
  const affecte = tries.find(c => c.id === e.visite_creneau_id);
  if (affecte) return { creneaux: [libelleVisite(affecte.date_heure)], assigne: true, lieu, consignes };
  const proposes = tries.filter(c => new Date(c.date_heure).getTime() >= maintenant.getTime());
  if (proposes.length === 0) return undefined;
  return { creneaux: proposes.map(c => libelleVisite(c.date_heure)), assigne: false, lieu, consignes };
}

/** Les dates sont locales et sans conversion UTC : elles représentent l'heure affichée au chantier. */
export function libelleVisite(dateHeure: string): string {
  const d = new Date(dateHeure);
  return Number.isNaN(d.getTime()) ? dateHeure : d.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' });
}

/** Instant réel d'un créneau : heure du chantier (Paris), quel que soit le fuseau du serveur. */
function instantCreneau(dateHeure: string): Date | null {
  const local = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(dateHeure);
  const d = local ? instantParis(local[1], local[2]) : new Date(dateHeure);
  return d && !Number.isNaN(d.getTime()) ? d : null;
}

/** L'heure du créneau est passée : il n'est plus à proposer ni à confirmer. */
export function creneauCommence(dateHeure: string, maintenant: Date = new Date()): boolean {
  const d = instantCreneau(dateHeure);
  return !!d && d.getTime() <= maintenant.getTime();
}

/** Le jour de la visite est passé (à Paris) : elle n'est plus à montrer à l'entreprise. */
export function visiteEchue(dateHeure: string, maintenant: Date = new Date()): boolean {
  const d = instantCreneau(dateHeure);
  return !!d && jourParis(d) < jourParis(maintenant);
}

export function bilanVisite(creneauId: string, entreprises: EntrepriseVisite[], lots: { id: string; lot_number: string; lot_title: string }[]) {
  const uniques = [...new Map(entreprises.filter(e => e.visite_creneau_id === creneauId).map(e => [e.id, e])).values()];
  return {
    inscrites: uniques.length,
    presentes: uniques.filter(e => e.visite_presence === 'presente').length,
    lots: lots.map(lot => {
      const entreprisesLot = uniques.filter(e => e.lots_ids.includes(lot.id));
      return { lot, inscrites: entreprisesLot.length, presentes: entreprisesLot.filter(e => e.visite_presence === 'presente').length };
    }).filter(item => item.inscrites > 0),
    sansLot: uniques.filter(e => !e.lots_ids.some(id => lots.some(l => l.id === id))).length,
  };
}
