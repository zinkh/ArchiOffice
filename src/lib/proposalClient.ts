// Coordonnées du client d'une proposition : la fiche contact est la source, la proposition la complète.
// - au choix du client et à l'ouverture, les champs de la proposition se remplissent depuis le contact ;
// - à l'enregistrement, ce qui est saisi dans la proposition complète les champs VIDES du contact
//   (jamais d'écrasement d'une valeur déjà présente sur la fiche).

import { formatPhoneFr } from './phoneFormat';

type Row = Record<string, any>;

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * Blocs d'adresse d'un contact, du plus général au plus particulier. L'adresse est lue d'UN seul bloc
 * (le premier qui porte une rue, un code postal ou une ville) : mélanger la rue du travail et la ville
 * du domicile donnerait une adresse qui n'existe pas.
 */
const ADRESSES: { street: string; zip: string; city: string }[] = [
  { street: 'address', zip: 'zip', city: 'city' },
  { street: 'address_work_street', zip: 'address_work_zip', city: 'address_work_city' },
  { street: 'address_home_street', zip: 'address_home_zip', city: 'address_home_city' },
];

/** Champ de la proposition -> colonnes du contact, la première non vide fait foi. */
const MAPPING: { proposal: string; read: string[]; write: string; bloc?: 'street' | 'zip' | 'city'; phone?: boolean }[] = [
  { proposal: 'adresse_client', read: ['address', 'address_work_street', 'address_home_street'], write: 'address', bloc: 'street' },
  { proposal: 'cp_client', read: ['zip', 'address_work_zip', 'address_home_zip'], write: 'zip', bloc: 'zip' },
  { proposal: 'ville_client', read: ['city', 'address_work_city', 'address_home_city'], write: 'city', bloc: 'city' },
  { proposal: 'telephone', read: ['phone', 'phone_work', 'phone_main', 'phone_home'], write: 'phone', phone: true },
  { proposal: 'portable', read: ['phone_mobile'], write: 'phone_mobile', phone: true },
  { proposal: 'email_client', read: ['email', 'email_work', 'email_home'], write: 'email' },
];

const firstOf = (contact: Row, columns: string[]): string => {
  for (const c of columns) { const v = text(contact[c]); if (v) return v; }
  return '';
};

/** Bloc d'adresse du contact : celui de la rue d'abord, à défaut le premier qui porte une valeur. */
const blocAdresse = (contact: Row) =>
  ADRESSES.find(a => text(contact[a.street])) ?? ADRESSES.find(a => text(contact[a.zip]) || text(contact[a.city]));

/**
 * Valeur du contact pour un champ de la proposition. Code postal et ville se lisent du bloc de la rue
 * (jamais la ville du domicile avec la rue du travail) ; si ce bloc ne les porte pas, on se rabat sur
 * les autres colonnes plutôt que de laisser le champ vide.
 */
const valeurDuContact = (contact: Row, m: (typeof MAPPING)[number]): string => {
  if (m.bloc) {
    const bloc = blocAdresse(contact);
    const duBloc = bloc ? text(contact[bloc[m.bloc]]) : '';
    if (duBloc) return duBloc;
  }
  const value = firstOf(contact, m.read);
  return m.phone ? formatPhoneFr(value) : value;
};

/**
 * Coordonnées d'un contact pour une proposition, TOUTES reprises : au choix du client, la fiche fait foi
 * et remplace ce qui était affiché (un champ que le contact ne renseigne pas est vidé, il ne garde pas
 * les coordonnées du client précédent). Les champs restent modifiables ensuite.
 */
export function clientFieldsFromContact(contact: Row | undefined): Row {
  const out: Row = {};
  for (const m of MAPPING) out[m.proposal] = contact ? valeurDuContact(contact, m) : '';
  return out;
}

/** Valeurs de la proposition pour les champs que le contact renseigne et qu'elle laisse vides. */
export function fillMissingClientFields(proposal: Row, contact: Row | undefined): Row {
  if (!contact) return proposal;
  const filled: Row = {};
  for (const m of MAPPING) {
    if (text(proposal[m.proposal])) continue;
    const value = valeurDuContact(contact, m);
    if (value) filled[m.proposal] = value;
  }
  return Object.keys(filled).length ? { ...proposal, ...filled } : proposal;
}

/** Colonnes du contact à compléter : saisies dans la proposition, absentes de la fiche. */
export function contactPatchFromProposal(proposal: Row, contact: Row | undefined): Row {
  if (!contact) return {};
  const patch: Row = {};
  for (const m of MAPPING) {
    const value = m.phone ? formatPhoneFr(proposal[m.proposal]) : text(proposal[m.proposal]);
    if (value && !firstOf(contact, m.read)) patch[m.write] = value;
  }
  return patch;
}
