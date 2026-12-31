import { useState, useEffect, useId, FormEvent } from 'react';
import { AnimatePresence } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { IconAlertTriangle } from '@tabler/icons-react';
import type { Contact, ContactCategory } from '../types';
import { apiFetch, fetchJson } from '../lib/api';
import { ContactFormFields } from './ContactFormFields';
import { ModalShell } from './ui/ModalShell';
import { ensureContactCategory, resolveCategoryName } from '../lib/contactCategories';

interface ContactModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess: (contact: Contact) => void;
  /**
   * Catégorie pré-sélectionnée, d'après le champ depuis lequel le modal a été
   * ouvert (client d'un projet, entreprise d'un lot, cotraitant...). Sans elle
   * le contact partait sans catégorie et disparaissait aussitôt des listes
   * filtrées par catégorie — y compris de celle qui venait de le créer.
   */
  initialCategory?: string;
  /** Champs pré-remplis à l'ouverture (ex. le nom tapé dans un champ de recherche qui n'a rien trouvé). */
  initialData?: Partial<Contact>;
}

export function ContactModal({ isOpen, onClose, onSuccess, initialCategory, initialData }: ContactModalProps) {
  const { t } = useTranslation();
  const [newContact, setNewContact] = useState<Partial<Contact>>({ category: initialCategory || '', ...initialData });
  const [categories, setCategories] = useState<ContactCategory[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const formId = useId();

  // Le composant reste monté entre deux ouvertures dans toutes les pages qui
  // l'utilisent : sans cette remise à zéro, le formulaire garderait la saisie
  // précédente et surtout la catégorie du champ précédent.
  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setTouched(false);
    setNewContact({ category: initialCategory || '', ...initialData });
    let cancelled = false;
    fetchJson<ContactCategory[]>('/api/contact-categories')
      .then(data => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : [];
        setCategories(list);
        // Une catégorie déjà présente chez le cabinet est réutilisée telle
        // quelle (accents et casse compris) plutôt que dupliquée. Seul ce
        // champ est réécrit : la saisie faite pendant le chargement reste.
        setNewContact(prev => (
          prev.category === (initialCategory || '')
            ? { ...prev, category: resolveCategoryName(initialCategory, list) }
            : prev
        ));
      })
      .catch(err => console.error('Failed to fetch contact categories:', err));
    // Organismes déjà connus, proposés à la saisie ; sans eux le serveur rattache quand même un nom identique.
    fetchJson<Contact[]>('/api/contacts')
      .then(data => { if (!cancelled) setContacts(Array.isArray(data) ? data : []); })
      .catch(err => console.error('Failed to fetch contacts:', err));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialCategory]);

  const defaultContact: Contact = {
    id: '',
    prefix: '',
    first_name: '',
    middle_name: '',
    last_name: '',
    suffix: '',
    nickname: '',
    company_name: '',
    job_title: '',
    department: '',
    email_work: '',
    email_home: '',
    email_other: '',
    email: '',
    phone_mobile: '',
    phone_work: '',
    phone_home: '',
    phone_main: '',
    phone_fax_work: '',
    phone_fax_home: '',
    phone_pager: '',
    phone_other: '',
    phone: '',
    address_work_street: '',
    address_work_city: '',
    address_work_state: '',
    address_work_zip: '',
    address_work_country: '',
    address_home_street: '',
    address_home_city: '',
    address_home_state: '',
    address_home_zip: '',
    address_home_country: '',
    address: '',
    zip: '',
    city: '',
    state: '',
    country: '',
    siret: '',
    vat_number: '',
    candidatures: '',
    affaires: '',
    logo: '',
    ca_amount: 0,
    electronic_signature: '',
    contact_references: '',
    tags: '',
    category: '',
    notes: '',
    birthday: '',
    website: '',
    created_at: '',
    created_by: '',
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    // Un portail laisse remonter les événements React : sans cet arrêt, créer un
    // contact enverrait aussi le formulaire de l'écran qui a ouvert la fiche.
    e.stopPropagation();
    setError(null);
    setIsSubmitting(true);

    const contactData = {
      ...newContact,
      category: (newContact.category || '').trim(),
      id: `c${Date.now()}-${Math.random()}`,
      created_at: new Date().toISOString(),
      created_by: 'Current User',
    };

    const cleanContactData = Object.fromEntries(
      Object.entries(contactData).filter(([_, v]) => v !== undefined && v !== null)
    );

    const contact: Contact = {
      ...defaultContact,
      ...cleanContactData,
      ca_amount: Number(newContact.ca_amount) || 0,
      email: newContact.email_work || newContact.email_home || newContact.email_other || newContact.email || '',
      phone: newContact.phone_mobile || newContact.phone_work || newContact.phone_home || newContact.phone || '',
      address: newContact.address_work_street || newContact.address || '',
      city: newContact.address_work_city || newContact.city || '',
      zip: newContact.address_work_zip || newContact.zip || '',
      state: newContact.address_work_state || newContact.state || '',
      country: newContact.address_work_country || newContact.country || '',
    };

    try {
      // Une catégorie saisie ici (ou proposée par le champ appelant) qui
      // n'existe pas encore est créée, sinon elle n'apparaîtrait dans aucun
      // filtre de la page Contacts.
      await ensureContactCategory(contact.category, categories);

      await apiFetch('/api/contacts', { method: 'POST', body: JSON.stringify(contact) });
      onSuccess(contact);
      onClose();
      setNewContact({ category: initialCategory || '' });
    } catch (err: any) {
      console.error('Error submitting contact:', err);
      setError(err?.message || 'Échec de la sauvegarde du contact.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <ModalShell
          key="contact-modal"
          elevated
          title={t('add_contact')}
          onClose={onClose}
          busy={isSubmitting}
          dirty={touched}
          footer={(
            <>
              <button type="button" onClick={onClose} disabled={isSubmitting} className="btn btn-secondary">{t('projectdetail_dialog_cancel')}</button>
              <button type="submit" form={formId} disabled={isSubmitting} className="btn btn-primary">{isSubmitting ? '...' : t('save')}</button>
            </>
          )}
        >
          {error && (
            <div role="alert" className="mx-4 sm:mx-6 mt-4 px-3 py-2 rounded border text-sm flex items-center gap-2" style={{ borderColor: 'var(--tblr-danger)', color: 'var(--tblr-danger)' }}>
              <IconAlertTriangle size={16} className="shrink-0" aria-hidden />
              {error}
            </div>
          )}
          <form id={formId} onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-8">
            <ContactFormFields
              contact={newContact}
              categories={categories}
              contacts={contacts}
              onChange={patch => { setTouched(true); setNewContact(prev => ({ ...prev, ...patch })); }}
            />
          </form>
        </ModalShell>
      )}
    </AnimatePresence>
  );
}
