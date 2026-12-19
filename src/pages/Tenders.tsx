import { decisions } from '../../shared/tenderDecision';
import { CommercialStats, FacetFields } from '../components/TenderAnalysis';
import { matches, choices, classify, type Facets } from '../../shared/tenderFacets';
import { TenderDeadlineFields } from '../components/TenderDeadlineFields';
import { deadlineParts, formatDeadline } from '../lib/tenderDeadline';
import { ProjectCategorySelect } from '../components/ProjectCategorySelect';
import { awardCategory } from '../../shared/awardCategories';
import * as React from 'react';
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { IconPlus, IconFileText, IconCircleCheck, IconClock, IconAlertTriangle, IconDownload, IconX, IconTrash, IconEdit, IconArchive, IconFilter, IconSortAscending, IconSortDescending, IconEye, IconList, IconRss, IconBookmark, IconSearch, IconSparkles, IconChartBar } from '@tabler/icons-react';
import { motion, AnimatePresence } from 'motion/react';
import { launchOriginRef } from '../lib/launchOrigin';
import { formatCurrency, cn } from '../lib/utils';
import { statusLabel } from '../lib/statusLabel';
import { fetchJson } from '../lib/api';
import { ContactAutocomplete } from '../components/ContactAutocomplete';
import { ContactModal } from '../components/ContactModal';
import { CONTACT_CATEGORY_CLIENT, CONTACT_CATEGORY_COTRAITANT, isClientContact } from '../lib/contactCategories';
import { TenderRssWatch } from '../components/TenderRssWatch';
import { TenderRssSelected } from '../components/TenderRssSelected';
import { TenderRssAiProposals } from '../components/TenderRssAiProposals';
import { TenderCompetitiveWatch } from '../components/awardNotices/TenderCompetitiveWatch';
import type { Tender, Contact, Milestone, MiqcpAssessment } from '../types';
import { useTranslation } from 'react-i18next';
import MilestoneGantt from '../components/MilestoneGantt';
import { MobileAccordionTable } from '../components/MobileAccordionTable';
import { MiqcpComplexityWizardModal } from '../components/MiqcpComplexityWizardModal';
import { Pagination } from '../components/ui/Pagination';
import { usePagination } from '../hooks/usePagination';

export default function Tenders() {
  const { t } = useTranslation();
  const [tenders, setTenders] = useState<Tender[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isContactModalOpen, setIsContactModalOpen] = useState(false);
  const [contactModalCategory, setContactModalCategory] = useState<string>(CONTACT_CATEGORY_CLIENT);
  const [isSaving, setIsSaving] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [editingTender, setEditingTender] = useState<Tender | null>(null);
  const [formSpecialties, setFormSpecialties] = useState<{id?: string, specialty_name: string, contact_id?: string}[]>([]);
  const [formMilestones, setFormMilestones] = useState<{id?: string, title: string, due_date: string, completed: boolean, duration_days?: number, dependencies?: string[]}[]>([]);
  // Le diagramme n'affiche que les dates renseignées ; il édite la liste du formulaire, enregistrée avec l'appel d'offres.
  const ganttMilestones: Milestone[] = formMilestones
    .filter((m): m is typeof m & { id: string } => !!m.id && !!m.due_date && !!m.title.trim())
    .map(m => ({ id: m.id, tender_id: editingTender?.id, title: m.title, due_date: m.due_date, completed: !!m.completed, duration_days: m.duration_days, dependencies: m.dependencies }));
  const initialTenderState: Partial<Tender> = {
    title: '',
    client: '',
    submission_deadline: '',
    value: 0,
    mandataire_id: '',
    type: 'Concours',
    surface: 0,
    construction_cost: 0,
    honoraires_percent: 0,
    complexity_rate: undefined,
    base_fee_percent: undefined,
    mandatory_visit: false,
    visit_date: '',
    withdrawal_deadline: '',
    ville_execution: ''
  };
  const [newTender, setNewTender] = useState<Partial<Tender>>(initialTenderState);
  const [decision, setDecision] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [facets, setFacets] = useState<Facets>({});
  const [category, setCategory] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('All');
  const [filterType, setFilterType] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortByDeadline, setSortByDeadline] = useState<'asc' | 'desc' | null>(null);
  const [activeTab, setActiveTab] = useState<'list' | 'proposals' | 'selected' | 'watch' | 'competition'>('list');
  const [isMiqcpWizardOpen, setIsMiqcpWizardOpen] = useState(false);

  const tenderMiqcpAssessment: MiqcpAssessment | null = React.useMemo(() => {
    if (!newTender.miqcp_assessment) return null;
    try { return JSON.parse(newTender.miqcp_assessment); } catch { return null; }
  }, [newTender.miqcp_assessment]);

  const handleApplyTenderMiqcpAssessment = (result: { complexityRate: number; baseFeePercent: number; assessment: MiqcpAssessment }) => {
    setNewTender(prev => ({
      ...prev,
      complexity_rate: result.complexityRate,
      base_fee_percent: result.baseFeePercent,
      miqcp_assessment: JSON.stringify(result.assessment),
      construction_cost: result.assessment.montantTravauxHT,
    }));
    setIsMiqcpWizardOpen(false);
  };

  // Auto-calculate honoraires_percent when the MIQCP factors change
  useEffect(() => {
    if (newTender.complexity_rate && newTender.base_fee_percent) {
      const calculated = Number((newTender.base_fee_percent * newTender.complexity_rate).toFixed(4));
      if (Math.abs(calculated - (newTender.honoraires_percent || 0)) > 0.0001) {
        setNewTender(prev => ({ ...prev, honoraires_percent: calculated }));
      }
    }
  }, [newTender.complexity_rate, newTender.base_fee_percent]);

  useEffect(() => {
    const loadData = async () => {
      try {
        const [tendersData, contactsData] = await Promise.all([
          fetchJson<any[]>('/api/tenders'),
          fetchJson<Contact[]>('/api/contacts')
        ]);

        const formattedTenders = tendersData.map((t: any) => ({
          ...t,
          mandatory_visit: !!t.mandatory_visit
        }));
        setTenders(formattedTenders);
        setContacts(contactsData);
      } catch (err) {
        console.error('Tenders data fetch failed:', err);
      }
    };

    loadData();
    fetchMilestones();
  }, []);

  const fetchMilestones = async () => {
    try {
      const data = await fetchJson<Milestone[]>('/api/milestones');
      setMilestones(data);
    } catch (err) {
      console.error('Milestones fetch failed:', err);
    }
  };

  const addSpecialtyRow = () => {
    setFormSpecialties([...formSpecialties, { specialty_name: '', contact_id: '' }]);
  };

  const removeSpecialtyRow = (index: number) => {
    setFormSpecialties(formSpecialties.filter((_, i) => i !== index));
  };

  const updateSpecialty = (index: number, field: string, value: string) => {
    const updated = [...formSpecialties];
    updated[index] = { ...updated[index], [field]: value } as any;
    setFormSpecialties(updated);
  };

  const addMilestoneRow = () => {
    setFormMilestones([...formMilestones, { id: crypto.randomUUID(), title: '', due_date: '', completed: false }]);
  };

  const removeMilestoneRow = (index: number) => {
    setFormMilestones(formMilestones.filter((_, i) => i !== index));
  };

  const updateMilestone = (index: number, field: string, value: any) => {
    const updated = [...formMilestones];
    updated[index] = { ...updated[index], [field]: value };
    setFormMilestones(updated);
  };

  const handleCreateBid = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    try {
      const url = editingTender ? `/api/tenders/${editingTender.id}` : '/api/tenders';
      const method = editingTender ? 'PUT' : 'POST';

      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...newTender,
          status: editingTender ? newTender.status : 'Draft',
          notes: newTender.notes || '',
          specialties_list: formSpecialties,
          milestones_list: formMilestones
        })
      });
      if (!res.ok) throw new Error('Failed to save tender');
      const savedTender = await res.json();
      const formattedTender = {
        ...savedTender,
        mandatory_visit: !!savedTender.mandatory_visit
      };

      if (editingTender) {
        setTenders(tenders.map(t => t.id === formattedTender.id ? formattedTender : t));
      } else {
        setTenders([formattedTender, ...tenders]);
      }

      setShowSuccess(true);
      setTimeout(() => {
        setIsModalOpen(false);
        setEditingTender(null);
        setFormSpecialties([]);
        setFormMilestones([]);
        setNewTender(initialTenderState);
        setShowSuccess(false);
        fetchMilestones();
      }, 1000);
    } catch (err) {
      console.error(err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleEditClick = (tender: Tender) => {
    setEditingTender(tender);
    setNewTender(tender);
    setFormSpecialties(tender.specialties_list || []);
    setFormMilestones(milestones.filter(m => m.tender_id === tender.id).map(m => ({ id: m.id, title: m.title, due_date: m.due_date, completed: m.completed, duration_days: m.duration_days, dependencies: m.dependencies })));
    setIsModalOpen(true);
  };

  const handleArchive = async (tender: Tender) => {
    try {
      const res = await fetch(`/api/tenders/${tender.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...tender,
          archived: !tender.archived
        })
      });
      if (!res.ok) throw new Error('Failed to archive tender');
      const updatedTender = await res.json();
      setTenders(tenders.map(t => t.id === updatedTender.id ? { ...updatedTender, mandatory_visit: !!updatedTender.mandatory_visit } : t));
    } catch (err) {
      console.error(err);
    }
  };

  const normalizedSearch = searchQuery.trim().toLowerCase();

  const filteredTenders = tenders.filter(t => {
    const day = deadlineParts(t.submission_deadline).date;
    if (fromDate && (!day || day < fromDate)) return false;
    if (toDate && (!day || day > toDate)) return false;
    if (decision && (t.bid_assessment?.decision ?? 'pending') !== decision) return false;
    if (!matches(t, facets)) return false;
    if (category && (t.project_category || awardCategory(t.title)) !== category) return false;
    const statusMatch = filterStatus === 'All' || t.status === filterStatus;
    const typeMatch = filterType === 'All' || t.type === filterType;
    if (!statusMatch || !typeMatch) return false;
    if (!normalizedSearch) return true;
    const haystack = [
      t.title,
      t.client,
      t.ville_execution,
      t.mandataire_name,
      t.type,
      ...(t.specialties_list || []).map(s => s.specialty_name),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(normalizedSearch);
  });

  const sortedTenders = [...filteredTenders].sort((a, b) => {
    if (!sortByDeadline) return 0;
    const dateA = new Date(a.submission_deadline).getTime();
    const dateB = new Date(b.submission_deadline).getTime();
    return sortByDeadline === 'asc' ? dateA - dateB : dateB - dateA;
  });

  const activeTenders = sortedTenders.filter(t => !t.archived);
  const archivedTenders = sortedTenders.filter(t => t.archived);

  const activePagination = usePagination(activeTenders);
  const archivedPagination = usePagination(archivedTenders);

  const handleOpenCreateModal = () => {
    setEditingTender(null);
    setNewTender(initialTenderState);
    setFormSpecialties([]);
    setFormMilestones([]);
    setIsModalOpen(true);
  };

  const handleExportXLSX = async () => {
    const { exporterListe, FORMAT_EURO } = await import('../lib/xlsxLetterhead');
    let settings: any = {};
    try { settings = (await fetch('/api/settings').then(r => r.ok ? r.json() : null)) ?? {}; } catch { /* */ }
    const translate = t;
    await exporterListe({
      fichier: 'appels-offres.xlsx',
      nom: "Appels d'offres",
      title: "Appels d'offres",
      subtitle: `${filteredTenders.length} dossier${filteredTenders.length > 1 ? 's' : ''}`,
      settings,
      colonnes: [
        { cle: 'titre', header: 'Titre', width: 38 },
        { cle: 'ville', header: "Ville d'exécution", width: 22 },
        { cle: 'client', header: 'Client', width: 26 },
        { cle: 'decision', header: t('bid_decision'), width: 23 },
        { cle: 'category', header: t('ta_category'), width: 26 },
        ...Object.keys(choices).map(cle => ({ cle, header: t('ta_' + cle), width: 24 })),
        { cle: 'statut', header: 'Statut', width: 14 },
        { cle: 'type', header: 'Type', width: 14 },
        { cle: 'rendu', header: 'Date de rendu', width: 16, align: 'center' },
        { cle: 'valeur', header: 'Valeur estimée', width: 18, align: 'right', numFmt: FORMAT_EURO },
        { cle: 'honoraires', header: 'Honoraires (%)', width: 14, align: 'right', numFmt: '0.##' },
        { cle: 'surface', header: 'Surface (m²)', width: 14, align: 'right', numFmt: '#,##0.##' },
        { cle: 'travaux', header: 'Coût travaux', width: 18, align: 'right', numFmt: FORMAT_EURO },
      ],
      lignes: filteredTenders.map(t => ({
        titre: t.title, ville: t.ville_execution || '', client: t.client || '',
        decision: translate('bid_' + (t.bid_assessment?.decision ?? 'pending')),
        category: translate('award_cat_' + (t.project_category || awardCategory(t.title))),
        ...Object.fromEntries(Object.entries(classify(t)).map(([key, value]) => [key, translate('ta_' + value)])),
        statut: t.status || '', type: t.type || '', rendu: t.submission_deadline || '',
        valeur: t.value || '', honoraires: t.honoraires_percent || '',
        surface: t.surface || '', travaux: t.construction_cost || '',
      })),
    });
  };

  const getStatusIcon = (status: Tender['status']) => {
    switch (status) {
      case 'Won': return <IconCircleCheck className="w-4 h-4" style={{ color: 'var(--tblr-success)' }} />;
      case 'Lost': return <IconAlertTriangle className="w-4 h-4" style={{ color: 'var(--tblr-danger)' }} />;
      case 'Submitted': return <IconClock className="w-4 h-4" style={{ color: 'var(--tblr-primary)' }} />;
      default: return <IconFileText className="w-4 h-4" style={{ color: 'var(--tblr-muted)' }} />;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold" style={{ color: 'var(--tblr-text)' }}>{t('tenders')}</h2>
          <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('tenders_subtitle')}</p>
        </div>
        {activeTab === 'list' && (
        <motion.button
          whileHover={{ scale: 1.02 }}
          whileTap={{ scale: 0.98 }}
          onClick={handleOpenCreateModal}
          className="flex items-center gap-2 px-4 py-2 rounded-md font-medium transition-colors shadow-sm"
          style={{ background: 'var(--tblr-primary)', color: '#fff' }}
        >
          <IconPlus size={18} />
          {t('create_bid')}
        </motion.button>
        )}
      </div>

      <div className="flex items-center gap-2 border-b" style={{ borderColor: 'var(--tblr-border)' }}>
        <button
          onClick={() => setActiveTab('list')}
          className="flex items-center gap-2 px-4 py-2 text-sm font-medium -mb-px border-b-2 transition-colors"
          style={{
            borderColor: activeTab === 'list' ? 'var(--tblr-primary)' : 'transparent',
            color: activeTab === 'list' ? 'var(--tblr-primary)' : 'var(--tblr-muted)'
          }}
        >
          <IconList size={16} />
          {t('tenders')}
        </button>
        <button
          onClick={() => setActiveTab('proposals')}
          className="flex items-center gap-2 px-4 py-2 text-sm font-medium -mb-px border-b-2 transition-colors"
          style={{
            borderColor: activeTab === 'proposals' ? 'var(--tblr-primary)' : 'transparent',
            color: activeTab === 'proposals' ? 'var(--tblr-primary)' : 'var(--tblr-muted)'
          }}
        >
          <IconSparkles size={16} />
          {t('tender_ai_tab_label')}
        </button>
        <button
          onClick={() => setActiveTab('selected')}
          className="flex items-center gap-2 px-4 py-2 text-sm font-medium -mb-px border-b-2 transition-colors"
          style={{
            borderColor: activeTab === 'selected' ? 'var(--tblr-primary)' : 'transparent',
            color: activeTab === 'selected' ? 'var(--tblr-primary)' : 'var(--tblr-muted)'
          }}
        >
          <IconBookmark size={16} />
          {t('tender_rss_selected_tab_label')}
        </button>
        <button
          onClick={() => setActiveTab('watch')}
          className="flex items-center gap-2 px-4 py-2 text-sm font-medium -mb-px border-b-2 transition-colors"
          style={{
            borderColor: activeTab === 'watch' ? 'var(--tblr-primary)' : 'transparent',
            color: activeTab === 'watch' ? 'var(--tblr-primary)' : 'var(--tblr-muted)'
          }}
        >
          <IconRss size={16} />
          {t('tender_rss_tab_label')}
        </button>
        <button
          onClick={() => setActiveTab('competition')}
          className="flex items-center gap-2 px-4 py-2 text-sm font-medium -mb-px border-b-2 transition-colors"
          style={{
            borderColor: activeTab === 'competition' ? 'var(--tblr-primary)' : 'transparent',
            color: activeTab === 'competition' ? 'var(--tblr-primary)' : 'var(--tblr-muted)'
          }}
        >
          <IconChartBar size={16} />
          {t('award_tab_label')}
        </button>
      </div>

      {activeTab === 'proposals' && <TenderRssAiProposals />}

      {activeTab === 'selected' && <TenderRssSelected />}

      {activeTab === 'watch' && <TenderRssWatch />}

      {activeTab === 'competition' && <TenderCompetitiveWatch />}

      {activeTab === 'list' && (
      <>
      <div className="flex flex-wrap gap-4 items-center">
        <FacetFields value={facets} change={setFacets} />
        <label className="text-sm">{t('bid_decision')}
          <select className="tblr-input ml-2" value={decision} onChange={e => setDecision(e.target.value)}>
            <option value="">{t('ta_all')}</option>
            {decisions.map(key => <option key={key} value={key}>{t('bid_' + key)}</option>)}
          </select>
        </label>
        <fieldset className="flex flex-wrap items-center gap-2 text-sm">
          <legend className="sr-only">{t('ta_deadline')}</legend>
          <span>{t('ta_deadline')}</span>
          <label>{t('award_filter_from')} <input type="date" className="tblr-input" max={toDate || undefined}
            value={fromDate} onChange={e => setFromDate(e.target.value)} /></label>
          <label>{t('award_filter_to')} <input type="date" className="tblr-input" min={fromDate || undefined}
            value={toDate} onChange={e => setToDate(e.target.value)} /></label>
          {(fromDate || toDate) && <button className="btn btn-sm" onClick={() => { setFromDate(''); setToDate(''); }}>{t('ta_all')}</button>}
        </fieldset>
      </div>
      <CommercialStats rows={filteredTenders} />
      <div
        className="flex flex-col md:flex-row flex-wrap gap-4 items-center justify-between p-4 rounded-lg shadow-sm"
        style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}
      >
        <div className="relative w-full md:w-72">
          <IconSearch className="absolute left-3 top-1/2 -translate-y-1/2" size={18} style={{ color: 'var(--tblr-muted)' }} />
          <input
            type="text"
            placeholder={t('tenders_search_placeholder')}
            className="w-full pl-10 pr-4 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 text-sm"
            style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-4 w-full md:w-auto">
          <ProjectCategorySelect value={category} onChange={setCategory} />
          <div className="flex items-center gap-2">
            <IconFilter size={18} style={{ color: 'var(--tblr-muted)' }} />
            <select
              value={filterStatus}
              onChange={e => setFilterStatus(e.target.value)}
              className="rounded-lg px-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-blue-500"
              style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
            >
              <option value="All">{t('tenders_all_statuses')}</option>
              <option value="Draft">{statusLabel('Draft')}</option>
              <option value="Submitted">{statusLabel('Submitted')}</option>
              <option value="Won">{statusLabel('Won')}</option>
              <option value="Lost">{statusLabel('Lost')}</option>
            </select>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={filterType}
              onChange={e => setFilterType(e.target.value)}
              className="rounded-lg px-3 py-1.5 text-sm outline-none focus:ring-2 focus:ring-blue-500"
              style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
            >
              <option value="All">{t('tenders_all_types')}</option>
              <option value="Concours">Concours</option>
              <option value="MAPA">MAPA</option>
              <option value="Other">Other</option>
            </select>
          </div>
        </div>
        <div className="flex items-center gap-2 w-full md:w-auto">
          <button
            onClick={() => setSortByDeadline(prev => prev === 'asc' ? 'desc' : 'asc')}
            className="flex items-center gap-2 px-4 py-1.5 rounded-lg text-sm font-medium transition-colors"
            style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
          >
            {sortByDeadline === 'asc' ? <IconSortAscending size={18} /> : <IconSortDescending size={18} />}
            {t('tenders_sort_by_deadline')}
          </button>
          <button
            onClick={handleExportXLSX}
            className="flex items-center gap-2 px-4 py-1.5 rounded-lg text-sm font-medium transition-colors"
            style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
          >
            <IconDownload size={18} />
            Export XLSX
          </button>
        </div>
      </div>

      <div
        className="rounded-lg overflow-hidden"
        style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}
      >
        {/* Mobile accordion */}
        <div className="md:hidden">
          <MobileAccordionTable
            data={activePagination.pageItems}
            keyField="id"
            emptyText={normalizedSearch ? t('tenders_no_search_results') : t('tenders_no_active')}
            columns={[
              { label: t('description'), primary: true, render: t => (
                <div>
                  <p className="font-medium text-sm">{t.title}</p>
                  <p className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>{t.mandataire_name || '---'}</p>
                </div>
              )},
              { label: t('bid_decision'), render: td => t('bid_' + (td.bid_assessment?.decision ?? 'pending')) },
              { label: t('client'), render: td => td.client_name || '---' },
              { label: 'Type', render: td => td.type || '---' },
              { label: t('deadline'), render: td => td.deadline ? new Date(td.deadline).toLocaleDateString('fr-FR') : '---' },
              { label: t('valuation'), render: td => td.valuation ? `${td.valuation.toLocaleString('fr-FR')} €` : '---' },
              { label: t('status'), render: td => (
                <span className="px-2 py-0.5 rounded-full text-[0.6875rem] font-bold uppercase" style={{
                  background: td.status === 'Won' ? 'rgba(47,179,135,0.1)' : td.status === 'Lost' ? 'rgba(214,57,57,0.1)' : 'var(--tblr-primary-lt)',
                  color: td.status === 'Won' ? 'var(--tblr-success)' : td.status === 'Lost' ? 'var(--tblr-danger)' : 'var(--tblr-primary)',
                  border: '1px solid currentColor',
                }}>{statusLabel(td.status)}</span>
              )},
            ]}
            actions={td => (
              <div className="flex gap-2">
                <Link to={`/tenders/${td.id}`} className="p-1.5 rounded-lg" style={{ color: 'var(--tblr-primary)', background: 'var(--tblr-primary-lt)' }}><IconEye size={15} /></Link>
                <button onClick={() => handleEditClick(td)} className="p-1.5 rounded-lg" style={{ color: 'var(--tblr-muted)', background: 'var(--tblr-surface-2)' }}><IconEdit size={15} /></button>
              </div>
            )}
          />
        </div>

        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="min-w-full text-left text-sm">
            <thead>
              <tr style={{ background: 'var(--tblr-surface-2)', borderBottom: '1px solid var(--tblr-border)' }}>
                <th className="px-6 py-3 font-medium uppercase tracking-wider text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('description')}</th>
                <th className="px-6 py-3 font-medium uppercase tracking-wider text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('client')}</th>
                <th className="px-6 py-3 font-medium uppercase tracking-wider text-xs" style={{ color: 'var(--tblr-muted)' }}>Type</th>
                <th className="px-6 py-3 font-medium uppercase tracking-wider text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('tenders_col_specialties')}</th>
                <th className="px-6 py-3 font-medium uppercase tracking-wider text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('deadline')}</th>
                <th className="px-6 py-3 font-medium uppercase tracking-wider text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('valuation')}</th>
                <th className="px-6 py-3 font-medium uppercase tracking-wider text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('status')}</th>
                <th className="px-6 py-3 font-medium uppercase tracking-wider text-xs text-right" style={{ color: 'var(--tblr-muted)' }}>{t('actions')}</th>
              </tr>
            </thead>
            <tbody style={{ borderTop: '1px solid var(--tblr-border)' }}>
              {activePagination.pageItems.map((tender) => (
                <tr
                  key={tender.id}
                  className="transition-colors"
                  style={{ borderBottom: '1px solid var(--tblr-border)' }}
                  onMouseEnter={e => (e.currentTarget.style.background = 'var(--tblr-surface-2)')}
                  onMouseLeave={e => (e.currentTarget.style.background = '')}
                >
                  <td className="px-6 py-4">
                    <div className="flex flex-col">
                      <Link
                        to={`/tenders/${tender.id}`}
                        className="font-medium hover:underline transition-colors"
                        style={{ color: 'var(--tblr-text)' }}
                        onMouseEnter={e => (e.currentTarget.style.color = 'var(--tblr-primary)')}
                        onMouseLeave={e => (e.currentTarget.style.color = 'var(--tblr-text)')}
                      >
                        {tender.title}
                        {tender.bid_assessment && <span className="block text-xs text-muted">{t('bid_' + tender.bid_assessment.decision)}</span>}
                      </Link>
                      <span className="text-xs text-muted">{t(`award_cat_${tender.project_category || awardCategory(tender.title)}`)}</span>
                      <span className="text-[0.6875rem] uppercase tracking-tight" style={{ color: 'var(--tblr-muted)' }}>{tender.mandataire_name || 'No representative'}</span>
                    </div>
                  </td>
                  <td className="px-6 py-4" style={{ color: 'var(--tblr-text)' }}>{tender.client}</td>
                  <td className="px-6 py-4">
                    <span
                      className="px-2 py-0.5 rounded text-[0.6875rem] font-bold uppercase"
                      style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-muted)' }}
                    >
                      {tender.type || 'N/A'}
                    </span>
                  </td>
                  <td className="px-6 py-4">
                    <div className="flex flex-wrap gap-1 max-w-xs">
                      {tender.specialties_list && tender.specialties_list.length > 0 ? (
                        tender.specialties_list.map((spec, i) => (
                          <div
                            key={i}
                            className="flex flex-col rounded px-1.5 py-0.5"
                            style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)' }}
                          >
                            <span className="text-[0.6875rem] font-bold uppercase leading-tight" style={{ color: 'var(--tblr-muted)' }}>{spec.specialty_name}</span>
                            <span className="text-[0.6875rem] leading-tight" style={{ color: 'var(--tblr-text)' }}>{spec.contact_name || 'TBD'}</span>
                          </div>
                        ))
                      ) : (
                        <span className="text-xs italic" style={{ color: 'var(--tblr-muted)' }}>{t('tenders_no_specialties')}</span>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-4" style={{ color: 'var(--tblr-text)' }}>
                    <div className="flex flex-col">
                      <span>{formatDeadline(tender.submission_deadline)}</span>
                      {tender.withdrawal_deadline && (
                        <span className="text-[0.6875rem]" style={{ color: 'var(--tblr-danger)' }}>{t('tenders_withdrawal_label')} {new Date(tender.withdrawal_deadline).toLocaleDateString()}</span>
                      )}
                    </div>
                  </td>
                  <td className="px-6 py-4 font-mono" style={{ color: 'var(--tblr-text)' }}>{formatCurrency(tender.value)}</td>
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-2">
                      {getStatusIcon(tender.status)}
                      <span className="font-medium" style={{ color: 'var(--tblr-text)' }}>{statusLabel(tender.status)}</span>
                    </div>
                  </td>
                  <td className="px-6 py-4 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <Link
                        to={`/tenders/${tender.id}`}
                        className="p-2 rounded-lg transition-colors"
                        style={{ color: 'var(--tblr-muted)' }}
                        title="View Details"
                        onMouseEnter={e => (e.currentTarget.style.color = 'var(--tblr-primary)')}
                        onMouseLeave={e => (e.currentTarget.style.color = 'var(--tblr-muted)')}
                      >
                        <IconEye size={18} />
                      </Link>
                      <button
                        onClick={() => handleEditClick(tender)}
                        className="p-2 rounded-lg transition-colors"
                        style={{ color: 'var(--tblr-muted)' }}
                        title="Edit"
                        onMouseEnter={e => (e.currentTarget.style.color = 'var(--tblr-text)')}
                        onMouseLeave={e => (e.currentTarget.style.color = 'var(--tblr-muted)')}
                      >
                        <IconEdit size={18} />
                      </button>
                      <button
                        onClick={() => handleArchive(tender)}
                        className="p-2 rounded-lg transition-colors"
                        style={{ color: 'var(--tblr-muted)' }}
                        title="Archive"
                        onMouseEnter={e => (e.currentTarget.style.color = 'var(--tblr-text)')}
                        onMouseLeave={e => (e.currentTarget.style.color = 'var(--tblr-muted)')}
                      >
                        <IconArchive size={18} />
                      </button>
                      <button
                        className="p-2 rounded-lg transition-colors"
                        style={{ color: 'var(--tblr-muted)' }}
                        onMouseEnter={e => (e.currentTarget.style.color = 'var(--tblr-text)')}
                        onMouseLeave={e => (e.currentTarget.style.color = 'var(--tblr-muted)')}
                      >
                        <IconDownload size={18} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {activeTenders.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-6 py-12 text-center" style={{ color: 'var(--tblr-muted)' }}>
                    <div className="flex flex-col items-center gap-2">
                      <IconFileText size={32} className="opacity-20" />
                      <p>{normalizedSearch ? t('tenders_no_search_results') : t('tenders_no_active')}</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          currentPage={activePagination.currentPage}
          totalPages={activePagination.totalPages}
          totalItems={activePagination.totalItems}
          pageSize={activePagination.pageSize}
          onPageChange={activePagination.setPage}
          className="border-t"
          style={{ borderColor: 'var(--tblr-border)' }}
        />
      </div>

      {archivedTenders.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center gap-2" style={{ color: 'var(--tblr-muted)' }}>
            <IconArchive size={20} />
            <h3 className="text-lg font-bold">{t('tenders_archived_title')}</h3>
          </div>
          <div
            className="rounded-lg overflow-hidden shadow-sm opacity-75"
            style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}
          >
            <div className="overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead>
                  <tr style={{ background: 'var(--tblr-surface-2)', borderBottom: '1px solid var(--tblr-border)' }}>
                    <th className="px-6 py-3 font-medium uppercase tracking-wider text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('description')}</th>
                    <th className="px-6 py-3 font-medium uppercase tracking-wider text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('client')}</th>
                    <th className="px-6 py-3 font-medium uppercase tracking-wider text-xs" style={{ color: 'var(--tblr-muted)' }}>Type</th>
                    <th className="px-6 py-3 font-medium uppercase tracking-wider text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('deadline')}</th>
                    <th className="px-6 py-3 font-medium uppercase tracking-wider text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('status')}</th>
                    <th className="px-6 py-3 font-medium uppercase tracking-wider text-xs text-right" style={{ color: 'var(--tblr-muted)' }}>{t('actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {archivedPagination.pageItems.map((tender) => (
                    <tr
                      key={tender.id}
                      className="transition-colors"
                      style={{ borderBottom: '1px solid var(--tblr-border)' }}
                      onMouseEnter={e => (e.currentTarget.style.background = 'var(--tblr-surface-2)')}
                      onMouseLeave={e => (e.currentTarget.style.background = '')}
                    >
                      <td className="px-6 py-4">
                        <div className="flex flex-col">
                          <Link
                            to={`/tenders/${tender.id}`}
                            className="font-medium hover:underline transition-colors"
                            style={{ color: 'var(--tblr-text)' }}
                            onMouseEnter={e => (e.currentTarget.style.color = 'var(--tblr-primary)')}
                            onMouseLeave={e => (e.currentTarget.style.color = 'var(--tblr-text)')}
                          >
                            {tender.title}
                            {tender.bid_assessment && <span className="block text-xs text-muted">{t('bid_' + tender.bid_assessment.decision)}</span>}
                          </Link>
                          <span className="text-xs text-muted">{t(`award_cat_${tender.project_category || awardCategory(tender.title)}`)}</span>
                          <span className="text-[0.6875rem] uppercase tracking-tight" style={{ color: 'var(--tblr-muted)' }}>{tender.mandataire_name || t('tenders_no_representative')}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4" style={{ color: 'var(--tblr-text)' }}>{tender.client}</td>
                      <td className="px-6 py-4">
                        <span
                          className="px-2 py-0.5 rounded text-[0.6875rem] font-bold uppercase"
                          style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-muted)' }}
                        >
                          {tender.type || 'N/A'}
                        </span>
                      </td>
                      <td className="px-6 py-4" style={{ color: 'var(--tblr-text)' }}>
                        {formatDeadline(tender.submission_deadline)}
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex items-center gap-2">
                          {getStatusIcon(tender.status)}
                          <span className="font-medium" style={{ color: 'var(--tblr-text)' }}>{statusLabel(tender.status)}</span>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => handleArchive(tender)}
                            className="p-2 rounded-lg transition-colors"
                            style={{ color: 'var(--tblr-muted)' }}
                            title="Unarchive"
                            onMouseEnter={e => (e.currentTarget.style.color = 'var(--tblr-text)')}
                            onMouseLeave={e => (e.currentTarget.style.color = 'var(--tblr-muted)')}
                          >
                            <IconPlus size={18} className="rotate-45" />
                          </button>
                          <button
                            onClick={async () => {
                              if (!confirm(t('tenders_confirm_delete'))) return;
                              try {
                                const res = await fetch(`/api/tenders/${tender.id}`, { method: 'DELETE' });
                                if (res.ok) setTenders(tenders.filter(t => t.id !== tender.id));
                              } catch (err) {
                                console.error(err);
                              }
                            }}
                            className="p-2 rounded-lg transition-colors"
                            style={{ color: 'var(--tblr-muted)' }}
                            title="Delete"
                            onMouseEnter={e => (e.currentTarget.style.color = 'var(--tblr-danger)')}
                            onMouseLeave={e => (e.currentTarget.style.color = 'var(--tblr-muted)')}
                          >
                            <IconTrash size={18} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              currentPage={archivedPagination.currentPage}
              totalPages={archivedPagination.totalPages}
              totalItems={archivedPagination.totalItems}
              pageSize={archivedPagination.pageSize}
              onPageChange={archivedPagination.setPage}
              className="border-t"
              style={{ borderColor: 'var(--tblr-border)' }}
            />
          </div>
        </div>
      )}

      <AnimatePresence>
        {isModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
            <motion.div
              ref={launchOriginRef}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="rounded-lg shadow-xl w-full max-w-xl overflow-hidden"
              style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}
            >
              <div
                className="p-6 flex items-center justify-between"
                style={{ borderBottom: '1px solid var(--tblr-border)' }}
              >
                <h3 className="text-xl font-bold" style={{ color: 'var(--tblr-text)' }}>
                  {editingTender ? t('tenders_edit_title') : t('tenders_create_title')}
                </h3>
                <button
                  onClick={() => setIsModalOpen(false)}
                  style={{ color: 'var(--tblr-muted)' }}
                >
                  <IconX size={20} />
                </button>
              </div>
              <form onSubmit={handleCreateBid} className="p-6 pb-64 space-y-4 max-h-[85dvh] overflow-y-auto">
                <div className="grid grid-cols-2 gap-4">
                  <div className="col-span-2">
                    <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tenders_project_title_label')}</label>
                    <input
                      required
                      placeholder="Réhabilitation du bâtiment URSSAF de Lorraine - S..."
                      className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                      style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                      value={newTender.title || ''}
                      onChange={e => setNewTender({...newTender, title: e.target.value})}
                    />
                  </div>
                  <div>
                    <div className="flex justify-between items-center mb-1">
                      <label className="block text-sm font-medium" style={{ color: 'var(--tblr-text)' }}>{t('tenders_awarding_entity_label')}</label>
                    </div>
                    <ContactAutocomplete
                      contacts={contacts.filter(isClientContact)}
                      value={contacts.find(c => (c.company_name || `${c.first_name} ${c.last_name}`) === newTender.client)?.id || ''}
                      onChange={id => {
                        const contact = contacts.find(c => c.id === id);
                        if (contact) {
                          setNewTender({...newTender, client: contact.company_name || `${contact.first_name} ${contact.last_name}`});
                        }
                      }}
                      onAddNew={() => { setContactModalCategory(CONTACT_CATEGORY_CLIENT); setIsContactModalOpen(true); }}
                      addNewLabel="Add New Client"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tenders_representative_label')}</label>
                    <select
                      className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                      style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                      value={newTender.mandataire_id || ''}
                      onChange={e => setNewTender({...newTender, mandataire_id: e.target.value})}
                    >
                      <option value="">{t('tenders_select_contact')}</option>
                      {contacts.map(c => (
                        <option key={c.id} value={c.id}>{c.first_name} {c.last_name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>Type</label>
                    <select
                      className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                      style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                      value={newTender.type || ''}
                      onChange={e => setNewTender({...newTender, type: e.target.value})}
                    >
                      <option value="Concours">Concours</option>
                      <option value="MAPA">MAPA</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tenders_ville_execution_label')}</label>
                    <input
                      className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                      style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                      value={newTender.ville_execution || ''}
                      onChange={e => setNewTender({...newTender, ville_execution: e.target.value})}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tenders_surface_m2_label')}</label>
                    <input
                      type="number"
                      className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                      style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                      value={newTender.surface || 0}
                      onChange={e => setNewTender({...newTender, surface: Number(e.target.value)})}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tenders_construction_cost_label')}</label>
                    <input
                      type="number"
                      className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                      style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                      value={newTender.construction_cost || 0}
                      onChange={e => setNewTender({...newTender, construction_cost: Number(e.target.value)})}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tenders_fee_pct_label')}</label>
                    <input
                      type="number"
                      step="0.01"
                      className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                      style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                      value={newTender.honoraires_percent || 0}
                      onChange={e => setNewTender({...newTender, honoraires_percent: Number(e.target.value)})}
                    />
                  </div>
                  <div className="col-span-2 flex items-center gap-3 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setIsMiqcpWizardOpen(true)}
                      className="text-[0.6875rem] flex items-center gap-1 text-blue-600 hover:text-blue-700 font-bold uppercase tracking-wider bg-blue-50 dark:bg-blue-900/20 px-2 py-1 rounded"
                    >
                      {t('miqcp_wizard_open_btn')}
                    </button>
                    {tenderMiqcpAssessment && (
                      <span className="text-[0.6875rem] text-zinc-500 dark:text-zinc-400">
                        {t('miqcp_wizard_summary', {
                          cc: tenderMiqcpAssessment.coefficientComplexite.toFixed(2),
                          taux: tenderMiqcpAssessment.tauxReference.toFixed(2),
                        })}
                      </span>
                    )}
                  </div>
                  <div>
                    <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tenders_submission_deadline_label')}</label>
                    <TenderDeadlineFields value={newTender.submission_deadline || ''}
                      onChange={submission_deadline => setNewTender({ ...newTender, submission_deadline })} />
                  </div>
                  <div>
                    <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tenders_withdrawal_deadline_label')}</label>
                    <input
                      type="date"
                      className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                      style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                      value={newTender.withdrawal_deadline || ''}
                      onChange={e => setNewTender({...newTender, withdrawal_deadline: e.target.value})}
                    />
                  </div>

                  <div className="col-span-2">
                    <label className="flex items-center gap-2 cursor-pointer group">
                      <div className="relative flex items-center">
                        <input
                          type="checkbox"
                          className="peer sr-only"
                          checked={newTender.mandatory_visit || false}
                          onChange={e => setNewTender({...newTender, mandatory_visit: e.target.checked})}
                        />
                        <div className="w-10 h-5 peer-focus:outline-none peer-focus:ring-2 peer-focus:ring-blue-500 rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border after:rounded-full after:h-4 after:w-4 after:transition peer-checked:bg-blue-600"
                          style={{ background: 'var(--tblr-surface-2)', borderColor: 'var(--tblr-border)' }}
                        ></div>
                      </div>
                      <span className="text-sm font-medium transition-colors" style={{ color: 'var(--tblr-text)' }}>
                        {t('tenders_mandatory_visit_label')}
                      </span>
                    </label>
                  </div>

                  {newTender.mandatory_visit && (
                    <div className="col-span-2 pt-4" style={{ borderTop: '1px solid var(--tblr-border)' }}>
                      <div className="flex items-center justify-between mb-2">
                        <label className="block text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-text)' }}>{t('tenders_dates_milestones_label')}</label>
                        <button
                          type="button"
                          onClick={addMilestoneRow}
                          className="text-[0.6875rem] flex items-center gap-1 font-bold uppercase"
                          style={{ color: 'var(--tblr-primary)' }}
                        >
                          <IconPlus size={12} /> {t('tenders_add_date')}
                        </button>
                      </div>

                      <div className="space-y-2 mb-4">
                        {formMilestones.map((m, idx) => (
                          <div key={idx} className="flex items-center gap-2">
                            <input
                              placeholder={t('tenders_milestone_title_placeholder')}
                              className="flex-1 px-3 py-1.5 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500"
                              style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                              value={m.title}
                              onChange={e => updateMilestone(idx, 'title', e.target.value)}
                            />
                            <input
                              type="datetime-local"
                              className="w-44 px-3 py-1.5 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500"
                              style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                              value={m.due_date}
                              onChange={e => updateMilestone(idx, 'due_date', e.target.value)}
                            />
                            <button
                              type="button"
                              onClick={() => removeMilestoneRow(idx)}
                              className="p-1.5 transition-colors"
                              style={{ color: 'var(--tblr-muted)' }}
                              onMouseEnter={e => (e.currentTarget.style.color = 'var(--tblr-danger)')}
                              onMouseLeave={e => (e.currentTarget.style.color = 'var(--tblr-muted)')}
                            >
                              <IconTrash size={16} />
                            </button>
                          </div>
                        ))}
                        {formMilestones.length === 0 && (
                          <p className="text-[0.6875rem] italic" style={{ color: 'var(--tblr-muted)' }}>{t('tenders_no_milestones')}</p>
                        )}
                      </div>

                      {ganttMilestones.length > 0 && (
                        <div className="space-y-4 mb-4">
                          <h3 className="text-sm font-bold" style={{ color: 'var(--tblr-primary)' }}>{t('tenders_timeline_preview')}</h3>
                          <MilestoneGantt
                            axisChoice
                            milestones={ganttMilestones}
                            onUpdate={updated => setFormMilestones(prev => prev.map(m => {
                              const u = updated.find(x => x.id === m.id);
                              return u ? { ...m, due_date: u.due_date, duration_days: u.duration_days, dependencies: u.dependencies } : m;
                            }))}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  <div className="col-span-2 pt-4" style={{ borderTop: '1px solid var(--tblr-border)' }}>
                    <div className="flex items-center justify-between mb-2">
                      <label className="block text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-text)' }}>{t('tenders_required_specialties_label')}</label>
                      <button
                        type="button"
                        onClick={addSpecialtyRow}
                        className="text-[0.6875rem] flex items-center gap-1 font-bold uppercase"
                        style={{ color: 'var(--tblr-primary)' }}
                      >
                        <IconPlus size={12} /> {t('tenders_add_specialty_btn')}
                      </button>
                    </div>

                    <div className="space-y-2">
                      {formSpecialties.map((spec, idx) => (
                        <div key={idx} className="flex items-center gap-2">
                          <input
                            placeholder={t('tenders_specialty_placeholder')}
                            className="flex-1 px-3 py-1.5 rounded-lg text-sm outline-none focus:ring-2 focus:ring-blue-500"
                            style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                            value={spec.specialty_name}
                            onChange={e => updateSpecialty(idx, 'specialty_name', e.target.value)}
                          />
                          <ContactAutocomplete
                            className="flex-1"
                            contacts={contacts}
                            value={spec.contact_id || ''}
                            onChange={val => updateSpecialty(idx, 'contact_id', val)}
                            onAddNew={() => { setContactModalCategory(CONTACT_CATEGORY_COTRAITANT); setIsContactModalOpen(true); }}
                          />
                          <button
                            type="button"
                            onClick={() => removeSpecialtyRow(idx)}
                            className="p-1.5 transition-colors"
                            style={{ color: 'var(--tblr-muted)' }}
                            onMouseEnter={e => (e.currentTarget.style.color = 'var(--tblr-danger)')}
                            onMouseLeave={e => (e.currentTarget.style.color = 'var(--tblr-muted)')}
                          >
                            <IconTrash size={16} />
                          </button>
                        </div>
                      ))}
                      {formSpecialties.length === 0 && (
                        <p className="text-[0.6875rem] italic" style={{ color: 'var(--tblr-muted)' }}>{t('tenders_no_specialties_yet')}</p>
                      )}
                    </div>
                  </div>

                  <div className="col-span-2">
                    <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tenders_valuation_label')}</label>
                    <input
                      required
                      type="number"
                      className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                      style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                      value={newTender.value || 0}
                      onChange={e => setNewTender({...newTender, value: Number(e.target.value)})}
                    />
                  </div>
                  {editingTender && (
                    <div className="col-span-2">
                      <label className="block text-sm font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>{t('tenders_status_label')}</label>
                      <select
                        className="w-full px-3 py-2 rounded-lg outline-none focus:ring-2 focus:ring-blue-500"
                        style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
                        value={newTender.status || ''}
                        onChange={e => setNewTender({...newTender, status: e.target.value as any})}
                      >
                        <option value="Draft">{statusLabel('Draft')}</option>
                        <option value="Submitted">{statusLabel('Submitted')}</option>
                        <option value="Won">{statusLabel('Won')}</option>
                        <option value="Lost">{statusLabel('Lost')}</option>
                      </select>
                    </div>
                  )}
                </div>
                <button
                  type="submit"
                  disabled={isSaving || showSuccess}
                  className="w-full py-2 rounded-lg font-medium transition mt-4 flex items-center justify-center gap-2 disabled:opacity-80 disabled:cursor-not-allowed"
                  style={showSuccess
                    ? { background: 'var(--tblr-success)', color: '#fff' }
                    : { background: 'var(--tblr-primary)', color: '#fff' }
                  }
                >
                  {isSaving ? (
                    <>
                      <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      {t('tenders_saving')}
                    </>
                  ) : showSuccess ? (
                    <>
                      <IconCircleCheck size={20} />
                      {t('tenders_saved_ok')}
                    </>
                  ) : (
                    editingTender ? t('tenders_update_btn') : t('tenders_create_btn')
                  )}
                </button>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {isMiqcpWizardOpen && (
        <MiqcpComplexityWizardModal
          montantTravaux={newTender.construction_cost || 0}
          initialAssessment={tenderMiqcpAssessment}
          onApply={handleApplyTenderMiqcpAssessment}
          onClose={() => setIsMiqcpWizardOpen(false)}
        />
      )}

      <ContactModal
        isOpen={isContactModalOpen}
        initialCategory={contactModalCategory}
        onClose={() => setIsContactModalOpen(false)}
        onSuccess={() => {
          // Refetch contacts
          const loadContacts = async () => {
            try {
              const data = await fetchJson<Contact[]>('/api/contacts');
              setContacts(data);
            } catch (err) {
              console.error('Contacts fetch failed:', err);
            }
          };
          loadContacts();
        }}
      />
      </>
      )}
    </div>
  );
}
