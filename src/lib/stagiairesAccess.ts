// Qui peut voir et gérer les stagiaires. Règle unique, partagée par le serveur (routes
// /api/stagiaires et pièces jointes de /api/documents) et par l'écran (onglet Stagiaires).
// Les fiches portent des données personnelles (dates de naissance, conventions de stage) :
// administrateurs, managers et profil administratif (secrétariat, comptabilité, assistance
// de direction), personne d'autre.

export const ROLES_STAGIAIRES = ['admin', 'manager', 'administratif'] as const;

/** Type de ressource sous lequel les pièces jointes d'une fiche sont rangées dans `documents`. */
export const RESOURCE_TYPE_STAGIAIRES = 'stagiaires';

export function peutGererStagiaires(role: string | null | undefined): boolean {
  return !!role && (ROLES_STAGIAIRES as readonly string[]).includes(role);
}
