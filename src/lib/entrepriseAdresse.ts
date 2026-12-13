import type { Contact } from '../types';

const net = (v: unknown) => String(v ?? '').trim();
const norm = (v: unknown) => net(v).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ');

/** Adresse postale d'une fiche : professionnelle, à défaut celle d'affichage. Vide si rien n'est renseigné. */
export function adresseContact(c: Contact | undefined | null): string {
  if (!c) return '';
  const rue = net(c.address_work_street) || net(c.address);
  const cp = net(c.address_work_zip) || net(c.zip);
  const ville = net(c.address_work_city) || net(c.city);
  const commune = [cp, ville].filter(Boolean).join(' ');
  return [rue, commune].filter(Boolean).join(', ');
}

/**
 * Adresse d'une entreprise de lot. Ordre : la fiche liée au lot (puis sa société de rattachement),
 * à défaut une fiche dont la société ou le nom porte le nom de l'entreprise.
 */
export function adresseEntreprise(nom: string, contacts: readonly Contact[], contactId?: string | null): string {
  const parId = new Map(contacts.map(c => [c.id, c]));
  const candidats: (Contact | undefined)[] = [];
  const lie = contactId ? parId.get(contactId) : undefined;
  if (lie) candidats.push(lie, lie.company_contact_id ? parId.get(lie.company_contact_id) : undefined);
  const cible = norm(nom);
  if (cible) {
    const memeNom = contacts.filter(c => norm(c.company_name) === cible || norm(`${c.first_name} ${c.last_name}`) === cible || norm(c.last_name) === cible);
    // La fiche société (sans société de rattachement) d'abord, puis celles qui ont une adresse.
    memeNom.sort((a, b) => Number(!!a.company_contact_id) - Number(!!b.company_contact_id));
    candidats.push(...memeNom);
  }
  for (const c of candidats) {
    const a = adresseContact(c);
    if (a) return a;
  }
  return '';
}
