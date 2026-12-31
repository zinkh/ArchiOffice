// Organisme d'un contact : la fiche (société, association, collectivité...) à laquelle une
// personne est rattachée (`contacts.company_contact_id`). `company_name` n'en est plus que la
// copie, lue par les exports, factures et filtres : server/organismes.ts la tient à jour.
// Un nom sans fiche correspondante reste un simple texte, jamais effacé.
// Même normalisation dans supabase/migrate_contacts_organisme_unique.sql.

export interface FicheContact {
  id: string;
  first_name?: string | null;
  last_name?: string | null;
  company_name?: string | null;
  company_contact_id?: string | null;
  is_personal?: boolean | null;
}

/** Sans accents, casse ni ponctuation. La forme juridique compte : « SCI X » n'est pas « SARL X ». */
export function normaliserOrganisme(nom?: string | null): string {
  return (nom || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Fiche d'un organisme : pas de personne nommée, ou le nom de l'organisme répété comme nom (imports de factures). */
export function estFicheOrganisme(c: Partial<FicheContact>): boolean {
  const organisme = normaliserOrganisme(c.company_name);
  if (!organisme) return false;
  const personne = normaliserOrganisme([c.first_name, c.last_name].filter(Boolean).join(' '));
  return !personne || personne === organisme;
}

/** Organismes auxquels on peut rattacher une personne : une seule profondeur, jamais la fiche elle-même. */
export function organismesRattachables<T extends FicheContact>(contacts: T[], sauf?: string): T[] {
  return contacts.filter(c => c.id !== sauf && !c.company_contact_id && estFicheOrganisme(c));
}

export interface Alignement { organisme: FicheContact; personnes: string[] }

/**
 * Écritures à faire pour que chaque personne soit alignée sur son organisme :
 *  - personne rattachée dont le texte diffère : elle reprend le nom de la fiche ;
 *  - personne non rattachée dont le texte désigne UNE seule fiche : elle y est rattachée.
 * Plusieurs fiches du même nom : on ne devine pas. Une fiche personnelle n'est jamais proposée.
 */
export function planAlignement(contacts: FicheContact[]): Alignement[] {
  const parId = new Map(contacts.map(c => [c.id, c]));
  const parNom = new Map<string, FicheContact[]>();
  for (const o of organismesRattachables(contacts)) {
    if (o.is_personal) continue;
    const cle = normaliserOrganisme(o.company_name);
    parNom.set(cle, [...(parNom.get(cle) || []), o]);
  }
  const plan = new Map<string, Alignement>();
  for (const c of contacts) {
    if (estFicheOrganisme(c)) continue;
    let organisme: FicheContact | undefined;
    if (c.company_contact_id) {
      const lie = parId.get(c.company_contact_id);
      if (lie && estFicheOrganisme(lie) && lie.company_name !== c.company_name) organisme = lie;
    } else {
      const memes = parNom.get(normaliserOrganisme(c.company_name)) || [];
      if (memes.length === 1) organisme = memes[0];
    }
    if (!organisme) continue;
    const ligne = plan.get(organisme.id) || { organisme, personnes: [] };
    ligne.personnes.push(c.id);
    plan.set(organisme.id, ligne);
  }
  return [...plan.values()];
}
