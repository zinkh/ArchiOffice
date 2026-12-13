import { useEffect } from 'react';
import { setActiveAffaire } from '../lib/documentProperties';

/**
 * Déclare l'affaire affichée : tant que l'écran est monté, les documents
 * exportés (PDF, Word, Excel) portent dans leurs métadonnées son nom, son
 * numéro et sa phase. Retirée au démontage, pour qu'un document sans rapport
 * avec l'affaire n'en hérite pas.
 */
export function useActiveAffaire(
  affaire: { name?: string | null; project_code?: string | null; reference?: string | null; client?: string | null } | null | undefined,
  phase?: string | null,
): void {
  const nom = affaire?.name?.trim() || '';
  const numero = affaire?.project_code?.trim() || affaire?.reference?.trim() || '';
  const client = affaire?.client?.trim() || '';
  useEffect(() => {
    setActiveAffaire(nom ? { nom, numero, phase: phase ?? null, client } : null);
    return () => setActiveAffaire(null);
  }, [nom, numero, client, phase]);
}
