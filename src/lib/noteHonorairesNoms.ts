// Noms des membres du groupement (cotraitants) et des sous-traitants tels
// qu'affichés dans la note d'honoraires et son export PDF. Le contrat garde,
// pour chaque intervenant, un `contact_name` figé au moment du choix et sa
// `specialty` (« Architecte d'intérieur ») : quand ce nom figé est vide ou
// n'est que la fonction, la colonne affichait la fonction. Le nom vient donc
// d'abord de la fiche contact courante (société, à défaut prénom et nom), puis
// du nom figé, et la fonction ne sert qu'en dernier recours. Logique pure, testée.
import { contactDisplayName } from './projectIntervenants';

type ContactNom = { id?: string | null; company_name?: string | null; first_name?: string | null; last_name?: string | null };
type IntervenantContrat = { contact_id?: string | null; contact_name?: string | null; specialty?: string | null };

/** Nom de la société ou de la personne d'un intervenant du contrat, vide si aucun n'est connu. */
export function nomContactIntervenant<T extends IntervenantContrat>(rec: T, contacts: ContactNom[] | null | undefined): string {
  const contact = rec.contact_id ? (contacts || []).find(c => c.id === rec.contact_id) : undefined;
  return contactDisplayName(contact as any) || (rec.contact_name || '').trim();
}

/**
 * Copie du contrat dont chaque cotraitant et sous-traitant porte le nom de sa
 * fiche contact courante dans `contact_name`. Rien n'est réécrit quand la
 * fiche est introuvable : le nom figé (ou, à défaut, la fonction) reste le repli.
 */
export function contratAvecNomsContacts<C extends { cotraitants?: any[]; sous_traitants?: any[] }>(
  contrat: C | null | undefined,
  contacts: ContactNom[] | null | undefined,
): C | null | undefined {
  if (!contrat || !contacts?.length) return contrat;
  const rafraichir = (list?: any[]) => list?.map(rec => {
    const nom = nomContactIntervenant(rec, contacts);
    return nom && nom !== rec.contact_name ? { ...rec, contact_name: nom } : rec;
  });
  return { ...contrat, cotraitants: rafraichir(contrat.cotraitants), sous_traitants: rafraichir(contrat.sous_traitants) };
}
