import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconMail, IconPhone, IconBrandLinkedin, IconUser, IconX } from '@tabler/icons-react';
import type { Contact, ContactCategory } from '../types';
import { AddressAutocomplete } from './AddressAutocomplete';
import { CompanyAutocomplete } from './CompanyAutocomplete';
import { estFicheOrganisme, organismesRattachables } from '../lib/organismes';
import { TagChipInput } from './TagChipInput';
import { ContactQualifications } from './ContactQualifications';
import { ContactLogoField } from './ContactLogoField';
import { isEntrepriseContact, isBureauEtudesContact } from '../lib/contactCategories';
import { frenchVatNumber, parseDirectors, streetWithoutCity, type CompanyDirector } from '../lib/siren';

/**
 * Corps commun des deux formulaires de contact : la fiche complète de la page
 * Contacts et le modal de création rapide ouvert depuis un projet, un appel
 * d'offres, un devis, un contrat ou une référence. Les deux divergeaient
 * (le modal n'avait que six champs), si bien qu'un contact créé depuis un
 * projet arrivait vide et sans catégorie.
 */

interface ContactFormFieldsProps {
  contact: Partial<Contact>;
  /** Applique une modification partielle : le parent garde la propriété de l'état. */
  onChange: (patch: Partial<Contact>) => void;
  categories: ContactCategory[];
  /** Valeurs déjà utilisées par d'autres contacts, proposées en complétion des puces Corps d'état / Spécialité. */
  corpsEtatSuggestions?: string[];
  specialiteSuggestions?: string[];
  /** Contacts du cabinet : leurs organismes sont proposés avant la base SIRENE. */
  contacts?: Contact[];
}

const NEW_CATEGORY = '__new__';

const inputStyle: React.CSSProperties = { background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' };
const inputClass = "w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20";
const labelClass = "text-[0.6875rem] font-bold uppercase tracking-wider";
const labelStyle: React.CSSProperties = { color: 'var(--tblr-muted)' };
const sectionClass = "text-sm font-bold uppercase tracking-widest pb-2";
const sectionStyle: React.CSSProperties = { color: 'var(--tblr-primary)', borderBottom: '1px solid var(--tblr-border)' };

const HOME_ADDRESS_KEYS = ['address_home_street', 'address_home_zip', 'address_home_city', 'address_home_state', 'address_home_country'] as const;
const WORK_ADDRESS_KEYS = ['address_work_street', 'address_work_zip', 'address_work_city', 'address_work_state', 'address_work_country'] as const;

/** L'adresse personnelle recopie-t-elle déjà l'adresse professionnelle ? */
function homeMirrorsWork(c: Partial<Contact>): boolean {
  const hasHome = HOME_ADDRESS_KEYS.some(k => (c[k] || '').trim());
  if (!hasHome) return false;
  return WORK_ADDRESS_KEYS.every((wk, i) => (c[wk] || '').trim() === (c[HOME_ADDRESS_KEYS[i]] || '').trim());
}

function workToHome(c: Partial<Contact>): Partial<Contact> {
  return {
    address_home_street: c.address_work_street || '',
    address_home_zip: c.address_work_zip || '',
    address_home_city: c.address_work_city || '',
    address_home_state: c.address_work_state || '',
    address_home_country: c.address_work_country || '',
  };
}

export function ContactFormFields({ contact, onChange, categories, corpsEtatSuggestions = [], specialiteSuggestions = [], contacts = [] }: ContactFormFieldsProps) {
  const { t } = useTranslation();
  const fieldPrefix = React.useId();
  const fieldId = (name: string) => `${fieldPrefix}-${name}`;
  const [isCreatingCategory, setIsCreatingCategory] = useState(false);
  const [sameAddress, setSameAddress] = useState(() => homeMirrorsWork(contact));
  // Dirigeants déclarés au greffe pour l'organisme sélectionné : proposés en
  // un clic parce que le contact d'un cabinet est presque toujours l'un d'eux.
  const [directors, setDirectors] = useState<CompanyDirector[]>([]);

  // Le formulaire est réutilisé pour un autre contact (édition depuis la liste)
  // sans être démonté : la case « adresse identique » doit refléter la fiche
  // affichée, pas la précédente.
  useEffect(() => {
    setSameAddress(homeMirrorsWork(contact));
    setIsCreatingCategory(false);
    setDirectors([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contact.id]);

  const organismes = React.useMemo(() => organismesRattachables(contacts, contact.id), [contacts, contact.id]);
  const fiches = React.useMemo(
    () => organismes.map(o => ({ id: o.id, name: o.company_name || '', detail: [o.category, o.address_work_city || o.city].filter(Boolean).join(' · ') })),
    [organismes],
  );
  const organisme = contact.company_contact_id ? contacts.find(c => c.id === contact.company_contact_id) : undefined;

  /** Rattache à une fiche existante ; elle complète les champs vides, sans rien écraser. */
  const choisirOrganisme = (id: string) => {
    const fiche = organismes.find(o => o.id === id);
    if (!fiche) return;
    setDirectors([]);
    const patch: Partial<Contact> = { company_contact_id: id, company_name: fiche.company_name };
    if (fiche.siret && !contact.siret?.trim()) patch.siret = fiche.siret;
    if (fiche.vat_number && !contact.vat_number?.trim()) patch.vat_number = fiche.vat_number;
    if (!WORK_ADDRESS_KEYS.some(k => (contact[k] || '').trim())) {
      patch.address_work_street = fiche.address_work_street || fiche.address || '';
      patch.address_work_zip = fiche.address_work_zip || fiche.zip || '';
      patch.address_work_city = fiche.address_work_city || fiche.city || '';
    }
    setWorkAddress(patch);
  };

  /** Écrit dans l'adresse professionnelle, en recopiant sur le domicile si la case est cochée. */
  const setWorkAddress = (patch: Partial<Contact>) => {
    const merged = { ...contact, ...patch };
    onChange(sameAddress ? { ...patch, ...workToHome(merged) } : patch);
  };

  const toggleSameAddress = (checked: boolean) => {
    setSameAddress(checked);
    if (checked) onChange(workToHome(contact));
  };

  /**
   * Les API LinkedIn ouvertes aux développeurs (Verified on LinkedIn, Sign In
   * with LinkedIn) ne rendent que le profil du membre qui se connecte lui-même
   * et consent : aucune ne permet de retrouver un tiers à partir de son nom.
   * Le lien ouvre donc une recherche pré-remplie dans un nouvel onglet, à
   * charge de l'utilisateur de recopier ce qu'il y trouve.
   */
  const linkedInQuery = [contact.first_name, contact.last_name, contact.company_name]
    .map(v => (v || '').trim())
    .filter(Boolean)
    .join(' ');

  const currentCategory = contact.category || '';
  const knownCategory = categories.some(c => c.name === currentCategory);

  return (
    <>
      {/* Identité */}
      <div className="space-y-4">
        <div className="flex items-end justify-between gap-4 border-b pb-2" style={{ borderColor: 'var(--tblr-border)' }}>
          <h4 className="text-sm font-bold uppercase tracking-widest" style={{ color: 'var(--tblr-primary)' }}>{t('contacts_section_identity')}</h4>
          <a
            href={`https://www.linkedin.com/search/results/all/?keywords=${encodeURIComponent(linkedInQuery)}`}
            target="_blank"
            rel="noopener noreferrer"
            className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${linkedInQuery ? 'hover:underline' : 'pointer-events-none opacity-40'}`}
            style={{ color: 'var(--tblr-primary)' }}
            title={t('contacts_linkedin_hint')}
          >
            <IconBrandLinkedin size={16} />
            {t('contacts_linkedin_search')}
          </a>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1">
            <label htmlFor={fieldId('contacts_prefix_label')} className={labelClass} style={labelStyle}>{t('contacts_prefix_label')}</label>
            <input id={fieldId('contacts_prefix_label')}
              className={inputClass}
              style={inputStyle}
              value={contact.prefix || ''}
              onChange={e => onChange({ prefix: e.target.value })}
              placeholder={t('contacts_prefix_placeholder')}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={fieldId('first_name')} className={labelClass} style={labelStyle}>{t('first_name')} {!contact.company_name?.trim() && '*'}</label>
            <input id={fieldId('first_name')}
              required={!contact.company_name?.trim()}
              className={inputClass}
              style={inputStyle}
              value={contact.first_name || ''}
              onChange={e => onChange({ first_name: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={fieldId('contacts_middle_name_label')} className={labelClass} style={labelStyle}>{t('contacts_middle_name_label')}</label>
            <input id={fieldId('contacts_middle_name_label')}
              className={inputClass}
              style={inputStyle}
              value={contact.middle_name || ''}
              onChange={e => onChange({ middle_name: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={fieldId('last_name')} className={labelClass} style={labelStyle}>{t('last_name')} {!contact.company_name?.trim() && '*'}</label>
            <input id={fieldId('last_name')}
              required={!contact.company_name?.trim()}
              className={inputClass}
              style={inputStyle}
              value={contact.last_name || ''}
              onChange={e => onChange({ last_name: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={fieldId('contacts_suffix_label')} className={labelClass} style={labelStyle}>{t('contacts_suffix_label')}</label>
            <input id={fieldId('contacts_suffix_label')}
              className={inputClass}
              style={inputStyle}
              value={contact.suffix || ''}
              onChange={e => onChange({ suffix: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={fieldId('contacts_nickname_label')} className={labelClass} style={labelStyle}>{t('contacts_nickname_label')}</label>
            <input id={fieldId('contacts_nickname_label')}
              className={inputClass}
              style={inputStyle}
              value={contact.nickname || ''}
              onChange={e => onChange({ nickname: e.target.value })}
            />
          </div>
        </div>
      </div>

      {/* Organisation — la saisie interroge la base SIRENE et remplit le reste */}
      <div className="space-y-4">
        <h4 className={sectionClass} style={sectionStyle}>{t('contacts_section_organisation')}</h4>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1">
            <label htmlFor={fieldId('contacts_company_name_label')} className={labelClass} style={labelStyle}>{t('contacts_company_name_label')}</label>
            <CompanyAutocomplete id={fieldId('contacts_company_name_label')}
              value={contact.company_name || ''}
              placeholder={t('contacts_company_search_placeholder')}
              inputStyle={inputStyle}
              fiches={fiches}
              onSelectFiche={choisirOrganisme}
              onChange={(value, details) => {
                if (!details) {
                  // Saisie libre : la liste de dirigeants ne correspond plus.
                  setDirectors([]);
                  onChange({ company_name: value, company_contact_id: '' });
                  return;
                }
                setDirectors(parseDirectors(details.dirigeants));
                // Un champ déjà renseigné à la main n'est pas écrasé par la
                // fiche SIRENE : elle complète, elle ne corrige pas.
                const zip = details.zipcode || '';
                const city = details.city || '';
                const patch: Partial<Contact> = { company_name: value, company_contact_id: '' };
                if (details.siret && !contact.siret?.trim()) patch.siret = details.siret;
                const vat = frenchVatNumber(details.siren);
                if (vat && !contact.vat_number?.trim()) patch.vat_number = vat;
                if (!contact.address_work_street?.trim()) patch.address_work_street = streetWithoutCity(details.address, zip, city);
                if (zip && !contact.address_work_zip?.trim()) patch.address_work_zip = zip;
                if (city && !contact.address_work_city?.trim()) patch.address_work_city = city;
                setWorkAddress(patch);
              }}
            />
            <p className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>{organisme && !estFicheOrganisme(contact) ? t('contacts_company_linked_hint') : t('contacts_company_search_hint')}</p>
          </div>
          {directors.length > 0 && (
            <div className="md:col-span-3 rounded-lg p-3 space-y-2" style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)' }}>
              <div className="flex items-center justify-between gap-2">
                <p className="text-[0.6875rem] font-bold uppercase tracking-wider" style={labelStyle}>{t('contacts_directors_label')}</p>
                <button type="button" onClick={() => setDirectors([])} style={labelStyle} title={t('contacts_directors_dismiss')}>
                  <IconX size={14} />
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {directors.map(d => (
                  <button
                    key={d.id}
                    type="button"
                    disabled={d.isCompany}
                    onClick={() => onChange({ first_name: d.firstName, last_name: d.lastName, job_title: d.role || contact.job_title || '' })}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs transition-colors disabled:opacity-50 disabled:cursor-default"
                    style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                    title={d.isCompany ? t('contacts_directors_company') : t('contacts_directors_hint')}
                  >
                    <IconUser size={13} style={labelStyle} />
                    <span className="font-medium">{d.label}</span>
                    {d.role && <span style={labelStyle}>{d.role}</span>}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="space-y-1">
            <label htmlFor={fieldId('contacts_job_title_label')} className={labelClass} style={labelStyle}>{t('contacts_job_title_label')}</label>
            <input id={fieldId('contacts_job_title_label')}
              className={inputClass}
              style={inputStyle}
              value={contact.job_title || ''}
              onChange={e => onChange({ job_title: e.target.value })}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor={fieldId('contacts_department_label')} className={labelClass} style={labelStyle}>{t('contacts_department_label')}</label>
            <input id={fieldId('contacts_department_label')}
              className={inputClass}
              style={inputStyle}
              value={contact.department || ''}
              onChange={e => onChange({ department: e.target.value })}
            />
          </div>
        </div>
      </div>

      {/* Coordonnées */}
      <div className="space-y-4">
        <h4 className={sectionClass} style={sectionStyle}>{t('contacts_section_contact_info')}</h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-4">
            <h5 className="text-[0.6875rem] font-bold uppercase" style={labelStyle}>{t('contacts_emails_label')}</h5>
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <IconMail size={16} style={labelStyle} />
                <input
                  type="email"
                  aria-label={t('contacts_email_work_placeholder')} placeholder={t('contacts_email_work_placeholder')}
                  className={`flex-1 ${inputClass}`}
                  style={inputStyle}
                  value={contact.email_work || ''}
                  onChange={e => onChange({ email_work: e.target.value })}
                />
              </div>
              <div className="flex items-center gap-2">
                <IconMail size={16} style={labelStyle} />
                <input
                  type="email"
                  aria-label={t('contacts_email_personal_placeholder')} placeholder={t('contacts_email_personal_placeholder')}
                  className={`flex-1 ${inputClass}`}
                  style={inputStyle}
                  value={contact.email_home || ''}
                  onChange={e => onChange({ email_home: e.target.value })}
                />
              </div>
            </div>
          </div>
          <div className="space-y-4">
            <h5 className="text-[0.6875rem] font-bold uppercase" style={labelStyle}>{t('contacts_phones_label')}</h5>
            <div className="grid grid-cols-1 gap-2">
              <div className="flex items-center gap-2">
                <IconPhone size={16} style={labelStyle} />
                <input
                  aria-label={t('contacts_phone_mobile_placeholder')} placeholder={t('contacts_phone_mobile_placeholder')}
                  className={`flex-1 ${inputClass}`}
                  style={inputStyle}
                  value={contact.phone_mobile || ''}
                  onChange={e => onChange({ phone_mobile: e.target.value })}
                />
              </div>
              <div className="flex items-center gap-2">
                <IconPhone size={16} style={labelStyle} />
                <input
                  aria-label={t('contacts_phone_work_placeholder')} placeholder={t('contacts_phone_work_placeholder')}
                  className={`flex-1 ${inputClass}`}
                  style={inputStyle}
                  value={contact.phone_work || ''}
                  onChange={e => onChange({ phone_work: e.target.value })}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Adresses — saisie assistée par la Base Adresse Nationale */}
      <div className="space-y-4">
        <h4 className={sectionClass} style={sectionStyle}>{t('contacts_section_addresses')}</h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-3">
            <h5 className="text-[0.6875rem] font-bold uppercase" style={labelStyle}>{t('contacts_address_work_label')}</h5>
            <AddressAutocomplete
              ariaLabel={`${t('contacts_address_work_label')} — ${t('contacts_street_placeholder')}`}
              value={contact.address_work_street || ''}
              placeholder={t('contacts_street_placeholder')}
              inputStyle={inputStyle}
              onChange={value => setWorkAddress({ address_work_street: value })}
              onSelect={d => setWorkAddress({
                address_work_street: streetWithoutCity(d.fullAddress, d.zipcode, d.city),
                address_work_zip: d.zipcode || '',
                address_work_city: d.city || '',
              })}
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                placeholder={t('contacts_postal_code_placeholder')}
                className={inputClass}
                style={inputStyle}
                aria-label={`${t('contacts_address_work_label')} — ${t('contacts_postal_code_placeholder')}`}
                value={contact.address_work_zip || ''}
                onChange={e => setWorkAddress({ address_work_zip: e.target.value })}
              />
              <input
                placeholder={t('contacts_city_placeholder')}
                className={inputClass}
                style={inputStyle}
                aria-label={`${t('contacts_address_work_label')} — ${t('contacts_city_placeholder')}`}
                value={contact.address_work_city || ''}
                onChange={e => setWorkAddress({ address_work_city: e.target.value })}
              />
            </div>
          </div>
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h5 className="text-[0.6875rem] font-bold uppercase" style={labelStyle}>{t('contacts_address_home_label')}</h5>
              <label className="flex items-center gap-1.5 text-[0.6875rem] cursor-pointer" style={labelStyle}>
                <input
                  type="checkbox"
                  checked={sameAddress}
                  onChange={e => toggleSameAddress(e.target.checked)}
                />
                {t('contacts_same_as_work_address')}
              </label>
            </div>
            <AddressAutocomplete
              ariaLabel={`${t('contacts_address_home_label')} — ${t('contacts_street_placeholder')}`}
              value={contact.address_home_street || ''}
              placeholder={t('contacts_street_placeholder')}
              inputStyle={inputStyle}
              disabled={sameAddress}
              onChange={value => onChange({ address_home_street: value })}
              onSelect={d => onChange({
                address_home_street: streetWithoutCity(d.fullAddress, d.zipcode, d.city),
                address_home_zip: d.zipcode || '',
                address_home_city: d.city || '',
              })}
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                placeholder={t('contacts_postal_code_placeholder')}
                className={`${inputClass} disabled:opacity-60`}
                style={inputStyle}
                disabled={sameAddress}
                aria-label={`${t('contacts_address_home_label')} — ${t('contacts_postal_code_placeholder')}`}
                value={contact.address_home_zip || ''}
                onChange={e => onChange({ address_home_zip: e.target.value })}
              />
              <input
                placeholder={t('contacts_city_placeholder')}
                className={`${inputClass} disabled:opacity-60`}
                style={inputStyle}
                disabled={sameAddress}
                aria-label={`${t('contacts_address_home_label')} — ${t('contacts_city_placeholder')}`}
                value={contact.address_home_city || ''}
                onChange={e => onChange({ address_home_city: e.target.value })}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Autres */}
      <div className="space-y-4">
        <h4 className={sectionClass} style={sectionStyle}>{t('contacts_section_other')}</h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="space-y-4">
            <div className="space-y-1">
              <label htmlFor={fieldId('contacts_category_label')} className={labelClass} style={labelStyle}>{t('contacts_category_label')}</label>
              <select id={fieldId('contacts_category_label')}
                className={inputClass}
                style={inputStyle}
                value={isCreatingCategory ? NEW_CATEGORY : currentCategory}
                onChange={e => {
                  if (e.target.value === NEW_CATEGORY) {
                    setIsCreatingCategory(true);
                    onChange({ category: '' });
                  } else {
                    setIsCreatingCategory(false);
                    onChange({ category: e.target.value });
                  }
                }}
              >
                <option value="">{t('contacts_select_category')}</option>
                {categories.map(cat => (
                  <option key={cat.id} value={cat.name}>{cat.name}</option>
                ))}
                {/* Catégorie proposée par le champ appelant, pas encore créée
                    chez ce cabinet : elle le sera à l'enregistrement. */}
                {!knownCategory && currentCategory && !isCreatingCategory && (
                  <option value={currentCategory}>{currentCategory}</option>
                )}
                <option value={NEW_CATEGORY}>{t('contacts_category_new_option')}</option>
              </select>
              {isCreatingCategory && (
                <input
                  autoFocus
                  className={`${inputClass} mt-2`}
                  style={inputStyle}
                  value={currentCategory}
                  onChange={e => onChange({ category: e.target.value })}
                  aria-label={t('contacts_new_category_placeholder')} placeholder={t('contacts_new_category_placeholder')}
                />
              )}
            </div>
            <div className="space-y-1">
              <label className={labelClass} style={labelStyle}>{t('contacts_is_personal_label')}</label>
              <div className="flex rounded-lg overflow-hidden border" style={{ borderColor: 'var(--tblr-border)' }}>
                <button
                  type="button"
                  className="flex-1 py-1.5 text-xs font-medium transition-colors"
                  style={!contact.is_personal
                    ? { background: 'var(--tblr-primary)', color: '#fff' }
                    : { background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)' }}
                  onClick={() => onChange({ is_personal: false })}
                >
                  {t('contacts_is_personal_pro')}
                </button>
                <button
                  type="button"
                  className="flex-1 py-1.5 text-xs font-medium transition-colors"
                  style={contact.is_personal
                    ? { background: 'var(--tblr-primary)', color: '#fff' }
                    : { background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)' }}
                  onClick={() => onChange({ is_personal: true })}
                >
                  {t('contacts_is_personal_perso')}
                </button>
              </div>
              <p className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>{t('contacts_is_personal_hint')}</p>
            </div>
            {isEntrepriseContact(contact as Contact) && !!contact.category && (
              <div className="space-y-1">
                <label htmlFor={fieldId('contacts_corps_etat_label')} className={labelClass} style={labelStyle}>{t('contacts_corps_etat_label')}</label>
                <TagChipInput id={fieldId('contacts_corps_etat_label')}
                  value={contact.corps_etat || []}
                  onChange={next => onChange({ corps_etat: next })}
                  suggestions={corpsEtatSuggestions}
                  placeholder={t('contacts_corps_etat_placeholder')}
                />
              </div>
            )}
            {isEntrepriseContact(contact as Contact) && !!contact.category && !!contact.id && (
              <ContactQualifications contactId={contact.id} siret={contact.siret || ''} />
            )}
            {isBureauEtudesContact(contact as Contact) && !!contact.category && (
              <div className="space-y-1">
                <label htmlFor={fieldId('contacts_specialite_label')} className={labelClass} style={labelStyle}>{t('contacts_specialite_label')}</label>
                <TagChipInput id={fieldId('contacts_specialite_label')}
                  value={contact.specialite || []}
                  onChange={next => onChange({ specialite: next })}
                  suggestions={specialiteSuggestions}
                  placeholder={t('contacts_specialite_placeholder')}
                />
              </div>
            )}
            <div className="space-y-1">
              <label htmlFor={fieldId('contacts_tags_label')} className={labelClass} style={labelStyle}>{t('contacts_tags_label')}</label>
              <input id={fieldId('contacts_tags_label')}
                className={inputClass}
                style={inputStyle}
                value={contact.tags || ''}
                onChange={e => onChange({ tags: e.target.value })}
                placeholder={t('contacts_tags_placeholder')}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor={fieldId('contacts_notes_label')} className={labelClass} style={labelStyle}>{t('contacts_notes_label')}</label>
              <textarea id={fieldId('contacts_notes_label')}
                className={`${inputClass} h-24`}
                style={inputStyle}
                value={contact.notes || ''}
                onChange={e => onChange({ notes: e.target.value })}
              />
            </div>
          </div>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label htmlFor={fieldId('contacts_siret_label')} className={labelClass} style={labelStyle}>{t('contacts_siret_label')}</label>
                <input id={fieldId('contacts_siret_label')}
                  className={inputClass}
                  style={inputStyle}
                  value={contact.siret || ''}
                  onChange={e => onChange({ siret: e.target.value })}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor={fieldId('contacts_vat_label')} className={labelClass} style={labelStyle}>{t('contacts_vat_label')}</label>
                <input id={fieldId('contacts_vat_label')}
                  className={inputClass}
                  style={inputStyle}
                  value={contact.vat_number || ''}
                  onChange={e => onChange({ vat_number: e.target.value })}
                />
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor={fieldId('contacts_website_label')} className={labelClass} style={labelStyle}>{t('contacts_website_label')}</label>
              <input id={fieldId('contacts_website_label')}
                className={inputClass}
                style={inputStyle}
                value={contact.website || ''}
                onChange={e => onChange({ website: e.target.value })}
                placeholder="https://"
              />
            </div>
            <ContactLogoField
              logo={contact.logo || ''}
              onChange={logo => onChange({ logo })}
              labelClass={labelClass}
              labelStyle={labelStyle}
            />
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <label htmlFor={fieldId('contacts_annual_turnover_label')} className={labelClass} style={labelStyle}>{t('contacts_annual_turnover_label')}</label>
                <input id={fieldId('contacts_annual_turnover_label')}
                  type="number"
                  className={inputClass}
                  style={inputStyle}
                  value={contact.ca_amount ?? ''}
                  onChange={e => onChange({ ca_amount: Number(e.target.value) })}
                />
              </div>
              <div className="space-y-1">
                <label htmlFor={fieldId('contacts_birthday_label')} className={labelClass} style={labelStyle}>{t('contacts_birthday_label')}</label>
                <input id={fieldId('contacts_birthday_label')}
                  type="date"
                  className={inputClass}
                  style={inputStyle}
                  value={contact.birthday || ''}
                  onChange={e => onChange({ birthday: e.target.value })}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
