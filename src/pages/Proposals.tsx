import { ProposalFollowUp, updateProposalFollowUp } from '../components/proposal/ProposalFollowUp';
import { proposalReminderDue, proposalArchiveDue, proposalCallbackDue } from '../lib/proposalFollowUp';
import { clientFieldsFromContact, contactPatchFromProposal, fillMissingClientFields } from '../lib/proposalClient';
import { formatPhoneFr } from '../lib/phoneFormat';
import * as React from 'react';
import { useState, useEffect, useId, useMemo, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { IconPlus, IconFileSpreadsheet, IconCircleCheck, IconClock, IconX, IconTrash, IconDeviceFloppy, IconSearch, IconFilter, IconEdit, IconFileText, IconContract, IconChevronDown, IconSend, IconPhoneCall } from '@tabler/icons-react';
import { AnimatePresence } from 'motion/react';
import { ModalShell } from '../components/ui/ModalShell';
import { formatCurrency, cn } from '../lib/utils';
import { statusLabel } from '../lib/statusLabel';
import { fetchJson } from '../lib/api';
import type { Proposal, Contact, Milestone, MiqcpAssessment, ProjectTemplate } from '../types';
import { OPERATION_LABELS, feeDistributionFromTemplate, summarizeTemplate } from '../lib/projectTemplates';
import { useTranslation } from 'react-i18next';
import { GeorisquesInfo, RNBInfo, BDNBInfo } from '../components/LocationMaps';
import { summarizeParcels, selectionGeometry } from '../lib/cadastreSelection';
import {
  parseStoredParcels, serializeParcels, pointInParcels,
  type ParcelAddress, type StoredParcel,
} from '../lib/terrainParcelles';
import { isErpOperation } from '../lib/erp';
import { TerrainParcelles } from '../components/proposal/TerrainParcelles';
import { AddressAutocomplete } from '../components/AddressAutocomplete';
import { ContactAutocomplete } from '../components/ContactAutocomplete';
import { ContactModal } from '../components/ContactModal';
import { CONTACT_CATEGORY_CLIENT, CONTACT_CATEGORY_COTRAITANT } from '../lib/contactCategories';
import { CompanyAutocomplete } from '../components/CompanyAutocomplete';
import { CadastreDownload } from '../components/CadastreDownload';
import { UrbanPlanningInfo } from '../components/UrbanPlanningInfo';
import { HistoricalMonuments } from '../components/HistoricalMonuments';
import { InfoPanelBoundary } from '../components/InfoPanelBoundary';
import ProposalGantt from '../components/ProposalGantt';
import { listeTranches, tranchesActives } from '../lib/tranches';
import { MobileAccordionTable } from '../components/MobileAccordionTable';
import CorrespondenceTab from '../components/CorrespondenceTab';
import LinkedMeetings from '../components/LinkedMeetings';
import { ResourceAttachments } from '../components/ResourceAttachments';
import { FeasibilityStudy } from '../components/proposal/FeasibilityStudy';
import { IndiceHistory } from '../components/proposal/IndiceHistory';
import { ProposalIllustrations } from '../components/proposal/ProposalIllustrations';
import { parseProposalIllustrations, serializeProposalIllustrations, type ProposalIllustration } from '../lib/proposalIllustrations';
import { Pagination } from '../components/ui/Pagination';
import { usePagination } from '../hooks/usePagination';
import { ProposalExportModal } from '../components/ProposalExportModal';
import { MAF_INTERCALAIRE_OPTIONS, TAUX_MISSION_OPTIONS } from '../lib/mafUtils';
import { useMafCost } from '../hooks/useMafCost';
import { useSettings } from '../hooks/useSettings';
import { MafCostBadge } from '../components/MafCostBadge';
import { RATIOS_INDICATIFS, RATIO_MANUEL, ratioCorrespondant, ratiosPour, type RatioKind } from '../lib/ratiosIndicatifs';
import { operationNature, surfaceExistante, surfaceRehabilitee, coutTravauxParRatios, surfacesApresSaisieRehabilitation } from '../lib/proposalSurfaces';
import { MiqcpComplexityWizardModal } from '../components/MiqcpComplexityWizardModal';
import { MIQCP_PHASE_REPARTITION_GUIDE } from '../lib/miqcpGuide';
import { DEFAULT_MISSIONS, calculateFeeRatios, defaultFeeDistribution, exportFeeDistributionToXlsx } from '../lib/feeDistribution';
import { FeeDistributionGrid } from '../components/FeeDistributionGrid';
import { TranchesToolbar, TranchesSummary } from '../components/TranchesControls';
import { computeFees, applyDiscountAndVat, scopeShare, roundFee, FEE_ROUNDING_OPTIONS, PC_SCOPE_DEFAULT_SHARE_PCT, PC_SCOPE_MISSION_IDS, type FeeRounding, type MissionScope } from '../lib/proposalFees';

const fieldStyle = { background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' };

/** Barre collante des sections : un formulaire de plusieurs écrans se parcourt d'un clic. */
function SectionNav({ items }: { items: { id: string; label: string }[] }) {
  const { t } = useTranslation();
  const go = (id: string) => {
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    document.getElementById(id)?.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  };
  return (
    <nav
      aria-label={t('prop_form_sections')}
      className="sticky top-0 z-10 -mx-4 sm:-mx-6 -mt-4 sm:-mt-6 px-4 sm:px-6 py-2 flex gap-1 overflow-x-auto"
      style={{ background: 'var(--tblr-surface)', borderBottom: '1px solid var(--tblr-border)' }}
    >
      {items.map(item => (
        <button
          key={item.id}
          type="button"
          onClick={() => go(item.id)}
          className="btn btn-ghost px-2.5 py-1 text-xs whitespace-nowrap shrink-0"
        >
          {item.label}
        </button>
      ))}
    </nav>
  );
}

const FormField = ({ label, value, onChange, type = "text", required = false, options = [], id: idProp, onBlur }: any) => {
  const { t } = useTranslation();
  const generatedId = useId();
  const id = idProp || generatedId;
  const display = (typeof value === 'number' && isNaN(value)) ? '' : (value ?? '');
  return (
    <div>
      <label htmlFor={id} className="block text-[0.6875rem] font-bold uppercase tracking-wider mb-1" style={{ color: 'var(--tblr-muted)' }}>
        {label} {required && <span style={{ color: 'var(--tblr-danger)' }} aria-hidden="true">*</span>}
      </label>
      {type === "select" ? (
        <select
          id={id}
          required={required}
          className="w-full px-3 py-2 rounded-lg outline-none text-sm focus:ring-2 focus:ring-[var(--tblr-primary)]"
          style={fieldStyle}
          value={display}
          onChange={e => onChange(e.target.value)}
        >
          <option value="">{t('form_select_placeholder')}</option>
          {options.map((opt: any) => (
            <option key={opt.id || opt} value={opt.id || opt}>{opt.name || opt}</option>
          ))}
        </select>
      ) : type === "textarea" ? (
        <textarea
          id={id}
          className="w-full px-3 py-2 rounded-lg outline-none text-sm resize-y min-h-20 focus:ring-2 focus:ring-[var(--tblr-primary)]"
          style={fieldStyle}
          value={display}
          onChange={e => onChange(e.target.value)}
        />
      ) : type === "checkbox" ? (
        <div className="flex items-center h-9">
          <input
            id={id}
            type="checkbox"
            className="w-4 h-4 rounded"
            checked={!!value}
            onChange={e => onChange(e.target.checked)}
          />
        </div>
      ) : (
        <input
          id={id}
          type={type}
          required={required}
          className="w-full px-3 py-2 rounded-lg outline-none text-sm focus:ring-2 focus:ring-[var(--tblr-primary)]"
          style={fieldStyle}
          value={display}
          onChange={e => onChange(e.target.value)}
          onBlur={onBlur ? (e => onBlur(e.target.value)) : undefined}
          onFocus={type === 'number' ? (e => e.currentTarget.select()) : undefined}
        />
      )}
    </div>
  );
};

export default function Proposals() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [milestones, setMilestones] = useState<Milestone[]>([]);
  const [templates, setTemplates] = useState<ProjectTemplate[]>([]);
  const [templateId, setTemplateId] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  // Correspondance repliée par défaut : sur téléphone, dépliée, elle occupait
  // toute la hauteur de la fenêtre et repoussait le bouton d'enregistrement
  // hors de l'écran. Le choix est mémorisé sur le poste.
  // Réunions liées à la proposition ouverte (visites, rendez-vous client).
  const [meetingsOpen, setMeetingsOpen] = useState(true);
  const [meetingsCount, setMeetingsCount] = useState(0);
  const [attachmentsOpen, setAttachmentsOpen] = useState(true);
  const [correspondenceOpen, setCorrespondenceOpen] = useState<boolean>(() => {
    try { return localStorage.getItem('proposals.correspondenceOpen') === '1'; } catch { return false; }
  });
  const toggleCorrespondence = () => {
    setCorrespondenceOpen(prev => {
      const next = !prev;
      try { localStorage.setItem('proposals.correspondenceOpen', next ? '1' : '0'); } catch { /* stockage indisponible */ }
      return next;
    });
  };
  // Étude de faisabilité : repliée par défaut (elle peut être longue), le
  // choix est mémorisé sur le poste comme pour la correspondance.
  const [feasibilityOpen, setFeasibilityOpen] = useState<boolean>(() => {
    try { return localStorage.getItem('proposals.feasibilityOpen') === '1'; } catch { return false; }
  });
  const [feasibilityCount, setFeasibilityCount] = useState(0);
  const [illustrationsOpen, setIllustrationsOpen] = useState(false);
  const toggleFeasibility = () => {
    setFeasibilityOpen(prev => {
      const next = !prev;
      try { localStorage.setItem('proposals.feasibilityOpen', next ? '1' : '0'); } catch { /* stockage indisponible */ }
      return next;
    });
  };
  const [isContactModalOpen, setIsContactModalOpen] = useState(false);
  const [contactModalContext, setContactModalContext] = useState<{ type: 'client' } | { type: 'specialty'; idx: number } | null>(null);
  const [editingProposal, setEditingProposal] = useState<Proposal | null>(null);
  const [exportProposal, setExportProposal] = useState<Proposal | null>(null);
  // `send` : la fenêtre s'ouvre depuis « Envoyer au client » (l'envoi y est l'action principale).
  const [exportIntent, setExportIntent] = useState<'export' | 'send' | 'sign'>('export');
  const [savedNotice, setSavedNotice] = useState(false);
  const openExport = (p: Proposal, intent: 'export' | 'send' | 'sign') => { setExportIntent(intent); setExportProposal(p); };
  const clientEmailOf = (p: Proposal): string => {
    const contact = contacts.find(c => c.id === p.client_id);
    return p.email_client || contact?.email || contact?.email_work || '';
  };
  const [followUpProposal, setFollowUpProposal] = useState<Proposal | null>(null);
  const [followUpView, setFollowUpView] = useState('active');
  const mergeFollowUp = (updated: Proposal) => {
    const merge = (p: Proposal) => p.id === updated.id ? { ...p, ...updated } : p;
    setProposals(prev => prev.map(merge));
    setFollowUpProposal(prev => prev ? merge(prev) : null);
  };
  const [searchQuery, setSearchQuery] = useState('');
  const initialProposalState: Partial<Proposal> = {
    title: '',
    client_id: '',
    amount: 0,
    description: '',
    status: 'Draft',
    reference: '',
    projet_detail: '',
    is_entreprise: false,
    nom_societe: '',
    rcs: '',
    representant: '',
    qualite: '',
    adresse_client: '',
    cp_client: '',
    ville_client: '',
    telephone: '',
    portable: '',
    email_client: '',
    adresse_terrain: '',
    cp_ville_terrain: '',
    site_postcode: '',
    site_city: '',
    ref_cadastrale: '',
    zone_plu: '',
    surface_parcelle: '',
    parcelles_selection: '',
    is_erp: false,
    nom_etablissement: '',
    avant_trav: '',
    apres_trav: '',
    type_et_cat: '',
    type_projet: '',
    categorie_projet: '',
    surface_plancher: '',
    surface_plancher_ext: '',
    surface_erp: '',
    surface_ert: '',
    effectif_public: '',
    effectif_personnel: '',
    ind: 'A',
    operation_nature: 'neuf',
    surface_existante: '',
    surface_rehabilitee: '',
    maf_intercalaire: undefined,
    taux_mission: undefined,
    specialties_list: [],
    fee_distribution: JSON.stringify({ 
      missions: DEFAULT_MISSIONS.map(m => ({ 
        ...m, 
        amount: m.default_pct ? (0 * (m.default_pct / 100)) : 0,
        percentages: { architect: 100 } 
      })) 
    }),
    construction_cost: 0,
    ratio_rehab: 0,
    ratio_extension: 0,
    ratio_comment: '',
    complexity_rate: 1,
    base_fee_percent: 0,
    vat_rate: 20,
    decimal_precision: 2,
    fee_rounding: 'none',
    discount_mode: null,
    discount_value: 0,
    mission_scope: 'complete',
    scope_share_pct: PC_SCOPE_DEFAULT_SHARE_PCT
  };
  const [newProposal, setNewProposal] = useState<Partial<Proposal>>(initialProposalState);
  const [costMode, setCostMode] = useState<'manual' | 'ratio'>('manual');
  const [isMiqcpWizardOpen, setIsMiqcpWizardOpen] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Vrai dès que la personne a saisi quelque chose : fermer demande alors confirmation.
  // Les remises à jour automatiques (répartition, montants) ne comptent pas.
  const [formTouched, setFormTouched] = useState(false);
  // Les panneaux de risques interrogent plusieurs services publics : on attend
  // la fin de la saisie de l'adresse du terrain plutôt que d'interroger à chaque frappe.
  const [riskAddress, setRiskAddress] = useState('');
  useEffect(() => {
    const value = newProposal.adresse_terrain || '';
    if (!value) { setRiskAddress(''); return; }
    const id = setTimeout(() => setRiskAddress(value), 700);
    return () => clearTimeout(id);
  }, [newProposal.adresse_terrain]);

  // Parcelles cochées sur la carte : la proposition les enregistre (JSON), c'est
  // ce qui garde le cadre autour du terrain quand on referme puis rouvre la fiche.
  const parcels = useMemo(() => parseStoredParcels(newProposal.parcelles_selection), [newProposal.parcelles_selection]);
  const selectedParcelGeometry = useMemo(() => selectionGeometry(parcels), [parcels]);
  const isErp = isErpOperation(newProposal);
  const nature = operationNature(newProposal);

  const handleParcelsChange = (next: StoredParcel[]) => {
    setFormTouched(true);
    setNewProposal(prev => {
      const { reference, surface } = summarizeParcels(next);
      return {
        ...prev,
        parcelles_selection: serializeParcels(next),
        ...(next.length > 0 ? {
          ref_cadastrale: reference || prev.ref_cadastrale,
          surface_parcelle: surface != null ? String(surface) : prev.surface_parcelle,
        } : {}),
      };
    });
  };

  // Remplacement de l'adresse saisie par celle de la parcelle, après accord de la personne.
  const handleParcelAddressAccepted = (address: ParcelAddress) => {
    setFormTouched(true);
    setNewProposal(prev => ({
      ...prev,
      adresse_terrain: address.label,
      cp_ville_terrain: `${address.zipcode} ${address.city}`.trim(),
      site_postcode: address.zipcode,
      site_city: address.city,
      ban_id_terrain: address.banId,
      city_code_terrain: address.cityCode,
    }));
  };
  const { settings } = useSettings();
  const mafCost = useMafCost({
    project: newProposal,
    proposal: newProposal,
    mafEnabled: !!(settings as any)?.maf_enabled,
    tauxContratPermil: parseFloat((settings as any)?.maf_taux_contrat_permil ?? 0),
  });

  useEffect(() => {
    const loadData = async () => {
      try {
        const [proposalsData, contactsData, milestonesData, templatesData] = await Promise.all([
          fetchJson<Proposal[]>('/api/proposals'),
          fetchJson<Contact[]>('/api/contacts'),
          fetchJson<Milestone[]>('/api/milestones'),
          // Les modèles sont un confort : leur absence n'empêche pas d'ouvrir les devis.
          fetchJson<ProjectTemplate[]>('/api/project-templates').catch(() => [] as ProjectTemplate[]),
        ]);
        setProposals(proposalsData);
        setContacts(contactsData);
        setMilestones(milestonesData);
        setTemplates(templatesData);
      } catch (err) {
        console.error('Proposals data fetch failed:', err);
      }
    };
    loadData();
  }, []);

  // Lien direct depuis un agent (?open=<id>, voir recordLinks.ts côté
  // serveur) : ouvre la même modale qu'un clic sur la ligne.
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    const openId = searchParams.get('open');
    if (!openId || proposals.length === 0) return;
    const proposal = proposals.find(p => p.id === openId);
    if (proposal) handleEditClick(proposal);
    setSearchParams(prev => { prev.delete('open'); return prev; }, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [proposals, searchParams]);

  const fetchMilestones = async () => {
    try {
      const data = await fetchJson<Milestone[]>('/api/milestones');
      setMilestones(data);
    } catch (err) {
      console.error('Milestones fetch failed:', err);
    }
  };

  const fetchProposals = async () => {
    try {
      const data = await fetchJson<Proposal[]>('/api/proposals');
      setProposals(data);
    } catch (err) {
      console.error('Proposals fetch failed:', err);
    }
  };

  const fetchContacts = async () => {
    try {
      const data = await fetchJson<Contact[]>('/api/contacts');
      setContacts(data);
    } catch (err) {
      console.error('Contacts fetch failed:', err);
    }
  };

  // Après un enregistrement : « rester » garde la fenêtre ouverte (mise à jour d'une proposition),
  // « fermer » la referme (création), « envoyer » la referme et ouvre l'envoi au client.
  const handleSubmitProposal = async (e: React.FormEvent | null, apres?: 'rester' | 'fermer' | 'envoyer') => {
    e?.preventDefault();
    if (isSubmitting) return;
    const suite = apres ?? (editingProposal ? 'rester' : 'fermer');
    setSubmitError(null);
    setIsSubmitting(true);
    try {
      const url = editingProposal ? `/api/proposals/${editingProposal.id}` : '/api/proposals';
      const method = editingProposal ? 'PUT' : 'POST';

      // Hors ERP, les champs ERP masqués ne doivent pas rester enregistrés (ils
      // alimenteraient encore les exports et la fiche d'affaire).
      const base = { ...newProposal, telephone: formatPhoneFr(newProposal.telephone), portable: formatPhoneFr(newProposal.portable) };
      const payload: Partial<Proposal> = isErp
        ? { ...base, is_erp: true }
        : {
            ...base, is_erp: false,
            type_et_cat: '', nom_etablissement: '', avant_trav: '', apres_trav: '', surface_erp: '', surface_ert: '', effectif_public: '', effectif_personnel: '',
          };
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const saved = await res.json();
        // Ce qui est saisi ici complète les champs vides de la fiche du client, sans rien écraser.
        const client = contacts.find(c => c.id === newProposal.client_id);
        const patch = contactPatchFromProposal(newProposal, client);
        if (client && Object.keys(patch).length) {
          fetchJson(`/api/contacts/${client.id}`, { method: 'PUT', body: JSON.stringify(patch) })
            .then(() => setContacts(prev => prev.map(c => c.id === client.id ? { ...c, ...patch } : c)))
            .catch(err => console.error('Contact completion failed:', err));
        }
        if (editingProposal) {
          setProposals(proposals.map(p => p.id === saved.id ? saved : p));
        } else {
          setProposals([saved, ...proposals]);
        }
        setFormTouched(false);
        if (suite === 'rester') {
          // La fenêtre reste ouverte sur la proposition enregistrée : les numéros mis au format
          // sont reportés dans le formulaire, et la suite des modifications part de cette version.
          setEditingProposal(saved);
          setNewProposal(prev => ({ ...prev, telephone: base.telephone, portable: base.portable }));
          setSavedNotice(true);
          window.setTimeout(() => setSavedNotice(false), 3000);
        } else {
          setIsModalOpen(false);
          setEditingProposal(null);
          setNewProposal(initialProposalState);
          setTemplateId('');
          setCostMode('manual');
          if (suite === 'envoyer') openExport(saved, 'send');
        }
      } else {
        const errBody = await res.json().catch(() => ({ error: `Erreur HTTP ${res.status}` }));
        // Nommer le champ refusé : « Validation error » seul ne dit pas quoi corriger.
        const champs = Array.isArray(errBody.details)
          ? errBody.details.map((d: { path?: string }) => d.path).filter(Boolean).join(', ')
          : '';
        setSubmitError(champs ? `${errBody.error} (${champs})` : (errBody.error || `Erreur HTTP ${res.status}`));
      }
    } catch (err: any) {
      console.error(err);
      setSubmitError(err.message || t('prop_err_network'));
    } finally {
      setIsSubmitting(false);
    }
  };

  // Plan et photos : la liste est déjà enregistrée par ProposalIllustrations ; on garde ici le
  // formulaire et la liste des propositions à jour, pour que l'export en tienne compte tout de
  // suite et que l'enregistrement du formulaire ne remette pas une ancienne liste.
  const illustrationsList = useMemo(() => parseProposalIllustrations(newProposal.illustrations), [newProposal.illustrations]);
  const handleIllustrationsChange = (list: ProposalIllustration[]) => {
    const serialized = serializeProposalIllustrations(list);
    setNewProposal(prev => ({ ...prev, illustrations: serialized }));
    setProposals(prev => prev.map(p => (p.id === editingProposal?.id ? { ...p, illustrations: serialized } : p)));
  };

  const handleEditClick = (proposal: Proposal) => {
    setEditingProposal(proposal);
    // Le contact est la source des coordonnées : les champs laissés vides se remplissent depuis sa fiche.
    const filled = fillMissingClientFields(proposal, contacts.find(c => c.id === proposal.client_id)) as Proposal;
    // Les propositions antérieures n'ont pas de nature : on la déduit, et l'indice repart de A s'il manque.
    const nat = operationNature(filled);
    const normalized: Proposal = { ...filled, ind: filled.ind || 'A', operation_nature: nat };
    if (nat === 'rehabilitation') {
      normalized.surface_existante = surfaceExistante(filled);
      Object.assign(normalized, surfacesApresSaisieRehabilitation(normalized));
    }
    setNewProposal(normalized);
    setCostMode((proposal.ratio_rehab || proposal.ratio_extension) ? 'ratio' : 'manual');
    setSubmitError(null);
    setFormTouched(false);
    setIsModalOpen(true);
  };

  // Un modèle de projet pose le type d'opération et la répartition des
  // honoraires par mission (montants calculés sur le total déjà saisi, sinon
  // à zéro : ils se recalculent d'eux-mêmes quand les honoraires changent).
  const applyTemplate = (id: string) => {
    setTemplateId(id);
    const template = templates.find(t => t.id === id);
    if (!template) return;
    setNewProposal(prev => {
      const fee = feeDistributionFromTemplate(template.default_missions, prev.amount || 0, prev.decimal_precision ?? 2);
      return {
        ...prev,
        ...(template.operation_type && template.operation_type !== 'autre' ? { type_projet: OPERATION_LABELS[template.operation_type] } : {}),
        ...(fee ? { fee_distribution: fee } : {}),
      };
    });
  };

  const handleOpenCreateModal = () => {
    setTemplateId('');
    setEditingProposal(null);
    setNewProposal(initialProposalState);
    setCostMode('manual');
    setSubmitError(null);
    setFormTouched(false);
    setIsModalOpen(true);
  };

  const handleUpdateStatus = async (proposal: Proposal, newStatus: Proposal['status']) => {
    try {
      const res = await fetch(`/api/proposals/${proposal.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...proposal, status: newStatus })
      });
      if (res.ok) {
        const updated = await res.json();
        setProposals(proposals.map(p => p.id === updated.id ? updated : p));
        if (newStatus === 'Accepted') {
          alert(t('proposals_accepted_project_created'));
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  // A draft was never sent to the client, so there's nothing to "reject" —
  // deleting it outright makes more sense than marking it Rejected. Once a
  // proposal has actually been sent, delete no longer applies (server also
  // enforces this): the cross instead rejects it, keeping a record of it.
  const handleCrossClick = async (proposal: Proposal) => {
    if (proposal.status !== 'Draft') {
      return handleUpdateStatus(proposal, 'Rejected');
    }
    if (!confirm(t('proposals_confirm_delete_draft', { title: proposal.title }))) return;
    try {
      const res = await fetch(`/api/proposals/${proposal.id}`, { method: 'DELETE' });
      if (res.ok) {
        setProposals(proposals.filter(p => p.id !== proposal.id));
      } else {
        const errorData = await res.json().catch(() => ({}));
        alert(t('proposals_delete_failed', { error: errorData.error || t('proposals_unknown_error') }));
      }
    } catch (err) {
      console.error(err);
      alert(t('proposals_delete_failed_generic'));
    }
  };

  const addSpecialtyRow = () => {
    const newList = [...(newProposal.specialties_list || []), { id: `new-${Date.now()}`, proposal_id: '', specialty_name: '', contact_id: '' }];
    setNewProposal({ ...newProposal, specialties_list: newList });
  };

  const removeSpecialtyRow = (index: number) => {
    const newList = (newProposal.specialties_list || []).filter((_, i) => i !== index);
    setNewProposal({ ...newProposal, specialties_list: newList });
  };

  const updateSpecialty = (index: number, field: string, value: string | number) => {
    const newList = [...(newProposal.specialties_list || [])];
    newList[index] = { ...newList[index], [field]: value } as any;
    setNewProposal({ ...newProposal, specialties_list: newList });
  };

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await fetch('/api/proposals/import', {
        method: 'POST',
        body: formData
      });
      if (res.ok) {
        fetchProposals();
        alert(t('proposals_import_success'));
      } else {
        alert(t('proposals_import_failed'));
      }
    } catch (err) {
      console.error(err);
      alert(t('proposals_import_error'));
    }
  };

  const handleExport = (id: string) => {
    window.location.href = `/api/proposals/${id}/export`;
  };

  const filteredProposals = proposals.filter(p =>
    followUpView === 'archived' ? !!p.archived_at :
    followUpView === 'remind' ? proposalReminderDue(p) :
    followUpView === 'callback' ? proposalCallbackDue(p) :
    followUpView === 'archive_due' ? proposalArchiveDue(p) : !p.archived_at
  ).filter(p =>
    p.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
    p.client_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    p.reference?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const proposalsPagination = usePagination(filteredProposals);


  const feeRatios = React.useMemo(() => calculateFeeRatios(newProposal.fee_distribution), [newProposal.fee_distribution]);
  const calculatedExePercent = (newProposal.base_fee_percent || 0) * feeRatios.exeRatio;
  const calculatedTotalPercent = (newProposal.base_fee_percent || 0) * feeRatios.totalRatio;

  const miqcpAssessment: MiqcpAssessment | null = React.useMemo(() => {
    if (!newProposal.miqcp_assessment) return null;
    try { return JSON.parse(newProposal.miqcp_assessment); } catch { return null; }
  }, [newProposal.miqcp_assessment]);

  const handleApplyMiqcpAssessment = (result: { complexityRate: number; baseFeePercent: number; assessment: MiqcpAssessment }) => {
    setNewProposal(prev => ({
      ...prev,
      complexity_rate: result.complexityRate,
      base_fee_percent: result.baseFeePercent,
      miqcp_assessment: JSON.stringify(result.assessment),
      construction_cost: result.assessment.montantTravauxHT,
    }));
    setIsMiqcpWizardOpen(false);
  };

  const handleLoadMiqcpPhaseRepartition = () => {
    const currentData = newProposal.fee_distribution ? JSON.parse(newProposal.fee_distribution) : { missions: DEFAULT_MISSIONS.map(m => ({ ...m, percentages: { architect: 100 } })) };
    const baseTotal = newProposal.amount || 0;
    const precision = newProposal.decimal_precision ?? 2;
    const missions = (currentData.missions || []).map((m: any) => {
      const guidePct = MIQCP_PHASE_REPARTITION_GUIDE.find(p => p.id === m.id)?.pct;
      if (guidePct === undefined) return m;
      return { ...m, default_pct: guidePct, amount: Number((baseTotal * (guidePct / 100)).toFixed(precision)) };
    });
    setNewProposal(prev => ({ ...prev, fee_distribution: JSON.stringify({ ...currentData, missions }) }));
  };

  const feeInputs = React.useMemo(() => ({
    constructionCost: newProposal.construction_cost,
    baseFeePercent: newProposal.base_fee_percent,
    complexityRate: newProposal.complexity_rate,
    scope: newProposal.mission_scope as MissionScope | null | undefined,
    scopeSharePct: newProposal.scope_share_pct,
    rounding: newProposal.fee_rounding as FeeRounding | null | undefined,
    discountMode: newProposal.discount_mode,
    discountValue: newProposal.discount_value,
    vatRate: newProposal.vat_rate,
  }), [newProposal.construction_cost, newProposal.base_fee_percent, newProposal.complexity_rate, newProposal.mission_scope, newProposal.scope_share_pct, newProposal.fee_rounding, newProposal.discount_mode, newProposal.discount_value, newProposal.vat_rate]);
  // Décomposition affichée : calculée depuis les facteurs ; à défaut (montant saisi à la main), depuis le montant.
  const ganttMissions = React.useMemo(() => {
    try { return (JSON.parse(newProposal.fee_distribution || '{}').missions || []).map((m: any) => ({ id: m.id, name: m.name, category: m.category, tranche_id: m.tranche_id })); } catch { return []; }
  }, [newProposal.fee_distribution]);
  const ganttTranches = React.useMemo(() => {
    try { return tranchesActives(JSON.parse(newProposal.fee_distribution || '{}')) ? listeTranches(JSON.parse(newProposal.fee_distribution || '{}')) : []; } catch { return []; }
  }, [newProposal.fee_distribution]);
  const feeBreakdown = React.useMemo(
    () => computeFees(feeInputs) ?? applyDiscountAndVat(newProposal.fee_gross ?? newProposal.amount ?? 0, feeInputs),
    [feeInputs, newProposal.fee_gross, newProposal.amount],
  );
  const vatAmount = roundFee((newProposal.amount || 0) * ((newProposal.vat_rate || 0) / 100), 'none');
  const totalTTC = roundFee((newProposal.amount || 0) + vatAmount, 'none');

  // Passage mission complète <-> PC seul : la répartition ne garde que les missions du PC
  // (parts ramenées à 100 %), ou retrouve toutes les missions de base.
  const handleMissionScopeChange = (scope: MissionScope) => {
    setNewProposal(prev => {
      let data: any;
      try { data = prev.fee_distribution ? JSON.parse(prev.fee_distribution) : defaultFeeDistribution(); } catch { data = defaultFeeDistribution(); }
      const current: any[] = data.missions || [];
      let missions: any[];
      if (scope === 'pc') {
        const kept = DEFAULT_MISSIONS.filter(m => PC_SCOPE_MISSION_IDS.includes(m.id));
        const total = kept.reduce((a, m) => a + (m.default_pct || 0), 0) || 1;
        const pcMissions = kept.map(m => {
          const existing = current.find(c => c.id === m.id);
          return { ...(existing || m), percentages: existing?.percentages || {}, default_pct: Number((((m.default_pct || 0) / total) * 100).toFixed(2)), amount: 0 };
        });
        missions = [...pcMissions, ...current.filter(m => m.category === 'Missions complémentaires')];
      } else {
        const base = DEFAULT_MISSIONS.filter(m => m.category !== 'Missions complémentaires').map(m => {
          const existing = current.find(c => c.id === m.id);
          return { ...(existing || m), percentages: existing?.percentages || {}, default_pct: m.default_pct, amount: 0 };
        });
        missions = [...base, ...current.filter(m => m.category === 'Missions complémentaires')];
      }
      return { ...prev, mission_scope: scope, fee_distribution: JSON.stringify({ ...data, missions }) };
    });
  };

  // Auto-calculate construction_cost from ratio fields when in ratio mode
  useEffect(() => {
    if (costMode !== 'ratio') return;
    const computed = coutTravauxParRatios(newProposal);
    if (Math.abs(computed - (newProposal.construction_cost || 0)) > 0.01) {
      setNewProposal(prev => ({ ...prev, construction_cost: Number(computed.toFixed(2)) }));
    }
  }, [costMode, newProposal.operation_nature, newProposal.type_projet, newProposal.surface_plancher, newProposal.surface_plancher_ext, newProposal.surface_existante, newProposal.surface_rehabilitee, newProposal.ratio_rehab, newProposal.ratio_extension]);

  // Auto-calculate amount (net HT) if factors change : brut, périmètre, arrondi puis remise.
  useEffect(() => {
    const fees = computeFees(feeInputs);
    if (!fees) return;
    if (Math.abs(fees.netHT - (newProposal.amount || 0)) > 0.001 || Math.abs(fees.brut - (newProposal.fee_gross || 0)) > 0.001) {
      setNewProposal(prev => ({ ...prev, amount: fees.netHT, fee_gross: fees.brut }));
    }
  }, [feeInputs]);

  // Sync base missions with global amount
  const premierPassageRepartition = useRef(true);
  useEffect(() => {
    const auChargement = premierPassageRepartition.current;
    premierPassageRepartition.current = false;
    if (!newProposal.fee_distribution) return;
    try {
      const data = JSON.parse(newProposal.fee_distribution);
      const missions = data.missions || [];
      const baseMissions = missions.filter((m: any) => m.category === 'Mission base');

      if (baseMissions.length === 0) return;

      const currentBaseTotal = baseMissions.reduce((acc: number, m: any) => acc + (m.amount || 0), 0);
      const targetBaseTotal = newProposal.amount || 0;
      // Au chargement, des montants déjà posés (total de base volontairement différent
      // de 100 %) ne sont pas ramenés au montant global.
      if (auChargement && currentBaseTotal !== 0) return;

      if (Math.abs(currentBaseTotal - targetBaseTotal) > 0.01) {
        const updatedMissions = missions.map((m: any) => {
          if (m.category === 'Mission base') {
            // If there's only one mission, it gets the full amount
            if (baseMissions.length === 1) {
              return { ...m, amount: targetBaseTotal };
            }
            // If current total is 0, use default percentages
            if (currentBaseTotal === 0) {
              // Le pourcentage propre à la mission (posé par un modèle de projet) prime
              // sur celui de la liste par défaut, qui ne connaît que les missions MOP.
              const defaultPct = (m.default_pct ?? DEFAULT_MISSIONS.find(dm => dm.id === m.id)?.default_pct) || (100 / baseMissions.length);
              return { ...m, amount: Number((targetBaseTotal * (defaultPct / 100)).toFixed(newProposal.decimal_precision || 2)) };
            }
            // Otherwise distribute based on relative percentage
            const relPct = (m.amount || 0) / currentBaseTotal;
            return { ...m, amount: Number((targetBaseTotal * relPct).toFixed(newProposal.decimal_precision || 2)) };
          }
          return m;
        });
        setNewProposal(prev => ({ ...prev, fee_distribution: JSON.stringify({ ...data, missions: updatedMissions }) }));
      }
    } catch (e) {}
  }, [newProposal.amount, newProposal.decimal_precision]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold" style={{ color: 'var(--tblr-text)' }}>{t('proposals')}</h1>
          <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('proposals_subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => document.getElementById('xml-file-upload')?.click()}
            className="flex items-center gap-2 px-4 py-2.5 rounded-lg font-semibold transition"
            style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}
          >
            <IconFileText size={18} />
            {t('proposals_import_xml')}
          </button>
          <input id="xml-file-upload" type="file" className="hidden" accept=".xml" onChange={handleImport} />
          <button
            onClick={handleOpenCreateModal}
            className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg font-semibold press"
            style={{ background: 'var(--tblr-primary)', color: '#fff' }}
          >
            <IconPlus size={20} />
            {t('proposals_create_btn')}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 p-4 rounded-lg" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
        <label htmlFor="proposal-follow-up-view" className="sr-only">{t('proposal_fu_view')}</label>
        <select id="proposal-follow-up-view" className="form-control max-w-48" value={followUpView} onChange={e => setFollowUpView(e.target.value)}>
          <option value="active">{t('proposal_fu_active')}</option>
          <option value="remind">{t('proposal_fu_due')}</option>
          <option value="callback">{t('proposal_fu_callback_due_view')}</option>
          <option value="archive_due">{t('proposal_fu_archive_due')}</option>
          <option value="archived">{t('proposal_fu_archived')}</option>
        </select>
        <div className="relative flex-1 min-w-0">
          <IconSearch className="absolute left-3 top-1/2 -translate-y-1/2" size={18} style={{ color: 'var(--tblr-muted)' }} />
          <input
            type="text"
            placeholder={t('proposals_search_placeholder')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 py-2 rounded-lg text-sm outline-none"
            style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
          />
        </div>
      </div>

      <div className="rounded-lg overflow-hidden" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
        {/* Mobile accordion */}
        <div className="md:hidden">
          <MobileAccordionTable
            data={proposalsPagination.pageItems}
            keyField="id"
            emptyText={t('proposals_no_proposals')}
            columns={[
              { label: t('proposals_col_proposal'), primary: true, render: p => (
                <div>
                  <p className="font-semibold text-sm" style={{ color: 'var(--tblr-text)' }}>{p.title}</p>
                  <p className="text-[0.6875rem] uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{p.reference}</p>
                </div>
              )},
              { label: t('proposals_col_client'), render: p => p.client_name || 'Unknown' },
              { label: t('proposals_col_amount'), render: p => <span className="font-mono font-bold">{formatCurrency(p.amount)}</span> },
              { label: t('proposals_col_status'), render: p => (
                <span className="px-2 py-0.5 rounded-full text-[0.6875rem] font-bold uppercase" style={{
                  background: p.status === 'Accepted' ? 'rgba(47,179,135,0.1)' : p.status === 'Rejected' ? 'rgba(214,57,57,0.1)' : p.status === 'Sent' ? 'var(--tblr-primary-lt)' : 'var(--tblr-surface-2)',
                  color: p.status === 'Accepted' ? 'var(--tblr-success)' : p.status === 'Rejected' ? 'var(--tblr-danger)' : p.status === 'Sent' ? 'var(--tblr-primary)' : 'var(--tblr-muted)',
                  border: '1px solid currentColor',
                }}>{statusLabel(p.status)}</span>
              )},
            ]}
            actions={p => (
              <div className="flex flex-wrap gap-2">
                <button onClick={() => setFollowUpProposal(p)} title={t('proposal_fu_title')} aria-label={t('proposal_fu_title')} className="p-1.5 rounded-lg" style={{ color: 'var(--tblr-muted)', background: 'var(--tblr-surface)' }}><IconPhoneCall size={15} /></button>
                <button disabled={!!p.archived_at} onClick={() => handleEditClick(p)} className="p-1.5 rounded-lg" style={{ color: 'var(--tblr-muted)', background: 'var(--tblr-surface)' }}><IconEdit size={15} /></button>
                <button disabled={!!p.archived_at} onClick={() => openExport(p, 'send')} title={t('proposals_send_to_client')} aria-label={t('proposals_send_to_client')} className="p-1.5 rounded-lg" style={{ color: 'var(--tblr-primary)', background: 'var(--tblr-primary-lt)' }}><IconSend size={15} /></button>
                {!p.archived_at && p.status !== 'Accepted' && <button onClick={() => handleUpdateStatus(p, 'Accepted')} className="p-1.5 rounded-lg" style={{ color: 'var(--tblr-success)', background: 'rgba(47,179,135,0.1)' }}><IconCircleCheck size={15} /></button>}
              </div>
            )}
          />
        </div>

        {/* Desktop table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="min-w-full text-left border-collapse">
            <thead>
              <tr style={{ background: 'var(--tblr-surface-2)', borderBottom: '1px solid var(--tblr-border)' }}>
                <th className="px-6 py-4 text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('proposals_col_proposal')}</th>
                <th className="px-6 py-4 text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('proposals_col_client')}</th>
                <th className="px-6 py-4 text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('proposals_col_amount')}</th>
                <th className="px-6 py-4 text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('proposals_col_status')}</th>
                <th className="px-6 py-4 text-xs font-bold uppercase tracking-wider text-right" style={{ color: 'var(--tblr-muted)' }}>{t('proposals_col_actions')}</th>
              </tr>
            </thead>
            <tbody>
              {proposalsPagination.pageItems.map((proposal) => (
                <tr
                  key={proposal.id}
                  style={{ borderBottom: '1px solid var(--tblr-border)' }}
                  onMouseEnter={e => (e.currentTarget.style.background = 'var(--tblr-surface-2)')}
                  onMouseLeave={e => (e.currentTarget.style.background = '')}
                >
                  <td className="px-6 py-4">
                    <div className="flex items-center gap-3">
                      <div className="p-2 rounded-lg" style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }}>
                        <IconFileSpreadsheet size={20} />
                      </div>
                      <div>
                        <p className="font-semibold text-sm" style={{ color: 'var(--tblr-text)' }}>{proposal.title}</p>
                        <p className="text-[0.6875rem] uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{proposal.reference}</p>
                        <p className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>Created {new Date(proposal.created_at).toLocaleDateString('fr-FR')}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-4 font-medium text-sm" style={{ color: 'var(--tblr-muted)' }}>
                    {proposal.client_name || 'Unknown Client'}
                  </td>
                  <td className="px-6 py-4 font-mono font-bold text-sm" style={{ color: 'var(--tblr-text)' }}>
                    {formatCurrency(proposal.amount)}
                  </td>
                  <td className="px-6 py-4">
                    <span className="px-2.5 py-1 rounded-full text-[0.6875rem] font-bold uppercase tracking-wider" style={{
                      background: proposal.status === 'Accepted' ? 'rgba(47,179,135,0.1)' : proposal.status === 'Rejected' ? 'rgba(var(--tblr-danger-rgb,214,57,57),0.1)' : proposal.status === 'Sent' ? 'var(--tblr-primary-lt)' : 'var(--tblr-surface-2)',
                      color: proposal.status === 'Accepted' ? 'var(--tblr-success)' : proposal.status === 'Rejected' ? 'var(--tblr-danger)' : proposal.status === 'Sent' ? 'var(--tblr-primary)' : 'var(--tblr-muted)',
                      border: '1px solid currentColor',
                    }}>
                      {statusLabel(proposal.status)}
                    </span>
                    {proposalCallbackDue(proposal) && (
                      <button
                        onClick={() => setFollowUpProposal(proposal)}
                        className="ml-2 inline-flex items-center gap-1 px-2 py-1 rounded-full text-[0.6875rem] font-bold uppercase tracking-wider"
                        style={{ color: 'var(--tblr-warning)', border: '1px solid currentColor', background: 'transparent' }}
                        title={t('proposal_fu_callback_due', { days: Math.floor((Date.now() - Date.parse(proposal.sent_at || '')) / 86400000) })}
                      >
                        <IconPhoneCall size={12} aria-hidden="true" />{t('proposal_fu_callback_badge')}
                      </button>
                    )}
                  </td>
                  <td className="px-6 py-4 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => setFollowUpProposal(proposal)}
                        className="p-1.5 rounded-lg transition-colors"
                        style={{ color: 'var(--tblr-muted)' }}
                        onMouseEnter={e => (e.currentTarget.style.background = 'var(--tblr-surface-2)')}
                        onMouseLeave={e => (e.currentTarget.style.background = '')}
                        title={t('proposal_fu_title')}
                        aria-label={t('proposal_fu_title')}
                      >
                        <IconPhoneCall size={20} />
                      </button>
                      <button
                        disabled={!!proposal.archived_at} onClick={() => handleEditClick(proposal)}
                        className="p-1.5 rounded-lg transition-colors"
                        style={{ color: 'var(--tblr-muted)' }}
                        onMouseEnter={e => (e.currentTarget.style.background = 'var(--tblr-surface-2)')}
                        onMouseLeave={e => (e.currentTarget.style.background = '')}
                        title={t('prop_a_edit')}
                      >
                        <IconEdit size={20} />
                      </button>
                      <button
                        onClick={() => handleExport(proposal.id)}
                        className="p-1.5 rounded-lg transition-colors"
                        style={{ color: 'var(--tblr-muted)' }}
                        onMouseEnter={e => (e.currentTarget.style.background = 'var(--tblr-surface-2)')}
                        onMouseLeave={e => (e.currentTarget.style.background = '')}
                        title={t('prop_a_export_xml')}
                      >
                        <IconFileText size={20} />
                      </button>
                      <button
                        disabled={!!proposal.archived_at} onClick={() => openExport(proposal, 'send')}
                        className="p-1.5 text-blue-600 hover:bg-blue-50 dark:hover:bg-blue-900/20 rounded-lg transition-colors"
                        title={t('proposals_send_to_client')}
                        aria-label={t('proposals_send_to_client')}
                      >
                        <IconSend size={20} />
                      </button>
                      <button
                        onClick={() => navigate('/contrats', { state: { fromProposal: proposal } })}
                        className="p-1.5 text-indigo-600 hover:bg-indigo-50 dark:hover:bg-indigo-900/20 rounded-lg transition-colors"
                        title={t('prop_a_convert_contract')}
                      >
                        <IconContract size={20} />
                      </button>
                      {!proposal.archived_at && proposal.status !== 'Accepted' && (
                        <>
                          <button 
                            onClick={() => handleUpdateStatus(proposal, 'Accepted')}
                            className="p-1.5 text-green-600 hover:bg-green-50 dark:hover:bg-green-900/20 rounded-lg transition-colors"
                            title={t('prop_a_accept_create')}
                          >
                            <IconCircleCheck size={20} />
                          </button>
                          <button
                            onClick={() => handleCrossClick(proposal)}
                            className="p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg transition-colors"
                            title={proposal.status === 'Draft' ? t('prop_a_delete_draft') : t('prop_a_reject')}
                          >
                            <IconX size={20} />
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {filteredProposals.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-6 py-12 text-center" style={{ color: 'var(--tblr-muted)' }}>
                    {t('proposals_no_proposals')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <Pagination
          currentPage={proposalsPagination.currentPage}
          totalPages={proposalsPagination.totalPages}
          totalItems={proposalsPagination.totalItems}
          pageSize={proposalsPagination.pageSize}
          onPageChange={proposalsPagination.setPage}
          className="border-t"
          style={{ borderColor: 'var(--tblr-border)' }}
        />
      </div>

      <AnimatePresence>
        {isModalOpen && (
          <ModalShell
            key="proposal-modal"
            size="xl"
            title={editingProposal ? t('proposals_edit_title') : t('proposals_new_title')}
            subtitle={editingProposal ? t('proposals_edit_subtitle') : t('proposals_new_subtitle')}
            busy={isSubmitting}
            dirty={formTouched}
            onClose={() => { setIsModalOpen(false); setFormTouched(false); }}
            banner={submitError ? (
              <div role="alert" className="px-4 sm:px-6 py-3 shrink-0" style={{ background: 'var(--tblr-surface-2)', borderBottom: '1px solid var(--tblr-danger)' }}>
                <p className="text-xs font-medium" style={{ color: 'var(--tblr-danger)' }}>{submitError}</p>
              </div>
            ) : undefined}
            footer={
              <>
                <button type="button" onClick={() => { setIsModalOpen(false); setFormTouched(false); }} disabled={isSubmitting} className="btn btn-secondary">
                  {t('btn_cancel')}
                </button>
                {savedNotice && <span role="status" className="mr-auto self-center text-xs font-medium" style={{ color: 'var(--tblr-success)' }}>{t('proposals_saved')}</span>}
                <button type="submit" form="proposal-form" disabled={isSubmitting} className="btn btn-primary disabled:opacity-60">
                  {isSubmitting ? t('proposals_saving') : (editingProposal ? t('proposals_update_btn') : t('proposals_create_btn'))}
                </button>
                {editingProposal && (
                  <button type="button" onClick={() => handleSubmitProposal(null, 'envoyer')} disabled={isSubmitting} className="btn btn-secondary disabled:opacity-60">
                    {t('proposals_update_send_btn')}
                  </button>
                )}
              </>
            }
          >
              <form
                id="proposal-form"
                onSubmit={handleSubmitProposal}
                onChange={() => setFormTouched(true)}
                className={cn('p-4 sm:p-6 space-y-8', editingProposal ? 'pb-10' : 'pb-40')}
              >
                <SectionNav
                  items={[
                    { id: 'prop-sec-01', label: t('proposals_section_general') },
                    { id: 'prop-sec-02', label: t('proposals_section_client') },
                    { id: 'prop-sec-03', label: t('proposals_section_project') },
                    { id: 'prop-sec-04', label: t('proposals_section_terrain') },
                    { id: 'prop-sec-05', label: t('proposals_section_surfaces') },
                    ...(riskAddress ? [{ id: 'prop-sec-06', label: t('proposals_section_urban_risks') }] : []),
                    { id: 'prop-sec-07', label: t('prop_sec_fees') },
                    { id: 'prop-sec-08', label: t('proposals_section_cotraitants') },
                  ]}
                />
                {/* Section 1: General Info */}
                <div className="space-y-4">
                  <h3 id="prop-sec-01" className="scroll-mt-16 text-sm font-bold text-[var(--tblr-primary)] flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-[var(--tblr-primary-lt)] flex items-center justify-center text-[0.6875rem]">01</span>
                    {t('proposals_section_general')}
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {!editingProposal && templates.length > 0 && (
                      <div className="md:col-span-3">
                        <FormField
                          label={t('prop_f_template')}
                          type="select"
                          options={templates.map(tpl => ({ id: tpl.id, name: tpl.name }))}
                          value={templateId}
                          onChange={applyTemplate}
                        />
                        {(() => {
                          const summary = summarizeTemplate({ default_missions: templates.find(tpl => tpl.id === templateId)?.default_missions });
                          return summary ? (
                            <p className="text-xs mt-1" style={{ color: 'var(--tblr-muted)' }}>
                              {t('prop_template_applied', { summary })}
                            </p>
                          ) : null;
                        })()}
                      </div>
                    )}
                    <FormField label={t('prop_f_reference')} value={newProposal.reference} onChange={(v: any) => setNewProposal(prev => ({...prev, reference: v}))} />
                    <div className="md:col-span-2">
                      <FormField label={t('prop_f_title')} required value={newProposal.title} onChange={(v: any) => setNewProposal(prev => ({...prev, title: v}))} />
                    </div>
                    <FormField label={t('prop_f_status')} type="select" options={['Draft', 'Sent', 'Accepted', 'Rejected'].map(s => ({ id: s, name: statusLabel(s) }))} value={newProposal.status} onChange={(v: any) => setNewProposal(prev => ({...prev, status: v}))} />
                    <FormField label={t('prop_f_index')} value={newProposal.ind} onChange={(v: any) => setNewProposal(prev => ({...prev, ind: v}))} />
                    {editingProposal && (
                      <div className="flex items-end">
                        <IndiceHistory
                          proposalId={editingProposal.id} kind="proposition" currentIndice={newProposal.ind || 'A'} proposal={editingProposal as any}
                          onRestored={() => { setIsModalOpen(false); setEditingProposal(null); void fetchProposals(); }}
                        />
                      </div>
                    )}
                  </div>
                </div>

                {/* Section 2: Client Details */}
                <div className="space-y-4">
                  <h3 id="prop-sec-02" className="scroll-mt-16 text-sm font-bold text-[var(--tblr-primary)] flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-[var(--tblr-primary-lt)] flex items-center justify-center text-[0.6875rem]">02</span>
                    {t('proposals_section_client')}
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="p-3 bg-[var(--tblr-primary-lt)] rounded-lg border border-[var(--tblr-border)]">
                      <label className="block text-[0.6875rem] font-bold text-[var(--tblr-muted)] uppercase tracking-wider mb-1">
                        {t('proposals_client_database')} <span aria-hidden="true" style={{ color: 'var(--tblr-danger)' }}>*</span>
                      </label>
                      <ContactAutocomplete 
                        contacts={contacts}
                        value={newProposal.client_id || ''}
                        onChange={(v: any) => {
                          const contact = contacts.find(c => c.id === v);
                          if (contact) {
                            setNewProposal(prev => ({
                              ...prev,
                              client_id: v,
                              ...clientFieldsFromContact(contact),
                            }));
                          } else {
                            setNewProposal(prev => ({...prev, client_id: v}));
                          }
                        }}
                        onAddNew={() => { setContactModalContext({ type: 'client' }); setIsContactModalOpen(true); }}
                        addNewLabel={t('proposals_add_client')}
                      />
                    </div>
                    <FormField label={t('prop_f_is_company')} type="checkbox" value={newProposal.is_entreprise} onChange={(v: any) => setNewProposal(prev => ({...prev, is_entreprise: v}))} />
                    {(newProposal.is_entreprise || newProposal.nom_societe || newProposal.rcs || newProposal.representant) && (
                      <>
                    <CompanyAutocomplete 
                      label={t('prop_f_company_name')} 
                      value={newProposal.nom_societe || ''} 
                      onChange={(val, details) => {
                        if (details) {
                          setNewProposal(prev => ({
                            ...prev,
                            nom_societe: val,
                            rcs: details.siren || details.siret || '',
                            adresse_client: details.address || '',
                            cp_client: details.zipcode || '',
                            ville_client: details.city || '',
                            is_entreprise: true
                          }));
                        } else {
                          setNewProposal(prev => ({...prev, nom_societe: val}));
                        }
                      }} 
                    />
                    <FormField label={t('prop_f_rcs')} value={newProposal.rcs} onChange={(v: any) => setNewProposal(prev => ({...prev, rcs: v}))} />
                    <FormField label={t('prop_f_representative')} value={newProposal.representant} onChange={(v: any) => setNewProposal(prev => ({...prev, representant: v}))} />
                    <FormField label={t('prop_f_capacity')} value={newProposal.qualite} onChange={(v: any) => setNewProposal(prev => ({...prev, qualite: v}))} />
                      </>
                    )}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="md:col-span-3 grid grid-cols-1 md:grid-cols-3 gap-4">
                      <FormField 
                        id="client-address"
                        label={t('prop_f_client_address')} 
                        value={newProposal.adresse_client || ''} 
                        onChange={(v: any) => setNewProposal(prev => ({...prev, adresse_client: v}))} 
                      />
                      <FormField 
                        label={t('prop_f_client_zip')} 
                        value={newProposal.cp_client || ''} 
                        onChange={(v: any) => setNewProposal(prev => ({...prev, cp_client: v}))} 
                      />
                      <FormField 
                        label={t('prop_f_client_city')} 
                        value={newProposal.ville_client || ''} 
                        onChange={(v: any) => setNewProposal(prev => ({...prev, ville_client: v}))} 
                      />
                    </div>
                    <FormField label={t('prop_f_phone')} type="tel" value={newProposal.telephone} onChange={(v: any) => setNewProposal(prev => ({...prev, telephone: v}))} onBlur={(v: string) => setNewProposal(prev => ({...prev, telephone: formatPhoneFr(v)}))} />
                    <FormField label={t('prop_f_mobile')} type="tel" value={newProposal.portable} onChange={(v: any) => setNewProposal(prev => ({...prev, portable: v}))} onBlur={(v: string) => setNewProposal(prev => ({...prev, portable: formatPhoneFr(v)}))} />
                    <FormField label={t('prop_f_email')} type="email" value={newProposal.email_client} onChange={(v: any) => setNewProposal(prev => ({...prev, email_client: v}))} />
                  </div>
                </div>

                {/* Section 3: Project Specifics */}
                <div className="space-y-4">
                  <h3 id="prop-sec-03" className="scroll-mt-16 text-sm font-bold text-[var(--tblr-primary)] flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-[var(--tblr-primary-lt)] flex items-center justify-center text-[0.6875rem]">03</span>
                    {t('proposals_section_project')}
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <FormField label={t('prop_f_project_detail')} type="textarea" value={newProposal.projet_detail} onChange={(v: any) => setNewProposal(prev => ({...prev, projet_detail: v}))} />
                    <FormField label={t('prop_f_general_description')} type="textarea" value={newProposal.description} onChange={(v: any) => setNewProposal(prev => ({...prev, description: v}))} />
                  </div>
                </div>

                {/* Section 4: Terrain & Technical */}
                <div className="space-y-4">
                  <h3 id="prop-sec-04" className="scroll-mt-16 text-sm font-bold text-[var(--tblr-primary)] flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-[var(--tblr-primary-lt)] flex items-center justify-center text-[0.6875rem]">04</span>
                    {t('proposals_section_terrain')}
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="md:col-span-3 space-y-4">
                      <AddressAutocomplete 
                        id="terrain-address"
                        label={t('prop_f_site_address')} 
                        value={newProposal.adresse_terrain || ''} 
                        onChange={(val: string) => {
                          setNewProposal(prev => {
                            const updates: any = { adresse_terrain: val };
                            if (!val) {
                              updates.cp_ville_terrain = '';
                              updates.site_postcode = '';
                              updates.site_city = '';
                              updates.ban_id_terrain = '';
                              updates.city_code_terrain = '';
                            }
                            return { ...prev, ...updates };
                          });
                        }}
                        onSelect={(details) => {
                          // Une adresse choisie hors des parcelles cochées désigne un autre
                          // terrain : l'ancienne sélection n'a plus de sens.
                          const movedAway = parcels.length > 0 && details.lon != null && details.lat != null
                            && !pointInParcels([details.lon, details.lat], parcels);
                          setNewProposal(prev => ({
                            ...prev,
                            adresse_terrain: details.fullAddress,
                            cp_ville_terrain: `${details.zipcode || ''} ${details.city || ''}`.trim(),
                            site_postcode: details.zipcode || '',
                            site_city: details.city || '',
                            ban_id_terrain: details.banId || '',
                            city_code_terrain: details.cityCode || '',
                            ...(movedAway ? { parcelles_selection: '' } : {}),
                          }));
                        }}
                      />
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <FormField label={t('prop_f_site_zip')} value={newProposal.site_postcode} onChange={(v: any) => setNewProposal(prev => ({...prev, site_postcode: v}))} />
                        <FormField label={t('prop_f_site_city')} value={newProposal.site_city} onChange={(v: any) => setNewProposal(prev => ({...prev, site_city: v}))} />
                      </div>
                      <TerrainParcelles
                        currentAddress={newProposal.adresse_terrain || ''}
                        mapAddress={riskAddress}
                        banId={newProposal.ban_id_terrain}
                        parcels={parcels}
                        onParcelsChange={handleParcelsChange}
                        onAddressAccepted={handleParcelAddressAccepted}
                      />
                    </div>
                    <FormField label={t('prop_f_cadastral_ref')} value={newProposal.ref_cadastrale} onChange={(v: any) => setNewProposal(prev => ({...prev, ref_cadastrale: v}))} />
                    <FormField label={t('prop_f_plu_zone')} value={newProposal.zone_plu} onChange={(v: any) => setNewProposal(prev => ({...prev, zone_plu: v}))} />
                    <FormField label={t('prop_f_plot_area')} value={newProposal.surface_parcelle} onChange={(v: any) => setNewProposal(prev => ({...prev, surface_parcelle: v}))} />
                    <FormField label={t('prop_f_is_erp')} type="checkbox" value={isErp} onChange={(v: any) => setNewProposal(prev => ({...prev, is_erp: !!v}))} />
                    {isErp && (
                      <>
                        <FormField label={t('prop_f_erp_name')} value={newProposal.nom_etablissement} onChange={(v: any) => setNewProposal(prev => ({...prev, nom_etablissement: v}))} />
                        <FormField label={t('prop_f_before_works')} value={newProposal.avant_trav} onChange={(v: any) => setNewProposal(prev => ({...prev, avant_trav: v}))} />
                        <FormField label={t('prop_f_after_works')} value={newProposal.apres_trav} onChange={(v: any) => setNewProposal(prev => ({...prev, apres_trav: v}))} />
                        <FormField label={t('prop_f_erp_type')} value={newProposal.type_et_cat} onChange={(v: any) => setNewProposal(prev => ({...prev, type_et_cat: v}))} />
                      </>
                    )}
                    <FormField label={t('prop_f_project_type')} value={newProposal.type_projet} onChange={(v: any) => setNewProposal(prev => ({...prev, type_projet: v}))} />
                    <FormField label={t('prop_f_project_category')} value={newProposal.categorie_projet} onChange={(v: any) => setNewProposal(prev => ({...prev, categorie_projet: v}))} />
                    <FormField
                      label={t('prop_f_maf_mission')}
                      type="select"
                      options={MAF_INTERCALAIRE_OPTIONS}
                      value={newProposal.maf_intercalaire}
                      onChange={(v: any) => setNewProposal(prev => ({ ...prev, maf_intercalaire: v || undefined, taux_mission: v === 'jaune' ? prev.taux_mission : undefined }))}
                    />
                    {newProposal.maf_intercalaire === 'jaune' && (
                      <FormField
                        label={t('prop_f_mission_rate')}
                        type="select"
                        options={TAUX_MISSION_OPTIONS.map(o => ({ id: o.value, name: o.label }))}
                        value={newProposal.taux_mission}
                        onChange={(v: any) => setNewProposal(prev => ({ ...prev, taux_mission: v ? Number(v) : undefined }))}
                      />
                    )}
                  </div>
                </div>

                {/* Section 5: Surfaces & Capacity */}
                <div className="space-y-4">
                  <h3 id="prop-sec-05" className="scroll-mt-16 text-sm font-bold text-[var(--tblr-primary)] flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-[var(--tblr-primary-lt)] flex items-center justify-center text-[0.6875rem]">05</span>
                    {t('proposals_section_surfaces')}
                  </h3>
                  <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                    <FormField
                      label={t('prop_f_operation_nature')}
                      type="select"
                      options={[{ id: 'neuf', name: t('prop_nature_new') }, { id: 'rehabilitation', name: t('prop_nature_reno') }]}
                      value={nature}
                      onChange={(v: any) => setNewProposal(prev => {
                        const next = { ...prev, operation_nature: v === 'rehabilitation' ? 'rehabilitation' : 'neuf' } as Partial<Proposal>;
                        if (next.operation_nature === 'rehabilitation') {
                          return { ...next, surface_existante: surfaceExistante(next), ...surfacesApresSaisieRehabilitation({ ...next, surface_existante: surfaceExistante(next) }) };
                        }
                        return next;
                      })}
                    />
                    {nature === 'neuf' ? (
                      <FormField label={t('prop_f_floor_area')} value={newProposal.surface_plancher} onChange={(v: any) => setNewProposal(prev => ({...prev, surface_plancher: v}))} />
                    ) : (
                      <>
                        <FormField label={t('prop_f_existing_area')} value={newProposal.surface_existante} onChange={(v: any) => setNewProposal(prev => { const n = { ...prev, surface_existante: v }; return { ...n, ...surfacesApresSaisieRehabilitation(n) }; })} />
                        <FormField label={t('prop_f_renovated_area')} value={newProposal.surface_rehabilitee} onChange={(v: any) => setNewProposal(prev => ({...prev, surface_rehabilitee: v}))} />
                        <FormField label={t('prop_f_extension_area')} value={newProposal.surface_plancher_ext} onChange={(v: any) => setNewProposal(prev => { const n = { ...prev, surface_plancher_ext: v }; return { ...n, ...surfacesApresSaisieRehabilitation(n) }; })} />
                        <div className="text-xs text-[var(--tblr-secondary)] self-end pb-2">{t('prop_f_floor_area_after', { area: newProposal.surface_plancher || '0' })}</div>
                      </>
                    )}
                    {isErp && (
                      <>
                        <FormField label={t('prop_f_erp_area')} value={newProposal.surface_erp} onChange={(v: any) => setNewProposal(prev => ({...prev, surface_erp: v}))} />
                        <FormField label={t('prop_f_ert_area')} value={newProposal.surface_ert} onChange={(v: any) => setNewProposal(prev => ({...prev, surface_ert: v}))} />
                        <FormField label={t('prop_f_public_capacity')} value={newProposal.effectif_public} onChange={(v: any) => setNewProposal(prev => ({...prev, effectif_public: v}))} />
                        <FormField label={t('prop_f_staff_capacity')} value={newProposal.effectif_personnel} onChange={(v: any) => setNewProposal(prev => ({...prev, effectif_personnel: v}))} />
                      </>
                    )}
                  </div>
                </div>

                {/* Section 06: Risques */}
                {riskAddress && (
                  <div className="space-y-4 border-t border-[var(--tblr-border)] pt-6">
                    <h3 id="prop-sec-06" className="scroll-mt-16 text-sm font-bold text-[var(--tblr-primary)] flex items-center gap-2">
                      <span className="w-6 h-6 rounded-full bg-[var(--tblr-primary-lt)] flex items-center justify-center text-[0.6875rem]">06</span>
                      {t('proposals_section_urban_risks')}
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <InfoPanelBoundary label="RNB"><RNBInfo address={riskAddress} /></InfoPanelBoundary>
                      <InfoPanelBoundary label="BDNB">
                        <BDNBInfo
                          address={riskAddress}
                          banId={newProposal.ban_id_terrain}
                          cityCode={newProposal.city_code_terrain}
                        />
                      </InfoPanelBoundary>
                      <InfoPanelBoundary label={t('prop_tab_cadastre')}><CadastreDownload address={riskAddress} /></InfoPanelBoundary>
                      <InfoPanelBoundary label={t('prop_tab_planning')}><UrbanPlanningInfo address={riskAddress} geometry={selectedParcelGeometry} /></InfoPanelBoundary>
                      <InfoPanelBoundary label={t('prop_tab_risks')}><GeorisquesInfo address={riskAddress} banId={newProposal.ban_id_terrain} /></InfoPanelBoundary>
                      <InfoPanelBoundary label={t('prop_tab_monuments')}><HistoricalMonuments address={riskAddress} /></InfoPanelBoundary>
                    </div>
                  </div>
                )}

                {/* Section 07: Honoraires */}
                <div className="space-y-4 border-t border-[var(--tblr-border)] pt-6">
                  <h3 id="prop-sec-07" className="scroll-mt-16 text-sm font-bold text-[var(--tblr-primary)] flex items-center gap-2">
                    <span className="w-6 h-6 rounded-full bg-[var(--tblr-primary-lt)] flex items-center justify-center text-[0.6875rem]">07</span>
                    Honoraires
                  </h3>
                  {/* Mode selector for Montant des travaux */}
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">{t('prop_f_works_amount_colon')}</span>
                    <button
                      type="button"
                      onClick={() => setCostMode('manual')}
                      className={`px-3 py-1 rounded text-[0.6875rem] font-bold uppercase tracking-wider transition-colors ${costMode === 'manual' ? 'bg-[var(--tblr-primary)] text-white' : 'bg-[var(--tblr-surface-2)] text-[var(--tblr-muted)] hover:text-[var(--tblr-text)]'}`}
                    >
                      {t('prop_f_manual_entry')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCostMode('ratio')}
                      className={`px-3 py-1 rounded text-[0.6875rem] font-bold uppercase tracking-wider transition-colors ${costMode === 'ratio' ? 'bg-[var(--tblr-primary)] text-white' : 'bg-[var(--tblr-surface-2)] text-[var(--tblr-muted)] hover:text-[var(--tblr-text)]'}`}
                    >
                      {t('prop_f_ratio_calc')}
                    </button>
                  </div>
                  <div className="flex items-center gap-3 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setIsMiqcpWizardOpen(true)}
                      className="text-[0.6875rem] flex items-center gap-1 text-[var(--tblr-primary)] hover:opacity-80 font-bold uppercase tracking-wider bg-[var(--tblr-primary-lt)] px-2 py-1 rounded"
                    >
                      {t('miqcp_wizard_open_btn')}
                    </button>
                    {miqcpAssessment && (
                      <span className="text-[0.6875rem] text-[var(--tblr-muted)]">
                        {t('miqcp_wizard_summary', {
                          cc: miqcpAssessment.coefficientComplexite.toFixed(2),
                          taux: miqcpAssessment.tauxReference.toFixed(2),
                        })}
                      </span>
                    )}
                  </div>
                  {costMode === 'manual' ? (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <FormField label={t('prop_f_works_amount')} type="number" value={newProposal.construction_cost} onChange={(v: any) => setNewProposal(prev => ({...prev, construction_cost: Number(v)}))} />
                      <FormField label={t('prop_f_complexity')} type="number" value={newProposal.complexity_rate} onChange={(v: any) => setNewProposal(prev => ({...prev, complexity_rate: Number(v)}))} />
                      <FormField label={t('prop_f_base_fee_pct')} type="number" value={newProposal.base_fee_percent} onChange={(v: any) => setNewProposal(prev => ({...prev, base_fee_percent: Number(v)}))} />
                    </div>
                  ) : (
                    <div className="space-y-3 p-3 bg-[var(--tblr-primary-lt)] rounded-lg border border-[var(--tblr-border)]">
                      <p className="text-[0.6875rem] text-[var(--tblr-primary)] font-medium">
                        {nature === 'neuf'
                          ? t('prop_f_formula_new')
                          : t('prop_f_formula_reno')}
                      </p>
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                        {nature === 'rehabilitation' && (<>
                        <div className="space-y-1">
                          <label className="block text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">{t('prop_f_renovated_area')}</label>
                          <div className="px-2 py-1.5 bg-[var(--tblr-surface-2)] rounded text-xs font-mono text-[var(--tblr-text)]">
                            {surfaceRehabilitee(newProposal)} m²
                            <span className="text-[0.6875rem] text-[var(--tblr-muted)] ml-1">{t('prop_f_see_section_05')}</span>
                          </div>
                        </div>
                        <FormField
                          label={t('prop_f_ratio_reno')}
                          type="number"
                          value={newProposal.ratio_rehab}
                          onChange={(v: any) => setNewProposal(prev => ({...prev, ratio_rehab: Number(v)}))}
                        />
                        <div className="space-y-1">
                          <label className="block text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">{t('prop_f_extension_area')}</label>
                          <div className="px-2 py-1.5 bg-[var(--tblr-surface-2)] rounded text-xs font-mono text-[var(--tblr-text)]">
                            {newProposal.surface_plancher_ext || '0'} m²
                            <span className="text-[0.6875rem] text-[var(--tblr-muted)] ml-1">{t('prop_f_see_section_05')}</span>
                          </div>
                        </div>
                        </>)}
                        {nature === 'neuf' && (
                        <div className="space-y-1">
                          <label className="block text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">{t('prop_f_floor_area')}</label>
                          <div className="px-2 py-1.5 bg-[var(--tblr-surface-2)] rounded text-xs font-mono text-[var(--tblr-text)]">
                            {newProposal.surface_plancher || '0'} m²
                            <span className="text-[0.6875rem] text-[var(--tblr-muted)] ml-1">{t('prop_f_see_section_05')}</span>
                          </div>
                        </div>
                        )}
                        <FormField
                          label={nature === 'neuf' ? 'Ratio construction neuve (€/m²)' : 'Ratio extension (€/m²)'}
                          type="number"
                          value={newProposal.ratio_extension}
                          onChange={(v: any) => setNewProposal(prev => ({...prev, ratio_extension: Number(v)}))}
                        />
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        {([
                          ...(nature === 'rehabilitation' ? [{ kind: 'rehabilitation' as RatioKind, field: 'ratio_rehab' as const, label: 'Ratios indicatifs : réhabilitation' }] : []),
                          { kind: (nature === 'neuf' ? 'neuf' : 'extension') as RatioKind, field: 'ratio_extension' as const, label: nature === 'neuf' ? 'Ratios indicatifs : construction neuve' : 'Ratios indicatifs : extension' },
                        ]).map(({ kind, field, label }) => (
                          <FormField
                            key={field}
                            label={label}
                            type="select"
                            options={[
                              { id: RATIO_MANUEL, name: 'Saisie manuelle' },
                              ...ratiosPour(kind).map(r => ({ id: r.id, name: `${r.label} : ${r.value.toLocaleString('fr-FR')} €/m²` })),
                            ]}
                            value={ratioCorrespondant(kind, newProposal[field])}
                            onChange={(id: string) => {
                              const preset = RATIOS_INDICATIFS.find(r => r.id === id);
                              // « Saisie manuelle » ne touche pas à la valeur : on la corrige dans le champ au-dessus.
                              if (!preset) return;
                              setNewProposal(prev => ({
                                ...prev,
                                [field]: preset.value,
                                // Le commentaire garde la main de la personne : on ne l'écrase que s'il est vide.
                                ratio_comment: (prev.ratio_comment || '').trim() ? prev.ratio_comment : `Ratio indicatif : ${preset.label.toLowerCase()}.`,
                              }));
                            }}
                          />
                        ))}
                        <div className="md:col-span-2">
                          <FormField
                            label="Commentaire sur les ratios (imprimé sous le montant des travaux)"
                            type="textarea"
                            value={newProposal.ratio_comment || ''}
                            onChange={(v: string) => setNewProposal(prev => ({ ...prev, ratio_comment: v }))}
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-3 mt-1">
                        <span className="text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">{t('prop_f_works_amount_computed')}</span>
                        <span className="text-sm font-bold text-[var(--tblr-primary)]">
                          {(newProposal.construction_cost || 0).toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: 0 })} €
                        </span>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1 border-t border-[var(--tblr-border)]">
                        <FormField label={t('prop_f_complexity')} type="number" value={newProposal.complexity_rate} onChange={(v: any) => setNewProposal(prev => ({...prev, complexity_rate: Number(v)}))} />
                        <FormField label={t('prop_f_base_fee_pct')} type="number" value={newProposal.base_fee_percent} onChange={(v: any) => setNewProposal(prev => ({...prev, base_fee_percent: Number(v)}))} />
                      </div>
                    </div>
                  )}
                  <div className="space-y-3 p-3 rounded-lg border border-[var(--tblr-border)] bg-[var(--tblr-surface)]">
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                      <FormField
                        label={t('proposals_fee_scope')}
                        type="select"
                        options={[{ id: 'complete', name: t('proposals_fee_scope_complete') }, { id: 'pc', name: t('proposals_fee_scope_pc') }]}
                        value={newProposal.mission_scope || 'complete'}
                        onChange={(v: any) => handleMissionScopeChange(v === 'pc' ? 'pc' : 'complete')}
                      />
                      {newProposal.mission_scope === 'pc' && (
                        <FormField
                          label={t('proposals_fee_scope_share')}
                          type="number"
                          value={newProposal.scope_share_pct ?? PC_SCOPE_DEFAULT_SHARE_PCT}
                          onChange={(v: any) => setNewProposal(prev => ({ ...prev, scope_share_pct: Number(v) }))}
                        />
                      )}
                      <FormField
                        label={t('proposals_fee_rounding')}
                        type="select"
                        options={FEE_ROUNDING_OPTIONS.map(o => ({ id: o.value, name: t('proposals_fee_rounding_' + o.value) }))}
                        value={newProposal.fee_rounding || 'none'}
                        onChange={(v: any) => setNewProposal(prev => ({ ...prev, fee_rounding: (v || 'none') as FeeRounding }))}
                      />
                      <FormField
                        label={t('proposals_discount_mode')}
                        type="select"
                        options={[{ id: 'percent', name: t('proposals_discount_percent') }, { id: 'amount', name: t('proposals_discount_amount') }]}
                        value={newProposal.discount_mode || ''}
                        onChange={(v: any) => setNewProposal(prev => ({ ...prev, discount_mode: v === 'percent' || v === 'amount' ? v : null, discount_value: v ? prev.discount_value || 0 : 0 }))}
                      />
                      {newProposal.discount_mode && (
                        <FormField
                          label={newProposal.discount_mode === 'percent' ? t('proposals_discount_value_pct') : t('proposals_discount_value_eur')}
                          type="number"
                          value={newProposal.discount_value ?? 0}
                          onChange={(v: any) => setNewProposal(prev => ({ ...prev, discount_value: Math.max(0, Number(v)) }))}
                        />
                      )}
                    </div>
                    {computeFees(feeInputs) && (
                      <dl className="text-xs text-[var(--tblr-text)] grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 max-w-xl" aria-label={t('proposals_fee_detail')}>
                        <dt className="font-bold uppercase tracking-wider text-[var(--tblr-muted)] col-span-2">{t('proposals_fee_detail')}</dt>
                        {newProposal.mission_scope === 'pc' && (<>
                          <dt>{t('proposals_fee_full_mission')}</dt><dd className="text-right tabular-nums">{formatCurrency(feeBreakdown.missionComplete)}</dd>
                          <dt>{t('proposals_fee_scope_applied', { pct: scopeShare('pc', newProposal.scope_share_pct) })}</dt><dd className="text-right tabular-nums">{formatCurrency(feeBreakdown.brut)}</dd>
                        </>)}
                        {newProposal.mission_scope !== 'pc' && (<><dt>{t('proposals_fee_gross')}</dt><dd className="text-right tabular-nums">{formatCurrency(feeBreakdown.brut)}</dd></>)}
                        {feeBreakdown.remise > 0 && (<><dt>{t('proposals_fee_discount')}</dt><dd className="text-right tabular-nums">- {formatCurrency(feeBreakdown.remise)}</dd></>)}
                        <dt className="font-bold">{t('proposals_fee_net_ht')}</dt><dd className="text-right font-bold tabular-nums">{formatCurrency(feeBreakdown.netHT)}</dd>
                      </dl>
                    )}
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <FormField label={t('proposals_fee_net_ht')} type="number" value={newProposal.amount} onChange={(v: any) => setNewProposal(prev => ({...prev, amount: Number(v), fee_gross: Number(v) + (feeBreakdown.remise || 0)}))} />
                    <div className="space-y-1.5">
                      <label className="text-[0.6875rem] font-bold text-[var(--tblr-muted)] uppercase tracking-wider">{t('proposals_pct_with_execution')}</label>
                      <div className="px-3 py-2 bg-[var(--tblr-surface-2)] border border-[var(--tblr-border)] rounded-lg text-sm font-medium text-[var(--tblr-text)]">
                        {calculatedExePercent.toFixed(2)} %
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[0.6875rem] font-bold text-[var(--tblr-muted)] uppercase tracking-wider">{t('proposals_pct_with_complementary')}</label>
                      <div className="px-3 py-2 bg-[var(--tblr-surface-2)] border border-[var(--tblr-border)] rounded-lg text-sm font-medium text-[var(--tblr-text)]">
                        {calculatedTotalPercent.toFixed(2)} %
                      </div>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <FormField label={t('prop_f_vat_rate')} type="number" value={newProposal.vat_rate} onChange={(v: any) => setNewProposal(prev => ({...prev, vat_rate: Number(v)}))} />
                    <div className="space-y-1.5">
                      <label className="text-[0.6875rem] font-bold text-[var(--tblr-muted)] uppercase tracking-wider">{t('prop_f_vat_amount')}</label>
                      <div className="px-3 py-2 bg-[var(--tblr-surface-2)] border border-[var(--tblr-border)] rounded-lg text-sm font-medium text-[var(--tblr-text)]">
                        {formatCurrency(vatAmount)}
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <label className="text-[0.6875rem] font-bold text-[var(--tblr-muted)] uppercase tracking-wider">{t('prop_f_total_ttc')}</label>
                      <div className="px-3 py-2 bg-[var(--tblr-primary-lt)] border border-[var(--tblr-border)] rounded-lg text-sm font-bold text-[var(--tblr-primary)]">
                        {formatCurrency(totalTTC)}
                      </div>
                    </div>
                  </div>
                  <div className="pt-1">
                    {mafCost ? (
                      <MafCostBadge result={mafCost} showDetails />
                    ) : (
                      <p className="text-xs text-[var(--tblr-muted)]">
                        {settings?.maf_enabled
                          ? t('prop_maf_choose')
                          : t('prop_maf_disabled')}
                      </p>
                    )}
                  </div>
                </div>

                {/* Section 08: Cotraitants / Spécialités */}
                <div className="space-y-4 border-t border-[var(--tblr-border)] pt-6">
                  <div className="flex items-center justify-between">
                    <h3 id="prop-sec-08" className="scroll-mt-16 text-sm font-bold text-[var(--tblr-primary)] flex items-center gap-2">
                      <span className="w-6 h-6 rounded-full bg-[var(--tblr-primary-lt)] flex items-center justify-center text-[0.6875rem]">08</span>
                      {t('proposals_section_cotraitants')}
                    </h3>
                    <button
                      type="button"
                      onClick={addSpecialtyRow}
                      className="text-xs flex items-center gap-1 text-[var(--tblr-primary)] hover:opacity-80 font-bold uppercase tracking-wider"
                    >
                      <IconPlus size={14} /> {t('proposals_add_specialty')}
                    </button>
                  </div>
                  
                  <div className="border border-[var(--tblr-border)] rounded-lg overflow-visible bg-[var(--tblr-surface)]">
                    <table className="w-full text-sm">
                      <thead className="bg-[var(--tblr-surface-2)] border-b border-[var(--tblr-border)]">
                        <tr>
                          <th className="px-4 py-3 text-left font-bold text-[var(--tblr-muted)] uppercase tracking-wider">{t('proposals_specialty_col')}</th>
                          <th className="px-4 py-3 text-left font-bold text-[var(--tblr-muted)] uppercase tracking-wider">{t('proposals_contact_col')}</th>
                          <th className="px-4 py-3 text-right font-bold text-[var(--tblr-muted)] uppercase tracking-wider w-10"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--tblr-border)]">
                        {newProposal.specialties_list?.map((spec, idx) => {
                          return (
                          <tr key={spec.id || idx}>
                            <td className="px-4 py-3">
                              <input 
                                placeholder={t('prop_f_specialty_placeholder')}
                                className="w-full bg-transparent outline-none focus:ring-2 focus:ring-[var(--tblr-primary)] rounded-lg px-2 py-1 text-[var(--tblr-text)]"
                                value={spec.specialty_name || ''}
                                onChange={e => updateSpecialty(idx, 'specialty_name', e.target.value)}
                              />
                            </td>
                            <td className="px-4 py-3">
                              <ContactAutocomplete 
                                contacts={contacts}
                                value={spec.contact_id || ''}
                                onChange={val => updateSpecialty(idx, 'contact_id', val)}
                                onAddNew={() => { setContactModalContext({ type: 'specialty', idx }); setIsContactModalOpen(true); }}
                              />
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button 
                                type="button"
                                onClick={() => removeSpecialtyRow(idx)}
                                className="text-red-500 hover:text-red-700 p-1 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
                              >
                                <IconTrash size={16} />
                              </button>
                            </td>
                          </tr>
                          );
                        })}
                        {(!newProposal.specialties_list || newProposal.specialties_list.length === 0) && (
                          <tr>
                            <td colSpan={3} className="px-4 py-8 text-center text-[var(--tblr-muted)] italic">
                              {t('proposals_no_cotraitants')}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Section 10: Répartition des Honoraires */}
                <div className="space-y-4 border-t border-[var(--tblr-border)] pt-6">
                  <div className="flex items-center justify-between">
                    <h3 id="prop-sec-10" className="scroll-mt-16 text-sm font-bold text-[var(--tblr-primary)] flex items-center gap-2">
                      <span className="w-6 h-6 rounded-full bg-[var(--tblr-primary-lt)] flex items-center justify-center text-[0.6875rem]">10</span>
                      {t('proposals_section_fee_distribution')}
                    </h3>
                    <div className="flex items-center gap-4">
                      <div className="flex items-center gap-2 bg-[var(--tblr-surface-2)] px-2 py-1 rounded-lg border border-[var(--tblr-border)]">
                        <label className="text-[0.6875rem] font-bold text-[var(--tblr-muted)] uppercase tracking-wider">{t('prop_f_decimals')}</label>
                        <input 
                          type="number" 
                          min="0" 
                          max="4" 
                          value={(typeof newProposal.decimal_precision === 'number' && isNaN(newProposal.decimal_precision)) ? '' : (newProposal.decimal_precision ?? '')} 
                          onChange={(e) => setNewProposal(prev => ({ ...prev, decimal_precision: Number(e.target.value) }))}
                          className="w-10 bg-transparent text-xs font-bold text-[var(--tblr-text)] outline-none"
                        />
                      </div>
                      <button 
                        type="button"
                        onClick={() => exportFeeDistributionToXlsx(newProposal.fee_distribution, newProposal.specialties_list, contacts, newProposal.vat_rate, newProposal.reference || 'Projet', settings ?? {}, newProposal.amount)}
                        className="text-[0.6875rem] flex items-center gap-1 text-green-700 hover:text-green-800 font-bold uppercase tracking-wider bg-green-100 dark:bg-green-900/30 px-2 py-1 rounded"
                      >
                        <IconFileSpreadsheet size={12} /> {t('proposals_export_xlsx')}
                      </button>
                      <TranchesToolbar
                        feeDistribution={newProposal.fee_distribution}
                        onChange={(fd) => setNewProposal(prev => ({ ...prev, fee_distribution: fd }))}
                      />
                      <button
                        type="button"
                        onClick={handleLoadMiqcpPhaseRepartition}
                        className="text-[0.6875rem] flex items-center gap-1 text-[var(--tblr-primary)] hover:opacity-80 font-bold uppercase tracking-wider bg-[var(--tblr-primary-lt)] px-2 py-1 rounded"
                      >
                        {t('miqcp_wizard_load_phase_repartition_btn')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const currentData = JSON.parse(newProposal.fee_distribution || '{}');
                          const newMission = { id: `mission-${Date.now()}`, name: t('prop_new_mission_base'), category: 'Mission base', percentages: { architect: 100 } };
                          const newData = { ...currentData, missions: [...(currentData.missions || []), newMission] };
                          setNewProposal(prev => ({ ...prev, fee_distribution: JSON.stringify(newData) }));
                        }}
                        className="text-[0.6875rem] flex items-center gap-1 text-[var(--tblr-primary)] hover:opacity-80 font-bold uppercase tracking-wider bg-[var(--tblr-primary-lt)] px-2 py-1 rounded"
                      >
                        <IconPlus size={12} /> {t('proposals_mission_base')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const currentData = JSON.parse(newProposal.fee_distribution || '{}');
                          const newMission = { id: `mission-${Date.now()}`, name: t('prop_new_mission_exe'), category: 'Mission Exécution', percentages: { architect: 100 } };
                          const newData = { ...currentData, missions: [...(currentData.missions || []), newMission] };
                          setNewProposal(prev => ({ ...prev, fee_distribution: JSON.stringify(newData) }));
                        }}
                        className="text-[0.6875rem] flex items-center gap-1 text-green-600 hover:text-green-700 font-bold uppercase tracking-wider bg-green-50 dark:bg-green-900/20 px-2 py-1 rounded"
                      >
                        <IconPlus size={12} /> {t('proposals_mission_execution')}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const currentData = JSON.parse(newProposal.fee_distribution || '{}');
                          const newMission = { id: `mission-${Date.now()}`, name: t('prop_new_mission_comp'), category: 'Missions complémentaires', percentages: { architect: 100 } };
                          const newData = { ...currentData, missions: [...(currentData.missions || []), newMission] };
                          setNewProposal(prev => ({ ...prev, fee_distribution: JSON.stringify(newData) }));
                        }}
                        className="text-[0.6875rem] flex items-center gap-1 text-purple-600 hover:text-purple-700 font-bold uppercase tracking-wider bg-purple-50 dark:bg-purple-900/20 px-2 py-1 rounded"
                      >
                        <IconPlus size={12} /> {t('proposals_mission_complementary')}
                      </button>
                    </div>
                  </div>
                  <TranchesSummary
                    feeDistribution={newProposal.fee_distribution}
                    onChange={(fd) => setNewProposal(prev => ({ ...prev, fee_distribution: fd }))}
                  />
                  <div className="overflow-x-auto border border-[var(--tblr-border)] rounded-lg p-2 bg-[var(--tblr-surface)] min-h-[400px]">
                    <FeeDistributionGrid
                      doc={newProposal}
                      milestoneEntityField="proposal_id"
                      contacts={contacts}
                      milestones={milestones}
                      onMilestonesChange={(updated) => {
                        if (editingProposal) {
                          setMilestones(prev => {
                            const other = prev.filter(m => m.proposal_id !== editingProposal.id);
                            return [...other, ...updated];
                          });
                        }
                      }}
                      onChange={(data) => setNewProposal(prev => ({ ...prev, fee_distribution: JSON.stringify(data) }))}
                    />
                  </div>
                </div>

                {/* Section 09: Milestones */}
                {editingProposal && (
                  <div className="space-y-4 border-t border-[var(--tblr-border)] pt-6">
                    <h3 id="prop-sec-09" className="scroll-mt-16 text-sm font-bold text-[var(--tblr-primary)] flex items-center gap-2">
                      <span className="w-6 h-6 rounded-full bg-[var(--tblr-primary-lt)] flex items-center justify-center text-[0.6875rem]">09</span>
                      {t('proposals_section_schedule')}
                    </h3>
                    <ProposalGantt
                      missions={ganttMissions}
                      tranches={ganttTranches}
                      planning={newProposal.planning}
                      onChange={(planning) => setNewProposal(prev => ({ ...prev, planning }))}
                    />
                  </div>
                )}
              </form>

              {editingProposal && (
                <div className={`px-4 sm:px-6 ${illustrationsOpen ? 'pb-4' : ''}`} style={{ borderTop: '1px solid var(--tblr-border)' }}>
                  <button
                    type="button"
                    onClick={() => setIllustrationsOpen(open => !open)}
                    aria-expanded={illustrationsOpen}
                    className="w-full flex items-center justify-between py-3 text-sm font-bold uppercase tracking-widest"
                    style={{ color: 'var(--tblr-text)' }}
                  >
                    {t('prop_illus_title')}{illustrationsList.length ? ` (${illustrationsList.length})` : ''}
                    <IconChevronDown size={18} className={`transition-transform ${illustrationsOpen ? 'rotate-180' : ''}`} style={{ color: 'var(--tblr-muted)' }} />
                  </button>
                  {illustrationsOpen && (
                    <ProposalIllustrations
                      key={editingProposal.id}
                      proposalId={editingProposal.id}
                      value={illustrationsList}
                      parcelGeometry={selectedParcelGeometry}
                      onChange={handleIllustrationsChange}
                    />
                  )}
                </div>
              )}

              {editingProposal && (
                <div className={`px-4 sm:px-6 ${feasibilityOpen ? 'pb-4' : ''}`} style={{ borderTop: '1px solid var(--tblr-border)' }}>
                  <button
                    type="button"
                    onClick={toggleFeasibility}
                    aria-expanded={feasibilityOpen}
                    className="w-full flex items-center justify-between py-3 text-sm font-bold uppercase tracking-widest"
                    style={{ color: 'var(--tblr-text)' }}
                  >
                    {t('feas_title')}{feasibilityCount ? ` (${feasibilityCount})` : ''}
                    <IconChevronDown size={18} className={`transition-transform ${feasibilityOpen ? 'rotate-180' : ''}`} style={{ color: 'var(--tblr-muted)' }} />
                  </button>
                  {/* Monté même replié pour afficher le nombre de rubriques dans l'en-tête. */}
                  <div className={feasibilityOpen ? '' : 'hidden'}>
                    <FeasibilityStudy
                      key={editingProposal.id}
                      proposalId={editingProposal.id}
                      proposal={{ ...newProposal, id: editingProposal.id }}
                      parcelGeometry={selectedParcelGeometry}
                      settings={settings ?? {}}
                      onCount={setFeasibilityCount}
                    />
                  </div>
                </div>
              )}

              {editingProposal && (
                <div className={`px-4 sm:px-6 ${meetingsOpen ? 'pb-4' : ''}`} style={{ borderTop: '1px solid var(--tblr-border)' }}>
                  <button
                    type="button"
                    onClick={() => setMeetingsOpen(open => !open)}
                    aria-expanded={meetingsOpen}
                    className="w-full flex items-center justify-between py-3 text-sm font-bold uppercase tracking-widest"
                    style={{ color: 'var(--tblr-text)' }}
                  >
                    {t('linked_meetings_title')}{meetingsCount ? ` (${meetingsCount})` : ''}
                    <IconChevronDown size={18} className={`transition-transform ${meetingsOpen ? 'rotate-180' : ''}`} style={{ color: 'var(--tblr-muted)' }} />
                  </button>
                  {/* Monté même replié pour afficher le nombre de réunions dans l'en-tête. */}
                  <div className={meetingsOpen ? '' : 'hidden'}>
                    <LinkedMeetings kind="proposal" parentId={editingProposal.id} title={null} onCount={setMeetingsCount} />
                  </div>
                </div>
              )}

              {editingProposal && (
                <div className={`px-4 sm:px-6 ${attachmentsOpen ? 'pb-4' : ''}`} style={{ borderTop: '1px solid var(--tblr-border)' }}>
                  <button
                    type="button"
                    onClick={() => setAttachmentsOpen(open => !open)}
                    aria-expanded={attachmentsOpen}
                    className="w-full flex items-center justify-between py-3 text-sm font-bold uppercase tracking-widest"
                    style={{ color: 'var(--tblr-text)' }}
                  >
                    {t('prop_attachments_title')}
                    <IconChevronDown size={18} className={`transition-transform ${attachmentsOpen ? 'rotate-180' : ''}`} style={{ color: 'var(--tblr-muted)' }} />
                  </button>
                  <div className={attachmentsOpen ? '' : 'hidden'}>
                    <p className="text-xs mb-3" style={{ color: 'var(--tblr-muted)' }}>{t('prop_attachments_hint')}</p>
                    <ResourceAttachments resourceType="proposals" resourceId={editingProposal.id} category="Dossier" />
                  </div>
                </div>
              )}

              {editingProposal && (
                <div className={`px-4 sm:px-6 ${correspondenceOpen ? 'pb-6' : ''}`} style={{ borderTop: '1px solid var(--tblr-border)' }}>
                  <button
                    type="button"
                    onClick={toggleCorrespondence}
                    aria-expanded={correspondenceOpen}
                    className="w-full flex items-center justify-between py-3 text-sm font-bold uppercase tracking-widest"
                    style={{ color: 'var(--tblr-text)' }}
                  >
                    {t('correspondence_title')}
                    <IconChevronDown size={18} className={`transition-transform ${correspondenceOpen ? 'rotate-180' : ''}`} style={{ color: 'var(--tblr-muted)' }} />
                  </button>
                  {correspondenceOpen && (
                    <CorrespondenceTab localType="proposal" localId={editingProposal.id} contactEmail={editingProposal.email_client} />
                  )}
                </div>
              )}

          </ModalShell>
        )}
      </AnimatePresence>

      {isMiqcpWizardOpen && (
        <MiqcpComplexityWizardModal
          montantTravaux={newProposal.construction_cost || 0}
          initialAssessment={miqcpAssessment}
          onApply={handleApplyMiqcpAssessment}
          onClose={() => setIsMiqcpWizardOpen(false)}
        />
      )}

      <ContactModal
        isOpen={isContactModalOpen}
        initialCategory={contactModalContext?.type === 'specialty' ? CONTACT_CATEGORY_COTRAITANT : CONTACT_CATEGORY_CLIENT}
        onClose={() => setIsContactModalOpen(false)}
        onSuccess={(newContact) => {
          setContacts(prev => [...prev, newContact]);
          if (contactModalContext?.type === 'client') {
            setNewProposal(prev => ({
              ...prev,
              client_id: newContact.id,
              adresse_client: newContact.address || newContact.address_work_street || '',
              cp_client: newContact.zip || newContact.address_work_zip || '',
              ville_client: newContact.city || newContact.address_work_city || '',
              telephone: newContact.phone || newContact.phone_work || '',
              portable: newContact.phone_mobile || '',
              email_client: newContact.email || newContact.email_work || ''
            }));
          } else if (contactModalContext?.type === 'specialty') {
            updateSpecialty(contactModalContext.idx, 'contact_id', newContact.id);
          }
          setContactModalContext(null);
          fetchContacts();
        }}
      />

      {followUpProposal && <ProposalFollowUp key={followUpProposal.id}
        proposal={followUpProposal} email={clientEmailOf(followUpProposal)} onChange={mergeFollowUp}
        onClose={() => setFollowUpProposal(null)}
        onSign={() => { openExport(followUpProposal, 'sign'); setFollowUpProposal(null); }}
      />}
      {exportProposal && (
        <ProposalExportModal
          proposal={exportProposal}
          intent={exportIntent}
          clientEmail={clientEmailOf(exportProposal)}
          // Un brouillon envoyé au client n'est plus un brouillon : il passe « Envoyée ».
          onSent={() => {
            if (exportIntent === 'sign') { void fetchProposals(); return; }
            void updateProposalFollowUp(exportProposal.id, 'sent').then(mergeFollowUp).catch(e => alert(e.message));
          }}
          onEdit={() => { const p = exportProposal; setExportProposal(null); handleEditClick(p); }}
          onClose={() => setExportProposal(null)}
        />
      )}
    </div>
  );
}
