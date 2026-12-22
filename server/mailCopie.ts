// Copie (Cc) saisie par la personne pour un envoi groupé (diffusion d'un compte-rendu, des
// réserves) : lue dans le corps de la requête, validée, et appliquée à chaque message individuel
// sans reprendre l'adresse du destinataire principal.
import { adressesInvalides, copieEnvoi, splitAddresses } from '../src/lib/mailAdresses';

export const MAX_ADRESSES_COPIE = 20;

/** Lit `cc` (texte « a@b.fr, c@d.fr ») : liste nettoyée, ou un message d'erreur lisible. */
export function lireCopie(brut: unknown): { cc: string } | { erreur: string } {
  const texte = typeof brut === 'string' ? brut.slice(0, 4000) : '';
  const adresses = splitAddresses(texte);
  if (adresses.length > MAX_ADRESSES_COPIE) return { erreur: `Trop d'adresses en copie (${MAX_ADRESSES_COPIE} au plus).` };
  const invalides = adressesInvalides(texte);
  if (invalides.length) return { erreur: `Adresse en copie non valide : ${invalides.join(', ')}.` };
  return { cc: adresses.join(', ') };
}

/** Copie d'un message adressé à `destinataire` : la liste saisie, sans lui. */
export const copiePour = (cc: string, destinataire: string): string | undefined => copieEnvoi(cc, [destinataire]);
