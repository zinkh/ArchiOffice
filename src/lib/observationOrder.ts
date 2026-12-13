import { useCallback, useEffect, useState } from 'react';

/** Ordre d'affichage des observations : réglage du poste, commun à l'onglet Observations et à la vue Entreprises. */
export type OrdreObservations = 'anciennes' | 'recentes';

const CLE = 'chantier.observationOrder';
const EVENEMENT = 'chantier:observation-order';

export function lireOrdreObservations(): OrdreObservations {
  try { return localStorage.getItem(CLE) === 'recentes' ? 'recentes' : 'anciennes'; } catch { return 'anciennes'; }
}

/** Date de création, à défaut le numéro (la séquence suit l'ordre de création). */
function cle(o: { number?: number; created_at?: string }): [string, number] {
  return [o.created_at || '', o.number ?? 0];
}

/** Copie triée : numéro croissant (ordre historique) ou du plus récent au plus ancien. */
export function trierObservations<T extends { number?: number; created_at?: string }>(liste: readonly T[], ordre: OrdreObservations): T[] {
  const sens = ordre === 'recentes' ? -1 : 1;
  return [...liste].sort((a, b) => {
    const [da, na] = cle(a);
    const [db, nb] = cle(b);
    // Le numéro prime : il ne bouge jamais, contrairement à une date saisie a posteriori.
    if (na !== nb) return (na - nb) * sens;
    return da.localeCompare(db) * sens;
  });
}

export function useOrdreObservations(): [OrdreObservations, (o: OrdreObservations) => void] {
  const [ordre, setOrdre] = useState<OrdreObservations>(lireOrdreObservations);
  useEffect(() => {
    const relire = () => setOrdre(lireOrdreObservations());
    window.addEventListener(EVENEMENT, relire);
    return () => window.removeEventListener(EVENEMENT, relire);
  }, []);
  const changer = useCallback((o: OrdreObservations) => {
    try { localStorage.setItem(CLE, o); } catch { /* préférence non conservée */ }
    setOrdre(o);
    window.dispatchEvent(new Event(EVENEMENT));
  }, []);
  return [ordre, changer];
}
