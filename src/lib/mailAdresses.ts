// Listes d'adresses saisies dans un champ « À » ou « Cc » : découpe, comparaison, validation et
// fusion. Pur, partagé par la fenêtre de rédaction et les envois en série (DCE, convocations).
import { isValidEmail } from './crDiffusion';

/** Découpe une liste saisie (virgules ou points-virgules) en adresses non vides. */
export const splitAddresses = (list: string): string[] => list.split(/[,;]/).map(s => s.trim()).filter(Boolean);

/** Adresse nue, en minuscules : « Nom <a@b.fr> » donne « a@b.fr ». */
export const adresseNue = (s: string): string => (s.match(/<([^>]+)>/)?.[1] || s).trim().toLowerCase();

export const sameAddress = (a: string, b: string): boolean => adresseNue(a) === adresseNue(b);

/** Éléments de la liste qui ne sont pas des adresses valides (forme « Nom <a@b.fr> » admise). */
export function adressesInvalides(list: string): string[] {
  return splitAddresses(list).filter(a => !isValidEmail(adresseNue(a)));
}

/**
 * Copie d'un envoi individuel : les adresses saisies en Cc puis, le cas échéant, l'expéditeur, sans
 * doublon et sans les destinataires principaux du message. `undefined` quand il ne reste rien.
 */
export function copieEnvoi(ccSaisi: string, destinataires: readonly string[], expediteur?: string | null): string | undefined {
  const retenues: string[] = [];
  for (const a of [...splitAddresses(ccSaisi), ...(expediteur ? [expediteur] : [])]) {
    if (destinataires.some(d => sameAddress(d, a)) || retenues.some(r => sameAddress(r, a))) continue;
    retenues.push(a);
  }
  return retenues.length ? retenues.join(', ') : undefined;
}
