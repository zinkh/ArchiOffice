// Textes libres du document de la proposition (prestations décrites, frais à la charge du maître
// d'ouvrage) : ils vivent dans le modèle d'export du navigateur, pas dans la proposition enregistrée.
// Ils sont donc lus ici, côté écran seulement, puis figés dans `details` à l'enregistrement du contrat.
import type { ContratDetails } from '../types';
import { loadStoredTemplate } from './proposalExport';

export function textesDeProposition(): Pick<ContratDetails, 'prestations' | 'couts_annexes'> {
  const modele = loadStoredTemplate();
  // Le document court ne les imprime pas : le client ne les a pas reçus.
  if (modele.detailLevel !== 'detaille') return {};
  const { missionsText, appendixNotes } = modele.clauses;
  return {
    ...(missionsText?.trim() ? { prestations: missionsText } : {}),
    ...(appendixNotes?.trim() ? { couts_annexes: appendixNotes } : {}),
  };
}
