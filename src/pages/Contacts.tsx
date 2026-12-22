import { useState, useEffect, FormEvent, useMemo, ChangeEvent, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { IconPlus, IconSearch, IconUser, IconBuilding, IconSettings, IconTrash, IconFileText, IconEdit, IconChevronUp, IconChevronDown, IconFilter, IconAlertTriangle, IconRefresh, IconCloud, IconGitMerge, IconTable, IconLayoutSidebar, IconUpload, IconDownload } from '@tabler/icons-react';
import { motion, AnimatePresence } from 'motion/react';
import { launchOriginRef } from '../lib/launchOrigin';
import { useTranslation } from 'react-i18next';
import type { Contact, ContactCategory, Project, Tender } from '../types';
import { fetchJson, apiFetch } from '../lib/api';
import { requestGoogleAccessToken } from '../lib/googleAuth';
import { MobileAccordionTable } from '../components/MobileAccordionTable';
import { ContactFormFields } from '../components/ContactFormFields';
import { ensureContactCategory } from '../lib/contactCategories';
import { legacyPhoneSlot, PHONE_SLOTS } from '../lib/contactPhones';
import CorrespondenceTab from '../components/CorrespondenceTab';
import { Pagination } from '../components/ui/Pagination';
import { ModalShell } from '../components/ui/ModalShell';
import { usePagination } from '../hooks/usePagination';
import { useUser } from '../UserContext';
import { ContactsDetailView } from '../components/contacts/ContactsDetailView';
import { ContactMergeDialog } from '../components/ContactMergeDialog';
import { SafeMergeDialog } from '../components/contacts/SafeMergeDialog';
import { contactName, findDuplicateGroups, MERGE_MAX_CONTACTS } from '../lib/contactMerge';
import { isContactIncomplete } from '../lib/contactIncomplete';

type SortField = 'prefix' | 'last_name' | 'first_name' | 'company_name' | 'ca_amount' | 'city' | 'job_title';
type SortOrder = 'asc' | 'desc';

export { isContactIncomplete };

const contactActionName = (c: Contact) => [[c.first_name, c.last_name].filter(Boolean).join(' '), c.company_name].filter(Boolean).join(' · ') || contactName(c);

function SortHeader({ field, label, sort, onSort, right = false }: {
  field: SortField; label: string; sort: { field: SortField; order: SortOrder }; onSort: (field: SortField) => void; right?: boolean;
}) {
  const active = sort.field === field;
  return (
    <th scope="col" aria-sort={active ? (sort.order === 'asc' ? 'ascending' : 'descending') : undefined}
      className="px-4 py-1 font-medium" style={{ color: 'var(--tblr-muted)' }}>
      <button type="button" onClick={() => onSort(field)}
        className={`w-full min-h-11 flex items-center gap-1 px-2 py-1 rounded hover:bg-[var(--tblr-surface)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)] ${right ? 'justify-end text-right' : 'text-left'}`}>
        {label}
        {active && (sort.order === 'asc' ? <IconChevronUp size={14} aria-hidden="true" /> : <IconChevronDown size={14} aria-hidden="true" />)}
      </button>
    </th>
  );
}

export default function Contacts() {
  const { currentUser } = useUser();
  return <ContactsView canMerge={currentUser?.system_role === 'admin' || currentUser?.system_role === 'manager'} />;
}

// Même rendu en production et dans la recette synthétique ; le rôle reste calculé par la page.
export function ContactsView({ canMerge }: { canMerge: boolean }) {
  const { t } = useTranslation();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [categories, setCategories] = useState<ContactCategory[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [tenders, setTenders] = useState<Tender[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [importData, setImportData] = useState<{ headers: string[], data: any[] } | null>(null);
  const [isMappingModalOpen, setIsMappingModalOpen] = useState(false);
  const [newContact, setNewContact] = useState<Partial<Contact>>({});
  const initialContact = useRef('{}');
  const [savingContact, setSavingContact] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [syncingGoogle, setSyncingGoogle] = useState(false);
  const [syncingCardDav, setSyncingCardDav] = useState(false);
  const [cardDavModal, setCardDavModal] = useState(false);
  const [cardDavUrl, setCardDavUrl] = useState('');
  const [cardDavUser, setCardDavUser] = useState('');
  const [cardDavPass, setCardDavPass] = useState('');

  // Search, Filter, Sort State
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterCompany, setFilterCompany] = useState('');
  const [filterCorpsEtat, setFilterCorpsEtat] = useState('');
  const [filterSpecialite, setFilterSpecialite] = useState('');
  const [filterRelation, setFilterRelation] = useState('');
  const [sortConfig, setSortConfig] = useState<{ field: SortField; order: SortOrder }>({ field: 'last_name', order: 'asc' });

  // Fusion de contacts : sélection (tableau) et fiches du doublon en cours de traitement.
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [mergeIds, setMergeIds] = useState<string[] | null>(null);
  const [showDuplicates, setShowDuplicates] = useState(false);

  // Vue : tableau par défaut, détaillée au choix. Le paramètre ?vue= l'emporte,
  // sinon le dernier choix de la personne (localStorage, facultatif).
  const [viewParam] = useSearchParams();
  const [view, setView] = useState<'table' | 'detail'>(() => {
    const fromUrl = viewParam.get('vue');
    if (fromUrl === 'detail' || fromUrl === 'table') return fromUrl;
    try { return localStorage.getItem('contacts:view') === 'detail' ? 'detail' : 'table'; } catch { return 'table'; }
  });
  const chooseView = (v: 'table' | 'detail') => {
    setView(v);
    try { localStorage.setItem('contacts:view', v); } catch { /* sans stockage, le choix ne survit pas */ }
  };

  // Edit State
  const [isEditing, setIsEditing] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const showToast = (message: string, type: 'success' | 'error' = 'success') => {
    setToast({ message, type });
    setTimeout(() => setToast(null), 3500);
  };

  useEffect(() => {
    fetchContacts();
    fetchCategories();
    fetchProjects();
    fetchTenders();
  }, []);

  // Lien direct depuis un agent (?open=<id>, voir recordLinks.ts côté
  // serveur) : ouvre la même modale qu'un clic sur la ligne, dès que la
  // liste est chargée, puis retire le paramètre pour ne pas la rouvrir si le
  // contact est modifié et la liste rafraîchie.
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const openId = searchParams.get('open');
    if (!openId || contacts.length === 0) return;
    const contact = contacts.find(c => c.id === openId);
    if (contact) handleEdit(contact);
    setSearchParams(prev => { prev.delete('open'); return prev; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contacts, searchParams]);

  const fetchContacts = () => {
    fetchJson('/api/contacts')
      .then(setContacts)
      .catch(() => showToast('Impossible de charger les contacts', 'error'));
  };

  const fetchCategories = () => {
    fetchJson('/api/contact-categories')
      .then(setCategories)
      .catch(() => showToast('Impossible de charger les catégories', 'error'));
  };

  const fetchProjects = () => {
    fetchJson('/api/projects')
      .then(setProjects)
      .catch(err => console.error('Error fetching projects:', err));
  };

  const fetchTenders = () => {
    fetchJson('/api/tenders')
      .then(setTenders)
      .catch(err => console.error('Error fetching tenders:', err));
  };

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
    if (savingContact) return;

    const contactData = isEditing ? newContact : {
      ...newContact,
      id: `c${Date.now()}-${Math.random()}`,
      created_at: new Date().toISOString(),
      created_by: 'Current User', // Replace with actual user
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

    setSavingContact(true);
    try {
      const url = isEditing ? `/api/contacts/${editingId}` : '/api/contacts';
      const method = isEditing ? 'PUT' : 'POST';

      // Une catégorie créée au vol depuis le formulaire doit exister comme
      // catégorie du cabinet, sinon elle n'apparaît dans aucun filtre.
      if (await ensureContactCategory(contact.category, categories)) fetchCategories();

      await apiFetch(url, { method, body: JSON.stringify(contact) });

      setIsModalOpen(false);
      setIsEditing(false);
      setEditingId(null);
      setNewContact({});
      fetchContacts();
      showToast(isEditing ? 'Contact modifié' : 'Contact créé');
    } catch (err: any) {
      console.error('Failed to save contact:', err);
      showToast(err?.message || 'Erreur lors de la sauvegarde du contact', 'error');
    } finally { setSavingContact(false); }
  };

  const closeContact = () => {
    if (savingContact) return;
    setIsModalOpen(false);
    setIsEditing(false);
    setEditingId(null);
  };

  const handleAddCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (!newCategoryName.trim()) return;

    try {
      await apiFetch('/api/contact-categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: crypto.randomUUID(), name: newCategoryName })
      });
      setNewCategoryName('');
      fetchCategories();
      showToast('Catégorie ajoutée');
    } catch (err: any) {
      showToast(err?.message || 'Erreur lors de la création de la catégorie', 'error');
    }
  };

  const handleDeleteCategory = async (id: string) => {
    if (!confirm(t('contacts_confirm_delete_category'))) return;
    try {
      await apiFetch(`/api/contact-categories/${id}`, { method: 'DELETE' });
      fetchCategories();
      showToast('Catégorie supprimée');
    } catch (err: any) {
      showToast(err?.message || 'Erreur lors de la suppression', 'error');
    }
  };

  const handleEdit = (contact: Contact) => {
    // Fiche ancienne ou importée dont seule `email` est renseignée : le tableau l'affiche, le
    // formulaire ne lit que les champs par type. On la présente comme adresse de travail ;
    // rien n'est écrit tant qu'on n'enregistre pas, et `email` reste égal à `email_work`.
    const legacyOnly = !!contact.email?.trim() && !contact.email_work && !contact.email_home && !contact.email_other;
    const legacyPhoneOnly = !!contact.phone?.trim() && PHONE_SLOTS.every(slot => !contact[slot]);
    const openedContact = {
      ...contact,
      ...(legacyOnly ? { email_work: contact.email } : {}),
      // Même chose pour le téléphone : mobile ou fixe selon la forme du numéro (06/07 ou non).
      ...(legacyPhoneOnly ? { [legacyPhoneSlot(contact.phone)]: contact.phone } : {}),
    };
    initialContact.current = JSON.stringify(openedContact);
    setNewContact(openedContact);
    setIsEditing(true);
    setEditingId(contact.id);
    setIsModalOpen(true);
  };

  const handleDeleteContact = async (id: string) => {
    if (!confirm(t('contacts_confirm_delete_contact'))) return;
    try {
      await apiFetch(`/api/contacts/${id}`, { method: 'DELETE' });
      fetchContacts();
      showToast('Contact supprimé');
    } catch (err: any) {
      showToast(err?.message || 'Erreur lors de la suppression', 'error');
    }
  };

  const handleGoogleSync = async () => {
    setSyncingGoogle(true);
    try {
      const access_token = await requestGoogleAccessToken();
      const result = await apiFetch<{ imported: number; updated: number; pushedCreated: number; pushedUpdated: number; pulledOnConflict: number }>('/api/sync/google-contacts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ access_token })
      });
      fetchContacts();
      // Push counts only appear when at least one category is configured in
      // Réglages › Google Contacts (bidirectionnel) — most cabinets have none
      // set, so the message stays exactly as it was for the pull-only case.
      const pushed = result.pushedCreated + result.pushedUpdated;
      const pushPart = pushed > 0 || result.pulledOnConflict > 0
        ? `, ${pushed} envoyés vers Google${result.pulledOnConflict > 0 ? ` (${result.pulledOnConflict} conflit(s) résolu(s) en faveur de Google)` : ''}`
        : '';
      showToast(`Google Contacts : ${result.imported} importés, ${result.updated} mis à jour${pushPart}`);
    } catch (err: any) {
      showToast(err?.message || 'Erreur de synchronisation Google Contacts', 'error');
    } finally {
      setSyncingGoogle(false);
    }
  };

  const handleCardDavSync = async () => {
    if (!cardDavUrl || !cardDavUser) {
      showToast('URL et nom d\'utilisateur requis', 'error');
      return;
    }
    setSyncingCardDav(true);
    try {
      const result = await apiFetch<{
        imported: number; updated: number;
        pushedCreated: number; pushedUpdated: number; pushConflicts: number; pushFailed: number; pushRemaining: number;
        pushUnavailable: boolean;
      }>('/api/sync/carddav', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: cardDavUrl, username: cardDavUser, password: cardDavPass })
      });
      fetchContacts();
      setCardDavModal(false);
      // Les compteurs d'envoi n'apparaissent que si des catégories sont cochées dans
      // Réglages › CardDAV : sans réglage le message reste celui d'avant.
      const pushed = result.pushedCreated + result.pushedUpdated;
      const notes = [
        pushed > 0 ? `${pushed} envoyés vers CardDAV` : '',
        result.pushConflicts > 0 ? `${result.pushConflicts} conflit(s) laissé(s) en l'état` : '',
        result.pushFailed > 0 ? `${result.pushFailed} envoi(s) en échec` : '',
        result.pushRemaining > 0 ? `${result.pushRemaining} en attente de la prochaine synchronisation` : '',
      ].filter(Boolean);
      const pushPart = notes.length > 0 ? `, ${notes.join(', ')}` : '';
      showToast(`CardDAV : ${result.imported} importés, ${result.updated} mis à jour${pushPart}`);
      if (result.pushUnavailable) {
        showToast('Envoi CardDAV indisponible : la mise à jour de la base de données n\'est pas encore appliquée.', 'error');
      }
    } catch (err: any) {
      showToast(err?.message || 'Erreur de synchronisation CardDAV', 'error');
    } finally {
      setSyncingCardDav(false);
    }
  };

  const handleSort = (field: SortField) => {
    setSortConfig(prev => ({
      field,
      order: prev.field === field && prev.order === 'asc' ? 'desc' : 'asc'
    }));
  };

  const handleExport = async () => {
    const { exporterListe } = await import('../lib/xlsxLetterhead');
    let agence = {};
    try { agence = await apiFetch<any>('/api/settings') ?? {}; } catch { /* le classeur part sans l'en-tête */ }
    const adresse = (c: any) => [c.address_work_street, [c.address_work_zip, c.address_work_city].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    await exporterListe({
      fichier: 'contacts.xlsx',
      nom: 'Contacts',
      title: 'Contacts',
      subtitle: `${contacts.length} contact${contacts.length > 1 ? 's' : ''}`,
      settings: agence,
      colonnes: [
        { cle: 'societe', header: 'Société', width: 28 },
        { cle: 'prenom', header: 'Prénom', width: 16 },
        { cle: 'nom', header: 'Nom', width: 18 },
        { cle: 'fonction', header: 'Fonction', width: 20 },
        { cle: 'categorie', header: 'Catégorie', width: 16 },
        { cle: 'corps', header: "Corps d'état", width: 24 },
        { cle: 'email', header: 'Email', width: 30 },
        { cle: 'telephone', header: 'Téléphone', width: 16 },
        { cle: 'mobile', header: 'Mobile', width: 16 },
        { cle: 'adresse', header: 'Adresse', width: 38 },
        { cle: 'siret', header: 'SIRET', width: 18 },
      ],
      lignes: contacts.map((c: any) => ({
        societe: c.company_name || '', prenom: c.first_name || '', nom: c.last_name || '',
        fonction: c.job_title || '', categorie: c.category || '',
        corps: (c.corps_etat || []).join(', '),
        email: c.email || c.email_work || '', telephone: c.phone || c.phone_work || '',
        mobile: c.phone_mobile || '', adresse: adresse(c), siret: c.siret || '',
      })),
    });
  };

  const MappingModal = () => {
    const { t } = useTranslation();
    const [mapping, setMapping] = useState<Record<string, string>>({});
    const contactFields = [
      'prefix', 'first_name', 'middle_name', 'last_name', 'suffix', 'nickname',
      'company_name', 'job_title', 'department',
      'email_work', 'email_home', 'email_other',
      'phone_mobile', 'phone_work', 'phone_home', 'phone_main', 'phone_fax_work', 'phone_fax_home', 'phone_pager', 'phone_other',
      'address_work_street', 'address_work_city', 'address_work_state', 'address_work_zip', 'address_work_country',
      'address_home_street', 'address_home_city', 'address_home_state', 'address_home_zip', 'address_home_country',
      'siret', 'vat_number', 'website', 'notes', 'birthday', 'tags', 'category'
    ];

    const handleConfirm = async () => {
      if (!importData) return;
      let failed = 0;
      for (const row of importData.data) {
        const contact: Contact = {
          ...defaultContact,
          id: `c${Date.now()}-${Math.random()}`,
          created_at: new Date().toISOString(),
          created_by: 'Current User'
        };
        for (const field of contactFields) {
          if (mapping[field] && row[mapping[field]] !== undefined && row[mapping[field]] !== null) {
            (contact as any)[field] = row[mapping[field]];
          }
        }

        // Set primary email/phone if not set
        contact.email = contact.email_work || contact.email_home || contact.email_other || '';
        contact.phone = contact.phone_mobile || contact.phone_work || contact.phone_home || '';
        contact.address = contact.address_work_street || '';
        contact.city = contact.address_work_city || '';
        contact.zip = contact.address_work_zip || '';
        contact.state = contact.address_work_state || '';
        contact.country = contact.address_work_country || '';
        contact.ca_amount = Number(contact.ca_amount) || 0;

        try {
          await apiFetch('/api/contacts', { method: 'POST', body: JSON.stringify(contact) });
        } catch (err) {
          console.error('Failed to import contact:', err);
          failed++;
        }
      }
      fetchContacts();
      setIsMappingModalOpen(false);
      setImportData(null);
      showToast(
        failed > 0 ? `Import terminé avec ${failed} échec(s)` : 'Import terminé',
        failed > 0 ? 'error' : 'success'
      );
    };

    if (!isMappingModalOpen || !importData) return null;

    return (
      <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
        <div className="rounded-xl p-6 w-full max-w-2xl max-h-[80dvh] overflow-y-auto" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
          <h2 className="text-xl font-semibold mb-4" style={{ color: 'var(--tblr-text)' }}>{t('contacts_map_fields_title')}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {contactFields.map(field => (
              <div key={field} className="flex flex-col">
                <label className="text-sm font-medium mb-1" style={{ color: 'var(--tblr-muted)' }}>{field}</label>
                <select
                  className="rounded px-2 py-2"
                  style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                  onChange={(e) => setMapping({...mapping, [field]: e.target.value})}
                  value={mapping[field] || ''}
                >
                  <option value="">{t('contacts_select_column')}</option>
                  {importData.headers.map(header => (
                    <option key={header} value={header}>{header}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>
          <div className="mt-6 flex justify-end gap-4">
            <button
              className="px-4 py-2 rounded transition-colors"
              style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}
              onClick={() => setIsMappingModalOpen(false)}
            >
              {t('btn_cancel')}
            </button>
            <button
              className="px-4 py-2 rounded"
              style={{ background: 'var(--tblr-primary)', color: 'var(--tblr-on-primary)' }}
              onClick={handleConfirm}
            >
              {t('contacts_import_btn')}
            </button>
          </div>
        </div>
      </div>
    );
  };

  const handleImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      const data = event.target?.result;
      if (file.name.endsWith('.xlsx') || file.name.endsWith('.xls') || file.name.endsWith('.csv')) {
        import('xlsx').then(async XLSX => {
          const workbook = XLSX.read(data, { type: 'array' });
          const sheetName = workbook.SheetNames[0];
          const worksheet = workbook.Sheets[sheetName];
          const json = XLSX.utils.sheet_to_json(worksheet, { header: 1 });

          const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
          const headers = json[0] as string[];
          const rows = json.slice(1) as any[][];

          const dataRows = rows.map(row => {
            const obj: any = Object.create(null);
            headers.forEach((header, index) => {
              if (!UNSAFE_KEYS.has(header)) obj[header] = row[index];
            });
            return obj;
          });

          setImportData({ headers, data: dataRows });
          setIsMappingModalOpen(true);
        });
      } else {
        alert(t('contacts_import_format_unsupported'));
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const filteredAndSortedContacts = useMemo(() => {
    let result = [...contacts];

    // Filter by search query. Every field is read defensively: the columns are
    // nullable in Postgres (a contact created by the AI agent, or imported,
    // routinely arrives with a null email or city) even though the TS type
    // declares first_name/last_name/email/city as required strings — an
    // unguarded .toLowerCase() on one of those nulls used to throw straight
    // through this useMemo and blow up the whole page into the error boundary.
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      const matches = (v: unknown) => typeof v === 'string' && v.toLowerCase().includes(query);
      result = result.filter(c =>
        matches(c.first_name) ||
        matches(c.last_name) ||
        matches(c.company_name) ||
        matches(c.email) ||
        matches(c.email_work) ||
        matches(c.phone) ||
        matches(c.phone_mobile) ||
        matches(c.city) ||
        matches(c.category) ||
        matches(c.job_title) ||
        matches(c.prefix)
      );
    }

    // Filter by category
    if (filterCategory) {
      result = result.filter(c => c.category === filterCategory);
    }

    // Filter by organisation
    if (filterCompany) {
      result = result.filter(c => (c.company_name || '') === filterCompany);
    }

    // Filter by building trade / specialty (Corps d'état, Spécialité)
    if (filterCorpsEtat) {
      result = result.filter(c => (c.corps_etat || []).includes(filterCorpsEtat));
    }
    if (filterRelation) {
      result = result.filter(c => filterRelation === 'due'
        ? !!c.relation_reminder_on && c.relation_reminder_on <= new Date().toISOString().slice(0, 10)
        : c.relation_status === filterRelation);
    }
    if (filterSpecialite) {
      result = result.filter(c => (c.specialite || []).includes(filterSpecialite));
    }

    // Sort
    result.sort((a, b) => {
      const field = sortConfig.field;
      const order = sortConfig.order === 'asc' ? 1 : -1;

      const valA = (a[field as keyof Contact] || '').toString().toLowerCase();
      const valB = (b[field as keyof Contact] || '').toString().toLowerCase();

      if (field === 'ca_amount') {
        return (Number(a.ca_amount) - Number(b.ca_amount)) * order;
      }

      if (valA < valB) return -1 * order;
      if (valA > valB) return 1 * order;
      return 0;
    });

    return result;
  }, [contacts, searchQuery, filterCategory, filterCompany, filterCorpsEtat, filterSpecialite, filterRelation, sortConfig]);

  // Les organismes ne sont pas une table : ils sont saisis librement sur chaque
  // contact, la liste déroulante se déduit donc des contacts eux-mêmes.
  const companyOptions = useMemo(() => {
    const names = new Set<string>();
    for (const c of contacts) {
      const name = (c.company_name || '').trim();
      if (name) names.add(name);
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b, 'fr'));
  }, [contacts]);

  // Corps d'état / Spécialité ne sont pas non plus des tables : mêmes
  // principe que companyOptions, déduit des puces déjà saisies sur les
  // contacts existants — sert à la fois le filtre et la complétion du
  // TagChipInput dans le formulaire.
  const corpsEtatOptions = useMemo(() => {
    const values = new Set<string>();
    for (const c of contacts) for (const v of (c.corps_etat || [])) values.add(v);
    return Array.from(values).sort((a, b) => a.localeCompare(b, 'fr'));
  }, [contacts]);
  const specialiteOptions = useMemo(() => {
    const values = new Set<string>();
    for (const c of contacts) for (const v of (c.specialite || [])) values.add(v);
    return Array.from(values).sort((a, b) => a.localeCompare(b, 'fr'));
  }, [contacts]);

  const contactsPagination = usePagination(filteredAndSortedContacts);

  const [showSafeMerge, setShowSafeMerge] = useState(false);
  const duplicateGroups = useMemo(
    () => (canMerge ? findDuplicateGroups(contacts.filter(c => !c.is_personal)) : []),
    [contacts, canMerge],
  );
  const contactsById = useMemo(() => new Map(contacts.map(c => [c.id, c])), [contacts]);
  const toggleSelected = (id: string) =>
    setSelectedIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  const pageIds = contactsPagination.pageItems.map(c => c.id);
  const allPageSelected = pageIds.length > 0 && pageIds.every(id => selectedIds.includes(id));
  const mergeContacts = useMemo(
    () => (mergeIds || []).map(id => contactsById.get(id)).filter((c): c is Contact => !!c),
    [mergeIds, contactsById],
  );
  const reasonLabel = (r: string) => t(`contacts_merge_reason_${r}`);

  // Shared input style
  const inputStyle = { background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' };

  return (
    <div className="space-y-6">
      {/* Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: -16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -16 }}
            className="fixed top-4 right-4 z-[200] px-4 py-3 rounded-lg shadow-lg text-sm font-medium flex items-center gap-2"
            style={{
              background: toast.type === 'error' ? 'var(--tblr-danger)' : 'var(--tblr-success)',
              color: '#fff'
            }}
          >
            {toast.type === 'error' ? <IconAlertTriangle size={16} /> : null}
            {toast.message}
          </motion.div>
        )}
      </AnimatePresence>

      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 xl:gap-4">
        <div className="shrink-0">
          <h2 className="text-lg font-semibold" style={{ color: 'var(--tblr-text)' }}>{t('contacts')}</h2>
          <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('contacts_subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2 xl:justify-end">
          <button
            aria-label={t('contacts_import_label')}
            onClick={() => document.getElementById('file-upload')?.click()}
            className="flex items-center justify-center min-h-11 min-w-11 gap-1 md:gap-2 px-2 py-1 md:px-4 md:py-2 rounded-md text-xs md:text-sm font-medium transition-colors shadow-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]"
            style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}
          >
            <IconUpload size={14} className="md:size-[18px]" />
            <span className="hidden md:inline">{t('contacts_import_label')}</span>
          </button>
          <input id="file-upload" type="file" className="hidden" accept=".vcf,.xlsx,.xls,.csv,.xml" onChange={handleImport} />
          <button
            aria-label={t('contacts_export_label')}
            onClick={handleExport}
            className="flex items-center justify-center min-h-11 min-w-11 gap-1 md:gap-2 px-2 py-1 md:px-4 md:py-2 rounded-md text-xs md:text-sm font-medium transition-colors shadow-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]"
            style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}
          >
            <IconDownload size={14} className="md:size-[18px]" />
            <span className="hidden md:inline">{t('contacts_export_label')}</span>
          </button>
          <button
            aria-label={t('contacts_categories_label')}
            onClick={() => setIsCategoryModalOpen(true)}
            className="flex items-center justify-center min-h-11 min-w-11 gap-1 md:gap-2 px-2 py-1 md:px-4 md:py-2 rounded-md text-xs md:text-sm font-medium transition-colors shadow-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]"
            style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}
          >
            <IconSettings size={14} className="md:size-[18px]" />
            <span className="hidden md:inline">{t('contacts_categories_label')}</span>
          </button>
          <button
            type="button" aria-label={t('contacts_sync_google')}
            onClick={handleGoogleSync}
            disabled={syncingGoogle}
            className="flex items-center justify-center min-h-11 min-w-11 gap-1 md:gap-2 px-2 py-1 md:px-4 md:py-2 rounded-md text-xs md:text-sm font-medium transition-colors shadow-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]"
            style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}
            title="Synchroniser avec Google Contacts"
          >
            {syncingGoogle ? <IconRefresh size={14} className="animate-spin md:size-[18px]" /> : <IconRefresh size={14} className="md:size-[18px]" />}
            <span className="hidden md:inline">Google Contacts</span>
          </button>
          <button
            type="button" aria-label={t('contacts_sync_carddav')}
            onClick={() => setCardDavModal(true)}
            className="flex items-center justify-center min-h-11 min-w-11 gap-1 md:gap-2 px-2 py-1 md:px-4 md:py-2 rounded-md text-xs md:text-sm font-medium transition-colors shadow-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]"
            style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}
            title="Synchroniser via CardDAV (Nextcloud)"
          >
            <IconCloud size={14} className="md:size-[18px]" />
            <span className="hidden md:inline">CardDAV</span>
          </button>
          <div role="group" aria-label={t('contacts_view_label')} className="inline-flex rounded-md overflow-hidden shadow-sm" style={{ border: '1px solid var(--tblr-border)' }}>
            {([['table', IconTable, 'contacts_view_table'], ['detail', IconLayoutSidebar, 'contacts_view_detail']] as const).map(([k, Icon, label]) => (
              <button key={k} type="button" aria-label={t(label)} aria-pressed={view === k} onClick={() => chooseView(k)}
                className="flex items-center justify-center min-h-11 min-w-11 gap-1 md:gap-2 px-2 py-1 md:px-3 md:py-2 text-xs md:text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]"
                style={{ background: view === k ? 'var(--tblr-primary-lt)' : 'var(--tblr-surface-2)', color: view === k ? 'var(--tblr-primary)' : 'var(--tblr-text)' }}>
                <Icon size={14} className="md:size-[18px]" />
                <span className="hidden md:inline">{t(label)}</span>
              </button>
            ))}
          </div>
          {canMerge && (
            <button
              aria-label={t('contacts_merge_button', { count: selectedIds.length })}
              onClick={() => setMergeIds(selectedIds)}
              disabled={selectedIds.length < 2 || selectedIds.length > MERGE_MAX_CONTACTS}
              className="flex items-center justify-center min-h-11 min-w-11 gap-1 md:gap-2 px-2 py-1 md:px-4 md:py-2 rounded-md text-xs md:text-sm font-medium transition-colors shadow-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)] disabled:opacity-50"
              style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}
              title={t('contacts_merge_button_hint')}
            >
              <IconGitMerge size={14} className="md:size-[18px]" />
              <span className="hidden md:inline">{t('contacts_merge_button', { count: selectedIds.length })}</span>
            </button>
          )}
          <button
            aria-label={t('add_contact')}
            onClick={() => {
              setIsEditing(false);
              setEditingId(null);
              initialContact.current = '{}';
              setNewContact({});
              setIsModalOpen(true);
            }}
            className="flex items-center justify-center min-h-11 min-w-11 gap-1 md:gap-2 px-2 py-1 md:px-4 md:py-2 rounded-md text-xs md:text-sm font-medium transition-colors shadow-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]"
            style={{ background: 'var(--tblr-primary)', color: 'var(--tblr-on-primary)' }}
          >
            <IconPlus size={14} className="md:size-[18px]" />
            <span className="hidden md:inline">{t('add_contact')}</span>
          </button>
        </div>
      </div>

      {/* Search and Filters */}
      <div className="flex flex-col gap-3">
        <div className="relative w-full">
          <IconSearch className="absolute left-3 top-1/2 -translate-y-1/2" size={18} style={{ color: 'var(--tblr-muted)' }} />
          <input
            type="text"
            aria-label={t('contacts_search_label')}
            placeholder={t('contacts_search_placeholder')}
            className="w-full pl-10 pr-4 py-2 rounded-xl outline-none focus:ring-2 focus:ring-blue-500/20"
            style={inputStyle}
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:flex xl:flex-wrap gap-2">
          <div className="relative">
            <IconFilter className="absolute left-3 top-1/2 -translate-y-1/2" size={18} style={{ color: 'var(--tblr-muted)' }} />
            <select
              className="pl-10 pr-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 appearance-none w-full sm:min-w-[180px]"
              style={inputStyle}
              aria-label={t('contacts_category_label')}
              value={filterCategory}
              onChange={e => setFilterCategory(e.target.value)}
            >
              <option value="">{t('contacts_all_categories')}</option>
              {categories.map(cat => (
                <option key={cat.id} value={cat.name}>{cat.name}</option>
              ))}
            </select>
          </div>
          <div className="relative">
            <IconBuilding className="absolute left-3 top-1/2 -translate-y-1/2" size={18} style={{ color: 'var(--tblr-muted)' }} />
            <select
              className="pl-10 pr-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 appearance-none w-full sm:min-w-[180px]"
              style={inputStyle}
              aria-label={t('contacts_company_name_label')}
              value={filterCompany}
              onChange={e => setFilterCompany(e.target.value)}
            >
              <option value="">{t('contacts_all_companies')}</option>
              {companyOptions.map(name => (
                <option key={name} value={name}>{name}</option>
              ))}
            </select>
          </div>
          {corpsEtatOptions.length > 0 && (
            <div className="relative">
              <IconFilter className="absolute left-3 top-1/2 -translate-y-1/2" size={18} style={{ color: 'var(--tblr-muted)' }} />
              <select
                className="pl-10 pr-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 appearance-none w-full sm:min-w-[180px]"
                style={inputStyle}
                aria-label={t('contacts_corps_etat_label')}
                value={filterCorpsEtat}
                onChange={e => setFilterCorpsEtat(e.target.value)}
              >
                <option value="">{t('contacts_corps_etat_label')}</option>
                {corpsEtatOptions.map(v => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>
          )}
          <div className="relative">
            <IconFilter className="absolute left-3 top-1/2 -translate-y-1/2" size={18} style={{ color: 'var(--tblr-muted)' }} />
            <select
              aria-label={t('contacts_relation_status')}
              className="pl-10 pr-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 appearance-none w-full sm:min-w-[180px]"
              style={inputStyle}
              value={filterRelation}
              onChange={e => setFilterRelation(e.target.value)}
            >
              <option value="">{t('contacts_relation_status')}</option>
              {['prospect', 'en_discussion', 'client', 'partenaire', 'inactif'].map(v => (
                <option key={v} value={v}>{t(`contacts_relation_status_${v}`)}</option>
              ))}
              <option value="due">{t('contacts_relation_filter_due')}</option>
            </select>
          </div>
          {specialiteOptions.length > 0 && (
            <div className="relative">
              <IconFilter className="absolute left-3 top-1/2 -translate-y-1/2" size={18} style={{ color: 'var(--tblr-muted)' }} />
              <select
                className="pl-10 pr-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 appearance-none w-full sm:min-w-[180px]"
                style={inputStyle}
                aria-label={t('contacts_specialite_label')}
                value={filterSpecialite}
                onChange={e => setFilterSpecialite(e.target.value)}
              >
                <option value="">{t('contacts_specialite_label')}</option>
                {specialiteOptions.map(v => (
                  <option key={v} value={v}>{v}</option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {duplicateGroups.length > 0 && (
        <div className="rounded-lg px-4 py-3 text-sm" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
          <button type="button" onClick={() => setShowDuplicates(v => !v)} aria-expanded={showDuplicates}
            className="flex items-center gap-2 w-full text-left font-medium" style={{ color: 'var(--tblr-text)' }}>
            <IconGitMerge size={16} style={{ color: 'var(--tblr-primary)' }} />
            {t('contacts_merge_duplicates_banner', { count: duplicateGroups.length })}
            <span className="ml-auto text-xs" style={{ color: 'var(--tblr-primary)' }}>
              {showDuplicates ? t('contacts_merge_duplicates_hide') : t('contacts_merge_duplicates_show')}
            </span>
          </button>
          {showDuplicates && (
            <div className="mt-3">
              <button type="button" onClick={() => setShowSafeMerge(true)}
                className="px-3 py-1 rounded-md text-xs font-medium" style={{ background: 'var(--tblr-primary)', color: 'var(--tblr-on-primary)' }}>
                {t('contacts_safe_merge_button')}
              </button>
            </div>
          )}
          {showDuplicates && (
            <ul className="mt-3 space-y-2">
              {duplicateGroups.map(g => (
                <li key={g.ids.join('|')} className="flex flex-wrap items-center gap-2 justify-between">
                  <span style={{ color: 'var(--tblr-text)' }}>
                    {g.ids.map(id => contactsById.get(id)).filter(Boolean).map(c => contactName(c as Contact)).join(' · ')}
                    <span className="ml-2 text-xs" style={{ color: 'var(--tblr-muted)' }}>({g.reasons.map(reasonLabel).join(', ')})</span>
                  </span>
                  <button type="button" disabled={g.ids.length > MERGE_MAX_CONTACTS} onClick={() => setMergeIds(g.ids)}
                    className="px-3 py-1 rounded-md text-xs font-medium disabled:opacity-50" style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }}>
                    {t('contacts_merge_review')}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {view === 'detail' && (
        <ContactsDetailView
          contacts={filteredAndSortedContacts}
          allContacts={contacts}
          projects={projects}
          canSelect={canMerge}
          selectedIds={selectedIds}
          onToggleSelected={toggleSelected}
          onEdit={handleEdit}
          onChanged={fetchContacts}
        />
      )}

      <div className={view === 'detail' ? 'hidden' : 'rounded-lg overflow-hidden'} style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
        {/* Mobile accordion */}
        <div className="md:hidden">
          <MobileAccordionTable
            data={contactsPagination.pageItems}
            keyField="id"
            emptyText={searchQuery || filterCategory || filterCompany ? t('contacts_no_contacts_filter') : t('no_contacts')}
            columns={[
              { label: 'Nom', primary: true, render: c => (
                <div className="flex items-center gap-2">
                  <span>{[c.prefix, c.last_name, c.first_name].filter(Boolean).join(' ')}</span>
                  {isContactIncomplete(c) && (
                    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[0.6875rem] font-semibold" style={{ background: '#fff3bf', color: '#e67700' }}>
                      <IconAlertTriangle size={9} /> À compléter
                    </span>
                  )}
                </div>
              )},
              { label: t('contacts_col_company'), render: c => c.company_name || '---' },
              { label: t('contacts_col_category'), render: c => (
                <div className="flex flex-wrap items-center gap-1">
                  {c.category && <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-medium" style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }}>{c.category}</span>}
                  {[...(c.corps_etat || []), ...(c.specialite || [])].map(v => (
                    <span key={v} className="inline-flex px-2 py-0.5 rounded-full text-[0.6875rem] font-medium" style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', border: '1px solid var(--tblr-border)' }}>{v}</span>
                  ))}
                  {!c.category && !(c.corps_etat?.length) && !(c.specialite?.length) && '---'}
                </div>
              ) },
              { label: t('phone'), render: c => c.phone || '---' },
              { label: t('email'), render: c => c.email || '---' },
              { label: t('city'), render: c => c.city || '---' },
              { label: t('ca_amount'), render: c => <span className="font-mono">{new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(c.ca_amount)}</span> },
              // Les actions sont dans le détail, pas dans le bouton de dépliage
              // du composant partagé (sa refonte reste dans la PR indépendante #883).
              { label: t('contacts_col_actions'), render: (contact: Contact) => (
                <span className="inline-flex gap-2">
                  <button type="button" aria-label={t('contacts_action_edit', { name: contactActionName(contact) })} onClick={() => handleEdit(contact)} className="inline-flex items-center justify-center min-h-11 min-w-11 rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--tblr-primary)]" style={{ color: 'var(--tblr-primary)', background: 'var(--tblr-primary-lt)' }}><IconEdit size={15} aria-hidden="true" /></button>
                  <button type="button" aria-label={t('contacts_action_delete', { name: contactActionName(contact) })} onClick={() => handleDeleteContact(contact.id)} className="inline-flex items-center justify-center min-h-11 min-w-11 rounded-lg focus-visible:outline-2 focus-visible:outline-[var(--tblr-primary)]" style={{ color: 'var(--tblr-danger)', background: 'var(--tblr-surface)' }}><IconTrash size={15} aria-hidden="true" /></button>
                </span>
              )},
            ]}
          />
        </div>

        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]" role="region" aria-label={t('contacts_table_region')} tabIndex={0}>
          <table className="min-w-full text-sm text-left">
            <thead style={{ background: 'var(--tblr-surface-2)', borderBottom: '1px solid var(--tblr-border)' }}>
              <tr>
                {canMerge && (
                  <th scope="col" className="pl-4 py-4 w-8">
                    <input type="checkbox" aria-label={t('contacts_merge_select_all')} checked={allPageSelected}
                      onChange={() => setSelectedIds(prev => allPageSelected ? prev.filter(id => !pageIds.includes(id)) : [...new Set([...prev, ...pageIds])])} />
                  </th>
                )}
                <SortHeader field="prefix" label={t('contacts_col_prefix')} sort={sortConfig} onSort={handleSort} />
                <SortHeader field="last_name" label={t('last_name')} sort={sortConfig} onSort={handleSort} />
                <th scope="col" className="px-6 py-4 font-medium" style={{ color: 'var(--tblr-muted)' }}>{t('first_name')}</th>
                <SortHeader field="company_name" label={t('contacts_col_company')} sort={sortConfig} onSort={handleSort} />
                <th scope="col" className="px-6 py-4 font-medium" style={{ color: 'var(--tblr-muted)' }}>{t('contacts_col_category')}</th>
                <th scope="col" className="px-6 py-4 font-medium" style={{ color: 'var(--tblr-muted)' }}>{t('phone')}</th>
                <th scope="col" className="px-6 py-4 font-medium" style={{ color: 'var(--tblr-muted)' }}>{t('email')}</th>
                <SortHeader field="city" label={t('city')} sort={sortConfig} onSort={handleSort} />
                <SortHeader field="ca_amount" label={t('ca_amount')} sort={sortConfig} onSort={handleSort} right />
                <th scope="col" className="px-6 py-4 text-right font-medium" style={{ color: 'var(--tblr-muted)' }}>{t('contacts_col_actions')}</th>
              </tr>
            </thead>
            <tbody>
              {contactsPagination.pageItems.map((contact) => (
                <tr key={contact.id} className="transition-colors" style={{ borderTop: '1px solid var(--tblr-border)' }}>
                  {canMerge && (
                    <td className="pl-4 py-4 w-8">
                      <input type="checkbox" aria-label={t('contacts_merge_select_one', { name: contactActionName(contact) })}
                        checked={selectedIds.includes(contact.id)} onChange={() => toggleSelected(contact.id)} />
                    </td>
                  )}
                  <td className="px-6 py-4 font-medium" style={{ color: 'var(--tblr-text)' }}>
                    {contact.prefix || '---'}
                  </td>
                  <td className="px-6 py-4" style={{ color: 'var(--tblr-text)' }}>
                    <div className="flex items-center gap-2">
                      <span>{contact.last_name}</span>
                      {isContactIncomplete(contact) && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[0.6875rem] font-semibold whitespace-nowrap" style={{ background: '#fff3bf', color: '#e67700', border: '1px solid #ffe066' }} title="Informations manquantes : nom, téléphone ou email">
                          <IconAlertTriangle size={9} />
                          À compléter
                        </span>
                      )}
                      {contact.is_personal && (
                        <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[0.6875rem] font-semibold whitespace-nowrap" style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', border: '1px solid var(--tblr-border)' }} title={t('contacts_is_personal_hint')}>
                          {t('contacts_is_personal_perso')}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-4" style={{ color: 'var(--tblr-text)' }}>{contact.first_name}</td>
                  <td className="px-6 py-4" style={{ color: 'var(--tblr-text)' }}>
                    {contact.company_name ? (
                      <button
                        type="button"
                        onClick={() => setFilterCompany(contact.company_name || '')}
                        className="inline-flex items-center gap-1.5 text-left hover:underline rounded focus-visible:outline-2 focus-visible:outline-[var(--tblr-primary)]"
                        style={{ color: 'var(--tblr-text)' }}
                        title={t('contacts_filter_by_company')}
                      >
                        <IconBuilding size={14} style={{ color: 'var(--tblr-muted)' }} />
                        <span className="font-medium">{contact.company_name}</span>
                      </button>
                    ) : (
                      <span style={{ color: 'var(--tblr-muted)' }}>---</span>
                    )}
                  </td>
                  <td className="px-6 py-4" style={{ color: 'var(--tblr-text)' }}>
                    <div className="flex flex-wrap items-center gap-1">
                      {contact.category && (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium" style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }}>
                          {contact.category}
                        </span>
                      )}
                      {[...(contact.corps_etat || []), ...(contact.specialite || [])].map(v => (
                        <span key={v} className="inline-flex items-center px-2 py-0.5 rounded-full text-[0.6875rem] font-medium" style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', border: '1px solid var(--tblr-border)' }}>
                          {v}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-6 py-4" style={{ color: 'var(--tblr-text)' }}>{contact.phone}</td>
                  <td className="px-6 py-4" style={{ color: 'var(--tblr-text)' }}>{contact.email}</td>
                  <td className="px-6 py-4" style={{ color: 'var(--tblr-text)' }}>{contact.city}</td>
                  <td className="px-6 py-4 font-mono text-right" style={{ color: 'var(--tblr-text)' }}>
                    {new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(contact.ca_amount)}
                  </td>
                  <td className="px-6 py-4 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button" aria-label={t('contacts_action_edit', { name: contactActionName(contact) })}
                        onClick={() => handleEdit(contact)}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-[var(--tblr-primary)]"
                        style={{ color: 'var(--tblr-muted)' }}
                        onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--tblr-primary)'; (e.currentTarget as HTMLButtonElement).style.background = 'var(--tblr-primary-lt)'; }}
                        onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--tblr-muted)'; (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; }}
                        title={t('contacts_action_edit', { name: contactActionName(contact) })}
                      >
                        <IconEdit size={16} aria-hidden="true" />
                      </button>
                      <button
                        type="button" aria-label={t('contacts_action_delete', { name: contactActionName(contact) })}
                        onClick={() => handleDeleteContact(contact.id)}
                        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-[var(--tblr-primary)]"
                        style={{ color: 'var(--tblr-muted)' }}
                        onMouseEnter={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--tblr-danger)'; (e.currentTarget as HTMLButtonElement).style.background = '#ffe3e3'; }}
                        onMouseLeave={e => { (e.currentTarget as HTMLButtonElement).style.color = 'var(--tblr-muted)'; (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; }}
                        title={t('contacts_action_delete', { name: contactActionName(contact) })}
                      >
                        <IconTrash size={16} aria-hidden="true" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filteredAndSortedContacts.length === 0 && (
                <tr>
                  <td colSpan={canMerge ? 11 : 10} className="px-6 py-12 text-center" style={{ color: 'var(--tblr-muted)' }}>
                    <div className="flex flex-col items-center gap-2">
                      <IconUser size={32} className="opacity-20" />
                      <p>{searchQuery || filterCategory || filterCompany ? t('contacts_no_contacts_filter') : t('no_contacts')}</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          currentPage={contactsPagination.currentPage}
          totalPages={contactsPagination.totalPages}
          totalItems={contactsPagination.totalItems}
          pageSize={contactsPagination.pageSize}
          onPageChange={contactsPagination.setPage}
          className="border-t"
          style={{ borderColor: 'var(--tblr-border)' }}
        />
      </div>

      {showSafeMerge && (
        <SafeMergeDialog
          onClose={() => setShowSafeMerge(false)}
          onDone={merged => { fetchContacts(); showToast(t('contacts_safe_merge_done', { count: merged })); }}
        />
      )}

      <AnimatePresence>
        {mergeIds && mergeContacts.length >= 2 && (
          <ContactMergeDialog
            key="contact-merge"
            contacts={mergeContacts}
            projects={projects}
            onClose={() => setMergeIds(null)}
            onMerged={({ primary_id, merged_ids }) => {
              setMergeIds(null);
              setSelectedIds([]);
              fetchContacts();
              showToast(t('contacts_merge_done', { count: merged_ids.length, id: primary_id }));
            }}
          />
        )}
      </AnimatePresence>

      {/* Add/Edit Contact Modal */}
      <AnimatePresence>
        {isModalOpen && (
          <ModalShell key="contact-edit-modal" size="lg" title={isEditing ? t('contacts_edit_title') : t('add_contact')}
            onClose={closeContact} dirty={JSON.stringify(newContact) !== initialContact.current} busy={savingContact}>
              <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-8">
                <ContactFormFields
                  contact={newContact}
                  categories={categories}
                  onChange={patch => setNewContact(prev => ({ ...prev, ...patch }))}
                  corpsEtatSuggestions={corpsEtatOptions}
                  specialiteSuggestions={specialiteOptions}
                />

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4" style={{ borderTop: '1px solid var(--tblr-border)' }}>
                  <div className="space-y-2">
                    <label htmlFor="contact-related-projects" className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('affaires')} (Projects)</label>
                    <select id="contact-related-projects"
                      multiple
                      className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 h-24"
                      style={inputStyle}
                      value={newContact.affaires?.split(',').filter(Boolean) || []}
                      onChange={e => {
                        const options = e.target.selectedOptions;
                        const values: string[] = [];
                        for (let i = 0; i < options.length; i++) {
                          values.push(options[i].value);
                        }
                        setNewContact({...newContact, affaires: values.join(',')});
                      }}
                    >
                      {projects.map(p => (
                        <option key={p.id} value={p.name}>{p.name}</option>
                      ))}
                    </select>
                  </div>

                  <div className="space-y-2">
                    <label htmlFor="contact-related-tenders" className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('candidatures')} (Tenders)</label>
                    <select id="contact-related-tenders"
                      multiple
                      className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500/20 h-24"
                      style={inputStyle}
                      value={newContact.candidatures?.split(',').filter(Boolean) || []}
                      onChange={e => {
                        const options = e.target.selectedOptions;
                        const values: string[] = [];
                        for (let i = 0; i < options.length; i++) {
                          values.push(options[i].value);
                        }
                        setNewContact({...newContact, candidatures: values.join(',')});
                      }}
                    >
                      {tenders.map(t => (
                        <option key={t.id} value={t.title}>{t.title}</option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex justify-end gap-4 pt-4" style={{ borderTop: '1px solid var(--tblr-border)' }}>
                  <button
                    type="button"
                    onClick={closeContact}
                    disabled={savingContact}
                    className="px-4 py-2 min-h-11 rounded-lg transition-colors disabled:opacity-50"
                    style={{ color: 'var(--tblr-text)' }}
                  >
                    {t('btn_cancel')}
                  </button>
                  <button
                    type="submit" disabled={savingContact}
                    className="px-4 py-2 min-h-11 rounded-lg transition-colors disabled:opacity-50"
                    style={{ background: 'var(--tblr-primary)', color: 'var(--tblr-on-primary)' }}
                  >
                    {isEditing ? t('contacts_update_btn') : t('contacts_save_btn')}
                  </button>
                </div>
              </form>
              {isEditing && editingId && (
                <div className="p-6 pt-0">
                  <h4 className="text-sm font-bold uppercase tracking-widest pb-2 mb-4" style={{ color: 'var(--tblr-primary)', borderBottom: '1px solid var(--tblr-border)' }}>{t('correspondence_title')}</h4>
                  <CorrespondenceTab localType="contact" localId={editingId} contactEmail={newContact.email || newContact.email_work || newContact.email_home} />
                </div>
              )}
          </ModalShell>
        )}
      </AnimatePresence>

      {/* Category Management Modal */}
      <AnimatePresence>
        {isCategoryModalOpen && (
          <motion.div key="contact-category-modal" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
            <motion.div
              ref={launchOriginRef}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="rounded-xl shadow-xl w-full max-w-md max-h-[90dvh] overflow-hidden flex flex-col"
              style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}
            >
              <div className="p-6 flex justify-between items-center" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                <h3 className="text-xl font-bold" style={{ color: 'var(--tblr-text)' }}>{t('contacts_manage_categories')}</h3>
                <button onClick={() => setIsCategoryModalOpen(false)} style={{ color: 'var(--tblr-muted)' }}>
                  ✕
                </button>
              </div>
              <div className="p-6 flex-1 overflow-y-auto">
                <form onSubmit={handleAddCategory} className="flex gap-2 mb-6">
                  <input
                    className="flex-1 px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                    style={inputStyle}
                    placeholder={t('contacts_new_category_placeholder')}
                    value={newCategoryName}
                    onChange={e => setNewCategoryName(e.target.value)}
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-lg transition-colors"
                    style={{ background: 'var(--tblr-primary)', color: 'var(--tblr-on-primary)' }}
                  >
                    {t('contacts_add_category_btn')}
                  </button>
                </form>
                <div className="space-y-2">
                  {categories.map(cat => (
                    <div key={cat.id} className="flex items-center justify-between p-3 rounded-lg" style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)' }}>
                      <span style={{ color: 'var(--tblr-text)' }}>{cat.name}</span>
                      <button
                        onClick={() => handleDeleteCategory(cat.id)}
                        className="transition-colors"
                        style={{ color: 'var(--tblr-muted)' }}
                        onMouseEnter={e => (e.currentTarget as HTMLButtonElement).style.color = 'var(--tblr-danger)'}
                        onMouseLeave={e => (e.currentTarget as HTMLButtonElement).style.color = 'var(--tblr-muted)'}
                      >
                        <IconTrash size={16} />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      <MappingModal />

      {/* CardDAV Sync Modal */}
      <AnimatePresence>
        {cardDavModal && (
          <motion.div key="carddav-modal" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
            <motion.div
              ref={launchOriginRef}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="rounded-xl shadow-xl w-full max-w-md"
              style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}
            >
              <div className="p-6 flex justify-between items-center" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                <h3 className="text-lg font-bold" style={{ color: 'var(--tblr-text)' }}>Synchronisation CardDAV</h3>
                <button onClick={() => setCardDavModal(false)} style={{ color: 'var(--tblr-muted)' }}>✕</button>
              </div>
              <div className="p-6 space-y-4">
                <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>
                  Connectez votre carnet d'adresses Nextcloud ou tout serveur compatible CardDAV.
                </p>
                <div>
                  <label className="block text-xs font-medium mb-1" style={{ color: 'var(--tblr-muted)' }}>URL du carnet d'adresses</label>
                  <input
                    className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                    style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                    placeholder="https://nextcloud.example.com/remote.php/dav/addressbooks/users/alice/contacts/"
                    value={cardDavUrl}
                    onChange={e => setCardDavUrl(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1" style={{ color: 'var(--tblr-muted)' }}>Nom d'utilisateur</label>
                  <input
                    className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                    style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                    value={cardDavUser}
                    onChange={e => setCardDavUser(e.target.value)}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium mb-1" style={{ color: 'var(--tblr-muted)' }}>Mot de passe / Token</label>
                  <input
                    type="password"
                    className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                    style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                    value={cardDavPass}
                    onChange={e => setCardDavPass(e.target.value)}
                  />
                </div>
              </div>
              <div className="p-6 flex justify-end gap-2" style={{ borderTop: '1px solid var(--tblr-border)' }}>
                <button
                  onClick={() => setCardDavModal(false)}
                  className="px-4 py-2 rounded-lg text-sm"
                  style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}
                >
                  Annuler
                </button>
                <button
                  onClick={handleCardDavSync}
                  disabled={syncingCardDav}
                  className="px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-2"
                  style={{ background: 'var(--tblr-primary)', color: 'var(--tblr-on-primary)' }}
                >
                  {syncingCardDav && <IconRefresh size={14} className="animate-spin" />}
                  Synchroniser
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
