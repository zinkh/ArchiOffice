// Vue « Détaillée » de /contacts : liste compacte à gauche, fiche à droite (onglets).
// Mêmes données et mêmes filtres que le tableau : la page lui passe la liste déjà filtrée.
// Sous 768 px on montre soit la liste, soit la fiche (bouton retour).
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconArrowLeft, IconBuilding, IconEdit, IconUser, IconAlertTriangle, IconCircleCheck } from '@tabler/icons-react';
import type { Contact, Invoice, Project } from '../../types';
import { fetchJson } from '../../lib/api';
import { contactName } from '../../lib/contactMerge';
import { estFicheOrganisme, organismesRattachables } from '../../lib/organismes';
import { missingBuyerMentions } from '../../lib/invoiceLegalMentions';
import CorrespondenceTab from '../CorrespondenceTab';
import { CompanyPicker } from './CompanyPicker';
import { navigateTabList } from '../../lib/tabListNavigation';

/** Affaire liée à un contact, avec le ou les rôles qu'il y tient (lot, cotraitant, maître d'ouvrage...). */
interface LinkedProject { id: string; name: string; roles: string[] }

type Tab = 'overview' | 'projects' | 'billing' | 'exchanges';
const TABS: Tab[] = ['overview', 'projects', 'billing', 'exchanges'];

interface Props {
  contacts: Contact[];
  /** Tous les contacts du cabinet, hors filtres : sert à choisir l'organisme. */
  allContacts?: Contact[];
  projects: Pick<Project, 'id' | 'name' | 'client_id'>[];
  canSelect: boolean;
  selectedIds: string[];
  onToggleSelected: (id: string) => void;
  onEdit: (contact: Contact) => void;
  /** Appelé après une modification de suivi : la page relit les contacts. */
  onChanged: () => void;
}

const STATUSES = ['prospect', 'en_discussion', 'client', 'partenaire', 'inactif'] as const;

const euro = (n: number) => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n);

function Row({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <div className="flex flex-col sm:flex-row gap-1 sm:gap-3 py-1.5 text-sm" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
      <dt className="sm:w-40 shrink-0" style={{ color: 'var(--tblr-muted)' }}>{label}</dt>
      <dd className="min-w-0 break-words" style={{ color: 'var(--tblr-text)' }}>{value}</dd>
    </div>
  );
}

// Nom de la personne ; contactName() donne la priorité à la société, ce qui masquait l'interlocuteur.
const personName = (c: Contact) => [c.first_name, c.last_name].map(s => (s || '').trim()).filter(Boolean).join(' ');
const displayName = (c: Contact) => personName(c) || contactName(c);

export function ContactsDetailView({ contacts, allContacts, projects, canSelect, selectedIds, onToggleSelected, onEdit, onChanged }: Props) {
  const { t } = useTranslation();
  const [activeId, setActiveId] = useState<string | null>(null);
  const [mobileFiche, setMobileFiche] = useState(false);
  const [tab, setTab] = useState<Tab>('overview');
  const id = useId();
  const listRef = useRef<HTMLUListElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const transition = useRef<'open' | 'back' | null>(null);
  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [saveError, setSaveError] = useState('');
  const [linked, setLinked] = useState<{ contactId: string; items: LinkedProject[] | null } | null>(null);

  // Une fiche reste ouverte tant qu'elle figure dans la liste filtrée ; sinon la première.
  const active = useMemo(
    () => contacts.find(c => c.id === activeId) || contacts[0] || null,
    [contacts, activeId],
  );

  useLayoutEffect(() => {
    const direction = transition.current;
    transition.current = null;
    // Sur ordinateur, le bouton d'ouverture reste visible et conserve son focus.
    // Sur téléphone la liste disparaît : déplacer le focus vers la fiche, et
    // le restituer au contact actif quand on revient.
    if (direction === 'open' && backRef.current?.getClientRects().length) headingRef.current?.focus();
    if (direction === 'back') listRef.current?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus();
  }, [mobileFiche, activeId]);

  useEffect(() => {
    if (tab !== 'billing' || invoices) return;
    fetchJson('/api/invoices').then(setInvoices).catch(() => setInvoices([]));
  }, [tab, invoices]);

  // Affaires où la fiche (ou sa société, ou ses interlocuteurs) tient un rôle : lot, cotraitant,
  // intervenant, maître d'ouvrage. Relu à chaque changement de fiche, de rattachement ou d'onglet.
  const projectsContactId = active?.id;
  const projectsCompanyId = active?.company_contact_id;
  useEffect(() => {
    if (tab !== 'projects' || !projectsContactId) return;
    let cancelled = false;
    fetchJson(`/api/contacts/${projectsContactId}/projects`)
      .then((items: LinkedProject[]) => { if (!cancelled) setLinked({ contactId: projectsContactId, items }); })
      .catch(() => { if (!cancelled) setLinked({ contactId: projectsContactId, items: null }); });
    return () => { cancelled = true; };
  }, [tab, projectsContactId, projectsCompanyId]);

  // Écrit seulement les champs de suivi passés ; le serveur les valide.
  const saveRelation = async (id: string, patch: Partial<Pick<Contact, 'company_contact_id' | 'relation_status' | 'relation_reminder_on' | 'relation_reminder_note'>>) => {
    setSaveError('');
    try {
      // fetchJson rend le JSON décodé et lève une erreur au message du serveur : pas de Response à lire.
      await fetchJson(`/api/contacts/${id}`, { method: 'PUT', body: JSON.stringify(patch) });
      onChanged();
    } catch (e: any) {
      setSaveError(e?.message || t('contacts_relation_save_failed'));
    }
  };

  if (!active) {
    return (
      <div className="rounded-lg p-10 text-center" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-muted)' }}>
        <IconUser size={32} className="mx-auto opacity-20 mb-2" />
        {t('no_contacts')}
      </div>
    );
  }

  const pool = allContacts && allContacts.length ? allContacts : contacts;
  const company = active.company_contact_id ? pool.find(c => c.id === active.company_contact_id) : undefined;
  const people = pool.filter(c => c.company_contact_id === active.id);
  const isOrganisme = estFicheOrganisme(active);
  const companyPickerChoices = organismesRattachables(pool, active.id)
    .map(c => ({ id: c.id, name: contactName(c), detail: [c.category, c.city].filter(Boolean).join(' · ') }))
    .sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  // Crée la fiche de l'organisme puis y rattache la personne ouverte. Il peut s'agir d'une société,
  // d'une association ou d'une collectivité : la catégorie est celle de la personne, pas « Entreprise ».
  // Quand le nom est celui déjà saisi sur la fiche, on reprend ses coordonnées.
  const createAndLinkCompany = async (name: string) => {
    setSaveError('');
    const sameAsFiche = name.trim().toLowerCase() === (active.company_name || '').trim().toLowerCase();
    try {
      const id = crypto.randomUUID();
      await fetchJson('/api/contacts', { method: 'POST', body: JSON.stringify({
        id, company_name: name.trim(), first_name: '', last_name: '', category: active.category || '',
        ...(sameAsFiche ? {
          vat_number: active.vat_number || '', address_work_street: active.address_work_street || '',
          address_work_zip: active.address_work_zip || '', address_work_city: active.address_work_city || '',
        } : {}),
        siret: sameAsFiche ? active.siret || '' : '', address: sameAsFiche ? active.address || '' : '',
        zip: sameAsFiche ? active.zip || '' : '', city: sameAsFiche ? active.city || '' : '',
      }) });
      await fetchJson(`/api/contacts/${active.id}`, { method: 'PUT', body: JSON.stringify({ company_contact_id: id }) });
      onChanged();
    } catch (e: any) {
      setSaveError(e?.message || t('contacts_relation_save_failed'));
    }
  };
  const reminderDue = !!active.relation_reminder_on && active.relation_reminder_on <= new Date().toISOString().slice(0, 10);
  // Liens issus du serveur (lot, cotraitant, intervenant, maître d'ouvrage) ; à défaut, le seul maître d'ouvrage connu de la page.
  const linkedProjects: LinkedProject[] = linked?.contactId === active.id && linked.items
    ? linked.items
    : projects.filter(p => p.client_id === active.id).map(p => ({ id: p.id, name: p.name, roles: [] }));
  const projectsLoading = tab === 'projects' && linked?.contactId !== active.id;
  const linkedInvoices = (invoices || []).filter(i => i.client_id === active.id);
  const missing = missingBuyerMentions(active);
  const email = active.email || active.email_work || active.email_home || '';
  const address = [active.address || active.address_work_street, [active.zip || active.address_work_zip, active.city || active.address_work_city].filter(Boolean).join(' ')].filter(Boolean).join(', ');

  return (
    <div className="rounded-lg overflow-hidden md:grid md:grid-cols-[18rem_1fr]" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
      <ul ref={listRef} tabIndex={0} className={`${mobileFiche ? 'hidden' : 'block'} md:block md:max-h-[70dvh] overflow-y-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]`} style={{ borderRight: '1px solid var(--tblr-border)' }} aria-label={t('contacts')}>
        {contacts.map(c => (
          <li key={c.id} className="flex items-center gap-2 px-3 py-2.5" style={{ borderBottom: '1px solid var(--tblr-border)', background: c.id === active.id ? 'var(--tblr-primary-lt)' : 'transparent' }}>
            {canSelect && (
              <input type="checkbox" aria-label={t('contacts_merge_select_one', { name: [personName(c), c.company_name].filter(Boolean).join(' · ') || contactName(c) })}
                checked={selectedIds.includes(c.id)} onChange={() => onToggleSelected(c.id)} />
            )}
            <button type="button" aria-current={c.id === active.id ? "true" : undefined} className="flex-1 min-w-0 text-left min-h-11 rounded focus-visible:outline-2 focus-visible:outline-[var(--tblr-primary)]"
              onClick={() => { transition.current = 'open'; setActiveId(c.id); setTab('overview'); setMobileFiche(true); }}>
              <div className="text-sm font-medium truncate" style={{ color: 'var(--tblr-text)' }}>{displayName(c)}</div>
              <div className="text-xs truncate" style={{ color: 'var(--tblr-muted)' }}>
                {c.company_name && !estFicheOrganisme(c) ? c.company_name : c.category || c.email || ''}
              </div>
            </button>
          </li>
        ))}
      </ul>

      <section aria-labelledby={`${id}-heading`} className={`${mobileFiche ? 'block' : 'hidden'} md:block min-w-0`}>
        <header className="flex items-start gap-3 p-4" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
          <button ref={backRef} type="button" className="md:hidden inline-flex min-h-11 min-w-11 items-center justify-center rounded focus-visible:outline-2 focus-visible:outline-[var(--tblr-primary)]" aria-label={t('contacts_detail_back')} onClick={() => { transition.current = 'back'; setMobileFiche(false); }}>
            <IconArrowLeft size={18} />
          </button>
          <div className="min-w-0 flex-1">
            <h3 ref={headingRef} id={`${id}-heading`} tabIndex={-1} className="text-base font-semibold truncate focus-visible:outline-2 focus-visible:outline-[var(--tblr-primary)]" style={{ color: 'var(--tblr-text)' }}>
              {isOrganisme
                ? <IconBuilding size={16} className="inline mr-1.5" style={{ color: 'var(--tblr-muted)' }} />
                : <IconUser size={16} className="inline mr-1.5" style={{ color: 'var(--tblr-muted)' }} />}
              {displayName(active)}
            </h3>
            <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{[isOrganisme ? '' : active.company_name, active.job_title, active.category].filter(Boolean).join(' · ')}</p>
          </div>
          <button type="button" aria-label={t('contacts_action_edit', { name: [personName(active), active.company_name].filter(Boolean).join(' · ') || contactName(active) })} onClick={() => onEdit(active)} className="inline-flex items-center min-h-11 gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium focus-visible:outline-2 focus-visible:outline-[var(--tblr-primary)]"
            style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}>
            <IconEdit size={15} /> {t('contacts_detail_edit')}
          </button>
        </header>

        <div role="tablist" aria-label={t('contacts_detail_tabs')} onKeyDown={e => navigateTabList(e, TABS, tab, next => setTab(next as Tab))} className="flex gap-1 px-3 overflow-x-auto" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
          {TABS.map(k => (
            <button key={k} id={`${id}-tab-${k}`} role="tab" type="button" aria-selected={tab === k} aria-controls={`${id}-panel`} tabIndex={tab === k ? 0 : -1} onClick={() => setTab(k)}
              className="px-3 py-2.5 min-h-11 text-sm font-medium whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]"
              style={{ color: tab === k ? 'var(--tblr-primary)' : 'var(--tblr-muted)', borderBottom: `2px solid ${tab === k ? 'var(--tblr-primary)' : 'transparent'}` }}>
              {t(`contacts_detail_tab_${k}`)}
            </button>
          ))}
        </div>

        <div className="p-4" id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${tab}`} tabIndex={0}>
          {tab === 'overview' && (
            <div className="space-y-5">
            <section aria-label={t('contacts_relation_title')} className="rounded-md p-3 space-y-3" style={{ border: '1px solid var(--tblr-border)' }}>
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-sm font-semibold" style={{ color: 'var(--tblr-text)' }}>{t('contacts_relation_title')}</h4>
                {active.category && <span className="text-xs px-2 py-0.5 rounded-full" style={{ border: '1px solid var(--tblr-border)', color: 'var(--tblr-muted)' }}>{active.category}</span>}
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-xs space-y-1 block" style={{ color: 'var(--tblr-muted)' }}>
                  {t('contacts_relation_status')}
                  <select className="w-full px-2 py-1.5 rounded-md text-sm pointer-coarse:min-h-11" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                    value={active.relation_status || ''} onChange={e => saveRelation(active.id, { relation_status: (e.target.value || null) as Contact['relation_status'] })}>
                    <option value="">{t('contacts_relation_none')}</option>
                    {STATUSES.map(s => <option key={s} value={s}>{t(`contacts_relation_status_${s}`)}</option>)}
                  </select>
                </label>
                <label className="text-xs space-y-1 block" style={{ color: reminderDue ? 'var(--tblr-danger)' : 'var(--tblr-muted)' }}>
                  {t('contacts_relation_reminder')}{reminderDue ? ` (${t('contacts_relation_due')})` : ''}
                  <input type="date" className="w-full px-2 py-1.5 rounded-md text-sm pointer-coarse:min-h-11" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                    value={active.relation_reminder_on || ''} onChange={e => saveRelation(active.id, { relation_reminder_on: e.target.value || null })} />
                </label>
              </div>
              <label className="text-xs space-y-1 block" style={{ color: 'var(--tblr-muted)' }}>
                {t('contacts_relation_note')}
                <input type="text" maxLength={500} key={active.id + (active.relation_reminder_note || '')} defaultValue={active.relation_reminder_note || ''}
                  className="w-full px-2 py-1.5 rounded-md text-sm pointer-coarse:min-h-11" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                  onBlur={e => { if (e.target.value !== (active.relation_reminder_note || '')) saveRelation(active.id, { relation_reminder_note: e.target.value }); }} />
              </label>
              {saveError && <p role="alert" className="text-xs" style={{ color: 'var(--tblr-danger)' }}>{saveError}</p>}
            </section>

            <section aria-label={t('contacts_company_section')} className="space-y-2">
              {people.length > 0 ? (
                <>
                  <h4 className="text-sm font-semibold" style={{ color: 'var(--tblr-text)' }}>{t('contacts_people_title', { count: people.length })}</h4>
                  <ul className="space-y-1">
                    {people.map(c => (
                      <li key={c.id} className="flex items-center justify-between gap-2 text-sm">
                        <button type="button" className="hover:underline text-left" style={{ color: 'var(--tblr-primary)' }} onClick={() => { setActiveId(c.id); setTab('overview'); }}>{displayName(c)}{c.job_title ? ` · ${c.job_title}` : ''}</button>
                        <button type="button" className="text-xs" style={{ color: 'var(--tblr-muted)' }} onClick={() => saveRelation(c.id, { company_contact_id: null })}>{t('contacts_company_detach')}</button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : null}
              {!isOrganisme && (
                <div className="text-xs space-y-1" style={{ color: 'var(--tblr-muted)' }}>
                  <span id={`${id}-organisme`} className="block">{t('contacts_col_company')}</span>
                  <CompanyPicker key={active.id}
                    choices={companyPickerChoices}
                    value={company ? { id: company.id, name: contactName(company) } : null}
                    textOnly={company ? '' : active.company_name || ''}
                    labelledBy={`${id}-organisme`}
                    onOpen={company && contacts.some(c => c.id === company.id) ? () => { setActiveId(company.id); setTab('overview'); } : undefined}
                    onSelect={id => saveRelation(active.id, { company_contact_id: id })}
                    onCreate={createAndLinkCompany} />
                </div>
              )}
            </section>
            <dl>
              {isOrganisme && <Row label={t('contacts_col_company')} value={active.company_name} />}
              <Row label={t('email')} value={email} />
              <Row label={t('phone')} value={active.phone || active.phone_mobile || active.phone_work} />
              <Row label={t('contacts_detail_address')} value={address} />
              <Row label="SIRET" value={active.siret} />
              <Row label={t('contacts_detail_tags')} value={active.tags} />
              <Row label={t('ca_amount')} value={active.ca_amount ? euro(Number(active.ca_amount)) : ''} />
              <Row label="Notes" value={active.notes} />
            </dl>
            </div>
          )}
          {tab === 'projects' && (
            projectsLoading && linkedProjects.length === 0
              ? <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>…</p>
              : linkedProjects.length === 0
                ? <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('contacts_detail_no_projects')}</p>
                : <ul className="space-y-2">{linkedProjects.map(p => (
                  <li key={p.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <a className="text-sm hover:underline" style={{ color: 'var(--tblr-primary)' }} href={`/projects/${p.id}`}>{p.name}</a>
                    {p.roles.map(r => (
                      <span key={r} className="text-xs px-2 py-0.5 rounded-full" style={{ border: '1px solid var(--tblr-border)', color: 'var(--tblr-muted)' }}>{r}</span>
                    ))}
                  </li>
                ))}</ul>
          )}
          {tab === 'billing' && (
            <div className="space-y-4">
              <p className="flex items-start gap-2 text-sm" style={{ color: missing.length ? 'var(--tblr-warning, #e67700)' : 'var(--tblr-success)' }}>
                {missing.length ? <IconAlertTriangle size={16} className="mt-0.5 shrink-0" /> : <IconCircleCheck size={16} className="mt-0.5 shrink-0" />}
                {missing.length
                  ? t('invoices_legal_mentions_missing', { list: missing.map(m => t(`invoices_legal_mention_${m}`)).join(', ') })
                  : t('invoices_legal_mentions_ok')}
              </p>
              {invoices === null
                ? <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>…</p>
                : linkedInvoices.length === 0
                  ? <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('contacts_detail_no_invoices')}</p>
                  : <ul className="text-sm divide-y" style={{ borderColor: 'var(--tblr-border)' }}>{linkedInvoices.map(i => (
                    <li key={i.id} className="flex justify-between gap-3 py-1.5" style={{ color: 'var(--tblr-text)' }}>
                      <span>{i.invoice_number || '---'}</span>
                      <span className="font-mono">{euro(Number(i.total_amount ?? i.amount ?? 0))}</span>
                    </li>
                  ))}</ul>}
            </div>
          )}
          {tab === 'exchanges' && <CorrespondenceTab localType="contact" localId={active.id} contactEmail={email} />}
        </div>
      </section>
    </div>
  );
}
