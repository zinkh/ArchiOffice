// Présence d'un stagiaire dans le calendrier de l'agence : un jour par jour ouvré de la période
// (hors week-ends et jours fériés français, comme le calcul de la gratification). Les absences
// ne sont pas datées sur la fiche : la présence affichée est la présence PRÉVUE.
import { joursOuvresEntre } from './stagiaireGratification';

/** Ce que renvoie GET /api/stagiaires/presence : nom et période seulement. */
export interface PresenceStagiaire {
  id: string;
  nom: string;
  date_debut: string;
  /** Date de fin retenue : celle de l'interruption quand le stage a été arrêté avant son terme. */
  date_fin: string;
}

export interface JourPresence {
  /** Identifiant stable d'un événement de calendrier. */
  id: string;
  date: string;
  nom: string;
  stagiaireId: string;
}

export function joursDePresence(presences: readonly PresenceStagiaire[]): JourPresence[] {
  return presences.flatMap(p =>
    joursOuvresEntre(p.date_debut, p.date_fin).map(date => ({ id: `s-${p.id}-${date}`, date, nom: p.nom, stagiaireId: p.id })),
  );
}
