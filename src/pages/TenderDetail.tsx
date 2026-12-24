import { BidCosts } from '../components/BidCosts';
import { DceReviewPanel } from '../components/DceReviewPanel';
import { FacetFields } from '../components/TenderAnalysis';
import { TenderDeadlineFields } from '../components/TenderDeadlineFields';
import { formatDeadline } from '../lib/tenderDeadline';
import { PartnerDeclaration, TenderPartnerGuide } from '../components/TenderPartnerGuide';
import { specialtyKey } from '../../shared/partnerMatch';
import { ActivityNotes } from '../components/ActivityNotes';
import { ProjectCategorySelect } from '../components/ProjectCategorySelect';
import * as React from 'react';
import { TenderContactMail } from '../components/TenderContactMail';
import { TenderDceLink } from '../components/TenderDceLink';
import { TenderDecision } from '../components/TenderDecision';
import { useState, useEffect, useRef } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import {
  IconArrowLeft, IconBuildingSkyscraper, IconUsers, IconCalendar, IconCurrencyEuro,
  IconPlus, IconTrash, IconMapPin, IconFileText, IconSparkles, IconLock, IconCheck,
  IconAlertTriangle, IconX, IconSearch, IconWand, IconMail,
} from '@tabler/icons-react';
import { fetchJson, apiFetch } from '../lib/api';
import { fetchEmailTemplate, fillTemplate } from '../lib/emailTemplates';
import { documentToEmailAttachment, totalAttachmentsBytes, type EmailAttachment } from '../lib/emailAttachments';
import { completerMessage, poidsPieces, tropPourUnMessage } from '../lib/tenderSolicitationMail';
import { adressesInvalides, copieEnvoi } from '../lib/mailAdresses';
import { CopieCcField } from '../components/mail/CopieCcField';
import { CHOIX_DCE_INITIAL, TenderSolicitationPieces, type ChoixDce } from '../components/TenderSolicitationPieces';
import EmailAttachmentsField from '../components/EmailAttachmentsField';
import type {
  Tender, Contact, TenderCompetitor, TenderPieceRequise, TenderReference,
  TenderMethodologyNote, TenderEvaluationCriterion, Project, SimilarTender,
  TenderRssMatch, TenderGroupementMembre, Milestone, TenderPartnerSolicitation,
} from '../types';
import { useTranslation } from 'react-i18next';
import { OrgChart, OrgNode } from '../components/OrgChart';
import CorrespondenceTab from '../components/CorrespondenceTab';
import { ResourceAttachments } from '../components/ResourceAttachments';
import { ContactAutocomplete } from '../components/ContactAutocomplete';
import { ContactModal } from '../components/ContactModal';
import { MatchDetailContent } from '../components/tenderRss/MatchDetailContent';
import { HonorairesSection, type HonorairesDoc } from '../components/HonorairesSection';
import { grossFee, roundFee } from '../lib/proposalFees';
import { CONTACT_CATEGORY_CLIENT, CONTACT_CATEGORY_COTRAITANT } from '../lib/contactCategories';
import { toRefItem, customToRefItem, type RefItem, type CustomRef } from '../lib/referenceItems';
import { useUser } from '../UserContext';
import { formatCurrency, cn } from '../lib/utils';
import { statusLabel } from '../lib/statusLabel';
import LinkedMeetings from '../components/LinkedMeetings';
import { TenderSiteMap } from '../components/TenderSiteMap';
import { RejectionLetterAnalysis } from '../components/RejectionLetterAnalysis';
import { usableSiteAddress } from '../lib/tenderSiteAddress';
import { useSettings } from '../hooks/useSettings';
import { linkedMeetingsUrl } from '../lib/linkedMeetings';

type TabId = 'apercu' | 'documents' | 'partenaires' | 'organigramme' | 'references' | 'methodologie' | 'honoraires' | 'reunions';

const SECTION_LABELS: Record<TenderPieceRequise['section'], string> = {
  candidature: 'Candidature',
  offre_technique: 'Offre technique',
  offre_financiere: 'Offre financière',
};

const RISK_COLORS: Record<TenderCompetitor['risk_level'], { bg: string; color: string }> = {
  faible: { bg: 'var(--tblr-success-lt)', color: 'var(--tblr-success)' },
  moyen: { bg: 'var(--tblr-warning-lt)', color: 'var(--tblr-warning)' },
  eleve: { bg: 'var(--tblr-danger-lt)', color: 'var(--tblr-danger)' },
};

function surfaceCardStyle(): React.CSSProperties {
  return { background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' };
}

function inputStyle(): React.CSSProperties {
  return { background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' };
}

/** Bandeau affiché à la place d'une action IA quand le cabinet n'est pas au plan Enterprise. */
function EnterpriseLockBanner({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 p-3 rounded-lg text-sm" style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-muted)' }}>
      <IconLock size={16} />
      <span>{label}</span>
    </div>
  );
}

function DeadlineCard({ value, onSave }: { value: string; onSave: (value: string) => Promise<unknown> }) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <div className="min-w-0 rounded-lg p-4" style={surfaceCardStyle()}>
      <p className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_stat_date_limite')}</p>
      {draft === null ? (
        <button type="button" className="text-left mt-1" onClick={() => { setFailed(false); setDraft(value || ''); }}>
          {value && <span className="block text-xl font-bold">{formatDeadline(value)}</span>}
          <span className="text-sm font-medium" style={{ color: 'var(--tblr-primary)' }}>{t(value ? 'tender_deadline_edit' : 'tender_deadline_add')}</span>
        </button>
      ) : (
        <form className="mt-2" onSubmit={async event => {
          event.preventDefault();
          setSaving(true);
          setFailed(false);
          try {
            await onSave(draft);
            setDraft(null);
          } catch {
            setFailed(true);
          } finally {
            setSaving(false);
          }
        }}>
          <fieldset disabled={saving} className="min-w-0 space-y-2">
            <TenderDeadlineFields value={draft} onChange={setDraft} requireTime />
            {failed && <p role="alert" className="text-xs" style={{ color: 'var(--tblr-danger)' }}>{t('tender_deadline_error')}</p>}
            <div className="flex flex-wrap gap-3 text-xs">
              <button type="submit" className="font-bold" style={{ color: 'var(--tblr-primary)' }}>{t('save')}</button>
              <button type="button" onClick={() => setDraft(null)}>{t('tender_deadline_cancel')}</button>
            </div>
          </fieldset>
        </form>
      )}
    </div>
  );
}

export default function TenderDetail() {
  const { t } = useTranslation();
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  // « ?tab=partenaires » : lien « Solliciter » du tableau de bord des appels d'offres.
  const [searchParams] = useSearchParams();
  const { tenantPlan } = useUser();
  const isEnterprise = tenantPlan === 'enterprise';

  const [tender, setTender] = useState<Tender | null>(null);
  const { settings: agencySettings } = useSettings();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>(searchParams.get('tab') === 'partenaires' ? 'partenaires' : 'apercu');
  const [meetingsCount, setMeetingsCount] = useState(0);
  // Nombre affiché sur l'onglet avant même de l'ouvrir ; l'onglet relit la liste lui-même.
  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    apiFetch<unknown[]>(linkedMeetingsUrl('tender', id))
      .then(data => { if (!cancelled) setMeetingsCount(Array.isArray(data) ? data.length : 0); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [id]);

  // ── Aperçu : description, évaluation, concurrents, notes de suivi ──
  const [descriptionDraft, setDescriptionDraft] = useState('');
  const [criteriaForm, setCriteriaForm] = useState<TenderEvaluationCriterion[]>([]);
  const [isSavingApercu, setIsSavingApercu] = useState(false);
  const [competitors, setCompetitors] = useState<TenderCompetitor[]>([]);
  const [competitorForm, setCompetitorForm] = useState({ name: '', info: '', risk_level: 'moyen' as TenderCompetitor['risk_level'] });
  const [aperçuLoaded, setAperçuLoaded] = useState(false);
  const [enveloppeDraft, setEnveloppeDraft] = useState('');
  const [isEstimatingEnveloppe, setIsEstimatingEnveloppe] = useState(false);
  const [enveloppeError, setEnveloppeError] = useState<string | null>(null);
  const [similarTenders, setSimilarTenders] = useState<SimilarTender[]>([]);
  const [groupementForm, setGroupementForm] = useState<TenderGroupementMembre[]>([]);
  const [showRejection, setShowRejection] = useState(false);
  const [honorairesRetenusDraft, setHonorairesRetenusDraft] = useState('');
  const [isSavingResult, setIsSavingResult] = useState(false);
  const [sourceMatch, setSourceMatch] = useState<TenderRssMatch | null>(null);

  // ── Documents : pièces demandées ──
  const [pieces, setPieces] = useState<TenderPieceRequise[]>([]);
  const [piecesLoaded, setPiecesLoaded] = useState(false);
  const [isAnalyzingDce, setIsAnalyzingDce] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [newPiece, setNewPiece] = useState({ section: 'candidature' as TenderPieceRequise['section'], label: '' });

  // ── Partenaires ──
  const [mandataireId, setMandataireId] = useState('');
  const [specialtiesForm, setSpecialtiesForm] = useState<{ id?: string; specialty_name: string; contact_id?: string }[]>([]);
  const [exclusiviteForm, setExclusiviteForm] = useState<'totale' | 'partielle' | null>(null);
  const [isSavingPartners, setIsSavingPartners] = useState(false);
  const [isContactModalOpen, setIsContactModalOpen] = useState(false);
  const [contactModalCategory, setContactModalCategory] = useState<string>(CONTACT_CATEGORY_COTRAITANT);

  // ── Sollicitations des bureaux d'études (onglet Partenaires) ──
  const [solicitations, setSolicitations] = useState<TenderPartnerSolicitation[]>([]);
  const [solicitationsLoaded, setSolicitationsLoaded] = useState(false);
  const [newSolicitation, setNewSolicitation] = useState({ specialty_name: '', contact_id: '' });
  const [solicitationBusyId, setSolicitationBusyId] = useState<string | null>(null);
  const [solicitationError, setSolicitationError] = useState<string | null>(null);
  const [solicitationAttachments, setSolicitationAttachments] = useState<EmailAttachment[]>([]);
  const [solicitationDce, setSolicitationDce] = useState<ChoixDce>(CHOIX_DCE_INITIAL);
  const [solicitationCc, setSolicitationCc] = useState('');
  // Pièces déjà téléchargées : la même demande part souvent à plusieurs bureaux d'études.
  const dceTelecharge = useRef(new Map<string, EmailAttachment>());

  // ── Honoraires (MAPA uniquement) — calcul et répartition identiques à
  // une proposition (src/components/HonorairesSection.tsx) : brouillon local
  // édité librement, persisté d'un coup via le bouton "Enregistrer", comme
  // les autres onglets (Évaluation, Partenaires). ──
  const [honorairesForm, setHonorairesForm] = useState<HonorairesDoc>({});
  const [isSavingHonoraires, setIsSavingHonoraires] = useState(false);
  const [tenderMilestones, setTenderMilestones] = useState<Milestone[]>([]);
  const [honorairesLoaded, setHonorairesLoaded] = useState(false);

  // ── Références ──
  const [references, setReferences] = useState<TenderReference[]>([]);
  const [referencesLoaded, setReferencesLoaded] = useState(false);
  const [isRefPickerOpen, setIsRefPickerOpen] = useState(false);
  const [refPickerItems, setRefPickerItems] = useState<RefItem[]>([]);
  const [refPickerQuery, setRefPickerQuery] = useState('');
  const [refPickerPeriod, setRefPickerPeriod] = useState<'all' | '3' | '5' | '10'>('all');
  const [refPickerCategory, setRefPickerCategory] = useState('all');
  const [refPickerSort, setRefPickerSort] = useState<'none' | 'budget_desc' | 'budget_asc'>('none');

  // ── Note méthodologique ──
  const requestedSummary = React.useRef<string | null>(null);
  const [summarizing, setSummarizing] = useState(false);
  const [summaryError, setSummaryError] = useState('');

  async function loadSummary(tenderId: string, refresh = false) {
    requestedSummary.current = tenderId;
    setSummarizing(true);
    setSummaryError('');
    try {
      const { summary } = await apiFetch<{ summary: string }>(`/api/tenders/${tenderId}/methodology/summary`, {
        method: 'POST', body: JSON.stringify({ refresh }),
      });
      setTender(prev => prev?.id === tenderId ? { ...prev, consultation_summary: summary } : prev);
    } catch (error) {
      if (requestedSummary.current === tenderId) setSummaryError(error instanceof Error ? error.message : t('tender_summary_error'));
    } finally {
      if (requestedSummary.current === tenderId) setSummarizing(false);
    }
  }

  useEffect(() => {
    if (activeTab === 'methodologie' && isEnterprise && tender && tender.id === id &&
        !tender.consultation_summary && requestedSummary.current !== id) {
      void loadSummary(tender.id);
    }
  }, [activeTab, isEnterprise, tender, id]);

  const [methodologyNotes, setMethodologyNotes] = useState<TenderMethodologyNote[]>([]);
  const [methodologyLoaded, setMethodologyLoaded] = useState(false);
  const [newNoteTitle, setNewNoteTitle] = useState('');
  const [draftingNoteId, setDraftingNoteId] = useState<string | null>(null);
  const [prefillingSections, setPrefillingSections] = useState(false);
  const [methodologyError, setMethodologyError] = useState<string | null>(null);

  useEffect(() => {
    const loadData = async () => {
      try {
        const [tenderData, contactsData] = await Promise.all([
          fetchJson<Tender>(`/api/tenders/${id}`),
          fetchJson<Contact[]>('/api/contacts'),
        ]);
        setTender(tenderData);
        setContacts(contactsData);
        setDescriptionDraft(tenderData.description || '');
        setCriteriaForm(tenderData.evaluation_criteria_list || []);
        setMandataireId(tenderData.mandataire_id || '');
        setSpecialtiesForm(tenderData.specialties_list || []);
        setExclusiviteForm(tenderData.exclusivite || null);
        setEnveloppeDraft(tenderData.enveloppe_previsionnelle != null ? String(tenderData.enveloppe_previsionnelle) : '');
        setGroupementForm(tenderData.groupement_retenu_list || []);
        setHonorairesRetenusDraft(tenderData.honoraires_retenus_montant != null ? String(tenderData.honoraires_retenus_montant) : '');
        const baseHonoraires = grossFee({
          constructionCost: tenderData.construction_cost, baseFeePercent: tenderData.base_fee_percent, complexityRate: tenderData.complexity_rate,
        });
        setHonorairesForm({
          id: tenderData.id,
          amount: tenderData.value,
          // Un appel d'offres n'enregistre pas sa base : elle vient des facteurs, à défaut des missions.
          fee_gross: baseHonoraires === null ? undefined : roundFee(baseHonoraires, 'none'),
          construction_cost: tenderData.construction_cost,
          complexity_rate: tenderData.complexity_rate,
          base_fee_percent: tenderData.base_fee_percent,
          miqcp_assessment: tenderData.miqcp_assessment,
          fee_distribution: tenderData.fee_distribution,
          specialties_list: tenderData.specialties_list,
          decimal_precision: tenderData.decimal_precision,
          vat_rate: tenderData.vat_rate,
        });
      } catch (err) {
        console.error('Failed to load tender details:', err);
      } finally {
        setIsLoading(false);
      }
    };
    loadData();
  }, [id]);

  useEffect(() => {
    if (!tender) return;
    if (activeTab === 'apercu' && !aperçuLoaded) {
      setAperçuLoaded(true);
      fetchJson<TenderCompetitor[]>(`/api/tender-competitors?tender_id=${tender.id}`).then(setCompetitors).catch(console.error);
      fetchJson<SimilarTender[]>(`/api/tenders/${tender.id}/candidatures-similaires`).then(setSimilarTenders).catch(console.error);
      fetchJson<TenderRssMatch[]>(`/api/tender-rss-matches?tender_id=${tender.id}`).then(matches => setSourceMatch(matches[0] || null)).catch(console.error);
    }
    if (activeTab === 'documents' && !piecesLoaded) {
      setPiecesLoaded(true);
      fetchJson<TenderPieceRequise[]>(`/api/tender-pieces?tender_id=${tender.id}`).then(setPieces).catch(console.error);
    }
    if (activeTab === 'references' && !referencesLoaded) {
      setReferencesLoaded(true);
      fetchJson<TenderReference[]>(`/api/tender-references?tender_id=${tender.id}`).then(setReferences).catch(console.error);
    }
    if (activeTab === 'methodologie' && !methodologyLoaded) {
      setMethodologyLoaded(true);
      fetchJson<TenderMethodologyNote[]>(`/api/tender-methodology-notes?tender_id=${tender.id}`).then(setMethodologyNotes).catch(console.error);
    }
    if (activeTab === 'honoraires' && !honorairesLoaded) {
      setHonorairesLoaded(true);
      fetchJson<Milestone[]>(`/api/milestones?tender_id=${tender.id}`).then(setTenderMilestones).catch(console.error);
    }
    if (activeTab === 'partenaires' && !solicitationsLoaded) {
      setSolicitationsLoaded(true);
      fetchJson<TenderPartnerSolicitation[]>(`/api/tender-partner-solicitations?tender_id=${tender.id}`).then(setSolicitations).catch(console.error);
    }
  }, [activeTab, tender, aperçuLoaded, piecesLoaded, referencesLoaded, methodologyLoaded, honorairesLoaded, solicitationsLoaded]);

  const saveTenderPatch = async (patch: Partial<Tender>) => {
    if (!tender) return;
    const merged = { ...tender, ...patch };
    const saved = await apiFetch<any>(`/api/tenders/${tender.id}`, { method: 'PUT', body: JSON.stringify(merged) });
    const formatted: Tender = { ...saved, mandatory_visit: !!saved.mandatory_visit };
    setTender(formatted);
    return formatted;
  };

  // ── Aperçu handlers ──
  const saveDescription = async () => {
    if (!tender || descriptionDraft === (tender.description || '')) return;
    setIsSavingApercu(true);
    try { await saveTenderPatch({ description: descriptionDraft }); }
    finally { setIsSavingApercu(false); }
  };

  const criteriaTotal = criteriaForm.reduce((acc, c) => acc + (Number(c.weight_pct) || 0), 0);

  const saveCriteria = async () => {
    setIsSavingApercu(true);
    try { await saveTenderPatch({ evaluation_criteria_list: criteriaForm }); }
    finally { setIsSavingApercu(false); }
  };

  const saveEnveloppe = async () => {
    if (!tender) return;
    const value = enveloppeDraft.trim() === '' ? null : Number(enveloppeDraft);
    if (value === tender.enveloppe_previsionnelle) return;
    setIsSavingApercu(true);
    try { await saveTenderPatch({ enveloppe_previsionnelle: value }); }
    finally { setIsSavingApercu(false); }
  };

  const estimateEnveloppeWithAi = async () => {
    if (!tender) return;
    setIsEstimatingEnveloppe(true);
    setEnveloppeError(null);
    try {
      const res = await apiFetch<{ enveloppe_previsionnelle: number | null }>(`/api/tenders/${tender.id}/estimate-enveloppe`, { method: 'POST' });
      if (res.enveloppe_previsionnelle != null) {
        setEnveloppeDraft(String(res.enveloppe_previsionnelle));
        setTender(prev => prev ? { ...prev, enveloppe_previsionnelle: res.enveloppe_previsionnelle } : prev);
      } else {
        setEnveloppeError(t('tender_detail_enveloppe_not_found'));
      }
    } catch (err: any) {
      setEnveloppeError(err?.message || t('tender_detail_enveloppe_estimate_error'));
    } finally {
      setIsEstimatingEnveloppe(false);
    }
  };

  const addGroupementRow = () => setGroupementForm(prev => [...prev, { role: '', contact_id: '' }]);
  const removeGroupementRow = (idx: number) => setGroupementForm(prev => prev.filter((_, i) => i !== idx));
  const updateGroupementRow = (idx: number, field: 'role' | 'contact_id', value: string) => {
    setGroupementForm(prev => prev.map((m, i) => i === idx ? { ...m, [field]: value } : m));
  };
  const contactNameById = (contactId?: string | null) => {
    const c = contactId ? contacts.find(c => c.id === contactId) : undefined;
    return c ? `${c.first_name} ${c.last_name}${c.company_name ? ` (${c.company_name})` : ''}`.trim() : null;
  };
  const groupementMemberLabel = (m: TenderGroupementMembre) => contactNameById(m.contact_id) || m.name || '';

  const saveResult = async () => {
    if (!tender) return;
    setIsSavingResult(true);
    try {
      await saveTenderPatch({
        groupement_retenu_list: groupementForm.filter(m => m.role.trim() || m.contact_id),
        honoraires_retenus_montant: honorairesRetenusDraft.trim() === '' ? null : Number(honorairesRetenusDraft),
      });
    } finally {
      setIsSavingResult(false);
    }
  };
  const resultPercent = tender?.enveloppe_previsionnelle && honorairesRetenusDraft.trim() !== ''
    ? (Number(honorairesRetenusDraft) / tender.enveloppe_previsionnelle) * 100
    : null;

  const addCriterion = () => setCriteriaForm(prev => [...prev, { label: '', weight_pct: 0 }]);
  const updateCriterion = (idx: number, field: 'label' | 'weight_pct', value: string) => {
    setCriteriaForm(prev => prev.map((c, i) => i === idx ? { ...c, [field]: field === 'weight_pct' ? Number(value) || 0 : value } : c));
  };
  const removeCriterion = (idx: number) => setCriteriaForm(prev => prev.filter((_, i) => i !== idx));

  const addCompetitor = async () => {
    if (!tender || !competitorForm.name.trim()) return;
    const created = await apiFetch<TenderCompetitor>('/api/tender-competitors', {
      method: 'POST', body: JSON.stringify({ tender_id: tender.id, ...competitorForm }),
    });
    setCompetitors(prev => [...prev, created]);
    setCompetitorForm({ name: '', info: '', risk_level: 'moyen' });
  };
  const removeCompetitor = async (compId: string) => {
    await apiFetch(`/api/tender-competitors/${compId}`, { method: 'DELETE' });
    setCompetitors(prev => prev.filter(c => c.id !== compId));
  };
  const updateCompetitorRisk = async (comp: TenderCompetitor, risk_level: TenderCompetitor['risk_level']) => {
    setCompetitors(prev => prev.map(c => c.id === comp.id ? { ...c, risk_level } : c));
    await apiFetch(`/api/tender-competitors/${comp.id}`, { method: 'PUT', body: JSON.stringify({ ...comp, risk_level }) });
  };

  // ── Documents / pièces handlers ──
  const handleAnalyzeDce = async () => {
    if (!tender) return;
    setIsAnalyzingDce(true);
    setAnalyzeError(null);
    try {
      const { partner_analysis, dce_review } = await apiFetch<Pick<Tender, 'partner_analysis' | 'dce_review'>>(
        `/api/tenders/${tender.id}/analyze-dce`, { method: 'POST' },
      );
      setTender(prev => prev?.id === tender.id
        ? { ...prev, dce_review, partner_analysis: partner_analysis ?? prev.partner_analysis } : prev);
      const refreshed = await fetchJson<TenderPieceRequise[]>(`/api/tender-pieces?tender_id=${tender.id}`);
      setPieces(refreshed);
    } catch (err: any) {
      setAnalyzeError(err?.message || "Échec de l'analyse du DCE.");
    } finally {
      setIsAnalyzingDce(false);
    }
  };

  const markPieceStatus = async (piece: TenderPieceRequise, status: TenderPieceRequise['status']) => {
    setPieces(prev => prev.map(p => p.id === piece.id ? { ...p, status } : p));
    await apiFetch(`/api/tender-pieces/${piece.id}`, { method: 'PUT', body: JSON.stringify({ ...piece, status }) });
  };
  const removePiece = async (pieceId: string) => {
    await apiFetch(`/api/tender-pieces/${pieceId}`, { method: 'DELETE' });
    setPieces(prev => prev.filter(p => p.id !== pieceId));
  };
  const addManualPiece = async () => {
    if (!tender || !newPiece.label.trim()) return;
    const created = await apiFetch<TenderPieceRequise>('/api/tender-pieces', {
      method: 'POST', body: JSON.stringify({ tender_id: tender.id, section: newPiece.section, label: newPiece.label.trim(), obligatoire: true }),
    });
    setPieces(prev => [...prev, created]);
    setNewPiece({ section: 'candidature', label: '' });
  };

  // ── Partenaires handlers ──
  const addSpecialtyRow = () => setSpecialtiesForm(prev => [...prev, { specialty_name: '', contact_id: '' }]);
  const removeSpecialtyRow = (idx: number) => setSpecialtiesForm(prev => prev.filter((_, i) => i !== idx));
  const updateSpecialtyRow = (idx: number, field: 'specialty_name' | 'contact_id', value: string) => {
    setSpecialtiesForm(prev => prev.map((s, i) => i === idx ? { ...s, [field]: value } : s));
  };
  const savePartners = async () => {
    setIsSavingPartners(true);
    try { await saveTenderPatch({ mandataire_id: mandataireId || undefined, specialties_list: specialtiesForm as any, exclusivite: exclusiviteForm }); }
    finally { setIsSavingPartners(false); }
  };
  const toggleExclusivite = (value: 'totale' | 'partielle') => {
    setExclusiviteForm(prev => prev === value ? null : value);
  };

  // ── Sollicitations des bureaux d'études ──
  const addSolicitation = async () => {
    if (!tender || !newSolicitation.specialty_name.trim() || !newSolicitation.contact_id) return;
    if (solicitations.some(s => s.contact_id === newSolicitation.contact_id && specialtyKey(s.specialty_name) === specialtyKey(newSolicitation.specialty_name))) {
      setSolicitationError(t('bet_duplicate'));
      return;
    }
    setSolicitationError(null);
    try {
      const created = await apiFetch<TenderPartnerSolicitation>('/api/tender-partner-solicitations', {
        method: 'POST', body: JSON.stringify({ tender_id: tender.id, specialty_name: newSolicitation.specialty_name.trim(), contact_id: newSolicitation.contact_id }),
      });
      setSolicitations(prev => [...prev, created]);
      setNewSolicitation({ specialty_name: '', contact_id: '' });
    } catch (err: any) {
      setSolicitationError(err?.message || t('tender_detail_solicitation_add_error'));
    }
  };
  const removeSolicitation = async (solId: string) => {
    await apiFetch(`/api/tender-partner-solicitations/${solId}`, { method: 'DELETE' });
    setSolicitations(prev => prev.filter(s => s.id !== solId));
  };
  const setSolicitationStatus = async (sol: TenderPartnerSolicitation, status: TenderPartnerSolicitation['status']) => {
    setSolicitations(prev => prev.map(s => s.id === sol.id ? { ...s, status } : s));
    await apiFetch(`/api/tender-partner-solicitations/${sol.id}`, { method: 'PUT', body: JSON.stringify({ status }) });
    // Un cotraitant marqué "accepté" (partant) rejoint directement les
    // spécialités requises (onglet Partenaires) avec son contact déjà
    // renseigné — sinon l'architecte devait ressaisir à la main un
    // rattachement déjà connu de la sollicitation. Complète la spécialité
    // existante du même nom si elle n'a pas encore de contact, sinon en
    // ajoute une nouvelle ligne. Persisté directement (pas via le brouillon
    // local specialtiesForm) pour ne jamais pousser en base une ligne que
    // l'architecte est encore en train de saisir dans ce panneau.
    if (status === 'accepte' && tender) {
      const persisted = tender.specialties_list || [];
      const sameName = (s: { specialty_name: string }) => s.specialty_name.trim().toLowerCase() === sol.specialty_name.trim().toLowerCase();
      const alreadyAssigned = persisted.some(s => sameName(s) && s.contact_id === sol.contact_id);
      if (!alreadyAssigned) {
        const emptySlotIdx = persisted.findIndex(s => sameName(s) && !s.contact_id);
        const newList = emptySlotIdx >= 0
          ? persisted.map((s, i) => i === emptySlotIdx ? { ...s, contact_id: sol.contact_id } : s)
          : [...persisted, { specialty_name: sol.specialty_name, contact_id: sol.contact_id }];
        await saveTenderPatch({ specialties_list: newList as any });
        setSpecialtiesForm(prev => {
          const idx = prev.findIndex(s => sameName(s) && !s.contact_id);
          if (idx >= 0) return prev.map((s, i) => i === idx ? { ...s, contact_id: sol.contact_id } : s);
          if (prev.some(s => sameName(s) && s.contact_id === sol.contact_id)) return prev;
          return [...prev, { specialty_name: sol.specialty_name, contact_id: sol.contact_id }];
        });
      }
    }
  };
  const solicitationContact = (sol: TenderPartnerSolicitation) => contacts.find(c => c.id === sol.contact_id);
  const solicitationEmailBody = async (sol: TenderPartnerSolicitation, isRelance: boolean) => {
    if (!tender) return { subject: '', text: '' };
    const dateLimiteClause = tender.submission_deadline
      ? `, dont la date limite de remise est fixée au ${formatDeadline(tender.submission_deadline)}`
      : '';
    // Fallback text if the tenant's "tender_solicitation"/"tender_relance"
    // email template can't be fetched — exactly what this used to send
    // before templates existed.
    const fallbackSubject = `${isRelance ? 'Relance — ' : ''}Consultation ${sol.specialty_name} — ${tender.title}`;
    const fallbackText = isRelance
      ? `Bonjour,\n\nNous revenons vers vous suite à notre sollicitation concernant la mission "${sol.specialty_name}" dans le cadre de notre réponse à l'appel d'offres "${tender.title}" (${tender.client}).\n\nMerci de nous indiquer si vous êtes disponible pour nous rejoindre sur ce groupement.\n\nCordialement,`
      : `Bonjour,\n\nNous sollicitons votre structure pour une mission de "${sol.specialty_name}" dans le cadre de notre réponse à l'appel d'offres "${tender.title}" (${tender.client})${dateLimiteClause}.\n\nMerci de nous indiquer votre disponibilité pour nous rejoindre sur ce groupement.\n\nCordialement,`;
    try {
      const tpl = await fetchEmailTemplate(isRelance ? 'tender_relance' : 'tender_solicitation');
      if (!tpl) return { subject: fallbackSubject, text: fallbackText };
      const placeholderValues: Record<string, string> = {
        specialite: sol.specialty_name,
        titre_ao: tender.title,
        client_ao: tender.client,
        date_limite_clause: isRelance ? '' : dateLimiteClause,
      };
      return { subject: fillTemplate(tpl.subject, placeholderValues), text: fillTemplate(tpl.body, placeholderValues) };
    } catch (err) {
      console.error('fetchEmailTemplate(tender) failed:', err);
      return { subject: fallbackSubject, text: fallbackText };
    }
  };
  const solicitationTropLourde = tropPourUnMessage(
    poidsPieces(solicitationDce.pieces) + totalAttachmentsBytes(solicitationAttachments),
    solicitationDce.pieces.length + solicitationAttachments.length,
  );
  const solicitationBloquee = !solicitationDce.pret || solicitationTropLourde || adressesInvalides(solicitationCc).length > 0;
  /** Pièces du DCE cochées puis fichiers ajoutés à la main, sans joindre deux fois le même nom. */
  const solicitationPiecesJointes = async (): Promise<EmailAttachment[]> => {
    const dce: EmailAttachment[] = [];
    for (const piece of solicitationDce.pieces) {
      const connue = dceTelecharge.current.get(piece.id) ?? await documentToEmailAttachment(piece);
      dceTelecharge.current.set(piece.id, connue);
      dce.push(connue);
    }
    const noms = new Set(dce.map(a => a.filename));
    return [...dce, ...solicitationAttachments.filter(a => !noms.has(a.filename))];
  };
  const sendSolicitation = async (sol: TenderPartnerSolicitation, isRelance: boolean) => {
    const contact = solicitationContact(sol);
    const to = contact?.email || contact?.email_work;
    if (!to) { setSolicitationError(t('tender_detail_solicitation_no_email')); return; }
    if (solicitationBloquee) return;
    setSolicitationBusyId(sol.id);
    setSolicitationError(null);
    try {
      const { subject, text } = await solicitationEmailBody(sol, isRelance);
      const attachments = await solicitationPiecesJointes();
      if (tropPourUnMessage(totalAttachmentsBytes(attachments), attachments.length)) throw new Error(t('tender_sol_too_big'));
      await apiFetch('/api/send-email', {
        method: 'POST',
        body: JSON.stringify({
          to, cc: copieEnvoi(solicitationCc, [to]), subject, attachments,
          text: completerMessage(text, solicitationDce.pieces, solicitationDce.lien),
        }),
      });
      const updated = await apiFetch<TenderPartnerSolicitation>(`/api/tender-partner-solicitations/${sol.id}/${isRelance ? 'mark-relance' : 'mark-sent'}`, { method: 'POST' });
      setSolicitations(prev => prev.map(s => s.id === sol.id ? updated : s));
    } catch (err: any) {
      setSolicitationError(err?.message || t('tender_detail_solicitation_send_error'));
    } finally {
      setSolicitationBusyId(null);
    }
  };

  // ── Honoraires handlers (MAPA) ──
  const saveHonoraires = async () => {
    setIsSavingHonoraires(true);
    try {
      await saveTenderPatch({
        value: honorairesForm.amount,
        construction_cost: honorairesForm.construction_cost,
        complexity_rate: honorairesForm.complexity_rate,
        base_fee_percent: honorairesForm.base_fee_percent,
        miqcp_assessment: honorairesForm.miqcp_assessment,
        fee_distribution: honorairesForm.fee_distribution,
        decimal_precision: honorairesForm.decimal_precision,
        vat_rate: honorairesForm.vat_rate,
      });
    } finally {
      setIsSavingHonoraires(false);
    }
  };

  // ── Références handlers ──
  const openRefPicker = async () => {
    setIsRefPickerOpen(true);
    if (refPickerItems.length === 0) {
      const [projects, customRefs] = await Promise.all([
        fetchJson<Project[]>('/api/projects'),
        fetchJson<CustomRef[]>('/api/references/custom'),
      ]);
      setRefPickerItems([...projects.map(toRefItem), ...customRefs.map(customToRefItem)]);
    }
  };
  const addReference = async (item: RefItem) => {
    if (!tender) return;
    const created = await apiFetch<TenderReference>('/api/tender-references', {
      method: 'POST',
      body: JSON.stringify(item.source === 'project' ? { tender_id: tender.id, project_id: item.id } : { tender_id: tender.id, custom_reference_id: item.id }),
    });
    setReferences(prev => [...prev, { ...created, name: item.name, client: item.client, category: item.category, source: item.source }]);
  };
  const removeReference = async (refId: string) => {
    await apiFetch(`/api/tender-references/${refId}`, { method: 'DELETE' });
    setReferences(prev => prev.filter(r => r.id !== refId));
  };
  const toggleReferenceRequired = async (ref: TenderReference) => {
    const required = !ref.required;
    setReferences(prev => prev.map(r => r.id === ref.id ? { ...r, required } : r));
    await apiFetch(`/api/tender-references/${ref.id}`, { method: 'PUT', body: JSON.stringify({ required }) });
  };
  const selectedRefIds = new Set(references.map(r => (r.project_id || r.custom_reference_id) + ':' + (r.project_id ? 'project' : 'manual')));
  const refPickerCategories = Array.from(new Set(refPickerItems.map(item => item.category).filter(Boolean))).sort((a, b) => a.localeCompare(b));
  const refPickerPeriodCutoffYear = refPickerPeriod === 'all' ? null : new Date().getFullYear() - Number(refPickerPeriod);
  const filteredRefPickerItems = refPickerItems
    .filter(item => !selectedRefIds.has(`${item.id}:${item.source}`))
    .filter(item => !refPickerQuery.trim() || item.name.toLowerCase().includes(refPickerQuery.trim().toLowerCase()))
    .filter(item => refPickerCategory === 'all' || item.category === refPickerCategory)
    .filter(item => {
      if (refPickerPeriodCutoffYear === null) return true;
      if (!item.end_date) return false;
      return new Date(item.end_date).getFullYear() >= refPickerPeriodCutoffYear;
    })
    .sort((a, b) => {
      if (refPickerSort === 'none') return 0;
      const diff = (a.budget ?? 0) - (b.budget ?? 0);
      return refPickerSort === 'budget_asc' ? diff : -diff;
    });

  // ── Note méthodologique handlers ──
  const addMethodologyNote = async () => {
    if (!tender || !newNoteTitle.trim()) return;
    const created = await apiFetch<TenderMethodologyNote>('/api/tender-methodology-notes', {
      method: 'POST', body: JSON.stringify({ tender_id: tender.id, title: newNoteTitle.trim(), sort_order: methodologyNotes.length }),
    });
    setMethodologyNotes(prev => [...prev, created]);
    setNewNoteTitle('');
  };
  const updateMethodologyNoteContent = async (note: TenderMethodologyNote, content: string) => {
    setMethodologyNotes(prev => prev.map(n => n.id === note.id ? { ...n, content } : n));
  };
  const saveMethodologyNote = async (note: TenderMethodologyNote) => {
    await apiFetch(`/api/tender-methodology-notes/${note.id}`, { method: 'PUT', body: JSON.stringify(note) });
  };
  const removeMethodologyNote = async (noteId: string) => {
    await apiFetch(`/api/tender-methodology-notes/${noteId}`, { method: 'DELETE' });
    setMethodologyNotes(prev => prev.filter(n => n.id !== noteId));
  };
  const draftNoteWithAi = async (note: TenderMethodologyNote) => {
    if (!tender) return;
    setDraftingNoteId(note.id);
    setMethodologyError(null);
    try {
      const { content } = await apiFetch<{ content: string }>(`/api/tenders/${tender.id}/methodology/${note.id}/draft-ai`, { method: 'POST' });
      setMethodologyNotes(prev => prev.map(n => n.id === note.id ? { ...n, content, status: 'redige' } : n));
    } catch (err: any) {
      console.error(err);
      setMethodologyError(err?.message || t('tender_detail_draft_error'));
    } finally {
      setDraftingNoteId(null);
    }
  };
  const prefillMethodologySections = async () => {
    if (!tender) return;
    setPrefillingSections(true);
    setMethodologyError(null);
    try {
      const { notes } = await apiFetch<{ notes: TenderMethodologyNote[] }>(`/api/tenders/${tender.id}/methodology/prefill-sections`, { method: 'POST' });
      setMethodologyNotes(prev => [...prev, ...notes]);
    } catch (err: any) {
      console.error(err);
      setMethodologyError(err?.message || t('tender_detail_prefill_error'));
    } finally {
      setPrefillingSections(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2" style={{ borderBottomColor: 'var(--tblr-primary)' }} />
      </div>
    );
  }

  if (!tender) {
    return (
      <div className="text-center py-12">
        <h2 className="text-xl font-bold" style={{ color: 'var(--tblr-text)' }}>{t('tenders_not_found')}</h2>
        <button onClick={() => navigate('/tenders')} className="mt-4" style={{ color: 'var(--tblr-primary)' }}>
          {t('tenders_back_link')}
        </button>
      </div>
    );
  }

  const mandataireContact = contacts.find(c => c.id === tender.mandataire_id);
  const piecesFournies = pieces.filter(p => p.status === 'fournie').length;

  const orgData: OrgNode = {
    id: 'mandataire',
    name: mandataireContact ? `${mandataireContact.first_name} ${mandataireContact.last_name}` : t('tender_detail_org_no_mandataire'),
    title: t('tender_detail_org_mandataire_role'),
    department: 'Architecture',
    children: (tender.specialties_list || []).map(spec => {
      const specContact = contacts.find(c => c.id === spec.contact_id);
      return {
        id: spec.id,
        name: specContact ? `${specContact.first_name} ${specContact.last_name}` : t('tender_detail_org_unassigned'),
        title: spec.specialty_name,
        department: specContact?.category || 'Technique',
      };
    }),
  };

  const tabs: { id: TabId; label: string; count?: number }[] = [
    { id: 'apercu', label: t('tender_detail_tab_apercu') },
    { id: 'documents', label: t('tender_detail_tab_documents'), count: piecesLoaded ? pieces.length : undefined },
    { id: 'partenaires', label: t('tender_detail_tab_partenaires'), count: (tender.specialties_list || []).length || undefined },
    // Le calcul des honoraires (Assistant MIQCP + répartition entre
    // cotraitants) ne concerne que les MAPA — un concours ou une procédure
    // "Other" n'ont pas ce même cadre honoraires/complexité.
    ...(tender.type === 'MAPA' ? [{ id: 'honoraires' as TabId, label: t('tender_detail_tab_honoraires') }] : []),
    { id: 'organigramme', label: t('tender_detail_tab_organigramme') },
    { id: 'references', label: t('tender_detail_tab_references'), count: referencesLoaded ? references.length : undefined },
    { id: 'methodologie', label: t('tender_detail_tab_methodologie') },
    { id: 'reunions', label: t('tender_detail_tab_reunions'), count: meetingsCount || undefined },
  ];

  return (
    <div className="space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col gap-4">
        <button
          onClick={() => navigate('/tenders')}
          className="flex items-center gap-2 w-fit transition-colors"
          style={{ color: 'var(--tblr-muted)' }}
        >
          <IconArrowLeft size={18} />
          {t('tenders_back_link')}
        </button>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold" style={{ color: 'var(--tblr-text)' }}>{tender.title}</h1>
            <FacetFields key={'facets-' + tender.id} value={tender.project_facets || {}} row={tender}
              endpoint={`/api/tenders/${tender.id}/category`}
              change={next => setTender(prev => prev?.id === tender.id ? { ...prev, project_facets: next } : prev)} />
            <ProjectCategorySelect key={tender.id} endpoint={`/api/tenders/${tender.id}/category`}
              title={tender.title} value={tender.project_category}
              onChange={value => setTender(prev => prev?.id === tender.id ? { ...prev, project_category: value || null } : prev)} />
            <p className="flex items-center gap-2 mt-1 text-sm" style={{ color: 'var(--tblr-muted)' }}>
              <IconBuildingSkyscraper size={16} />
              {tender.client}
              {tender.ville_execution && (<><IconMapPin size={14} className="ml-2" />{tender.ville_execution}</>)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 md:justify-end">
          <TenderDceLink key={'dce-' + tender.id} tenderId={tender.id} value={tender.dce_url}
            onSaved={dce_url => setTender(prev => prev?.id === tender.id ? { ...prev, dce_url } : prev)} />
          <TenderContactMail key={'contact-' + tender.id} tender={tender} />
          <span className={cn('px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider')} style={{
            background: tender.status === 'Won' ? 'var(--tblr-success-lt)' : tender.status === 'Lost' ? 'var(--tblr-danger-lt)' : 'var(--tblr-primary-lt)',
            color: tender.status === 'Won' ? 'var(--tblr-success)' : tender.status === 'Lost' ? 'var(--tblr-danger)' : 'var(--tblr-primary)',
          }}>
            {statusLabel(tender.status)}
          </span>
          </div>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          { icon: IconUsers, label: t('tender_detail_stat_candidats'), value: String(competitors.length), sub: `${pieces.length} ${t('tender_detail_stat_pieces_dce_sub')}` },
          { icon: IconCurrencyEuro, label: t('tender_detail_stat_montant_estime'), value: formatCurrency(tender.value), sub: t('tender_detail_stat_montant_sub') },
          <DeadlineCard key={tender.id} value={tender.submission_deadline}
            onSave={submission_deadline => saveTenderPatch({ submission_deadline })} />,
          { icon: IconFileText, label: t('tender_detail_stat_pieces_a_fournir'), value: `${piecesFournies}/${pieces.length}`, sub: t('tender_detail_stat_pieces_completees') },
        ].map((stat, i) => !('label' in stat) ? stat : (
          <div key={i} className="rounded-lg p-4" style={surfaceCardStyle()}>
            <p className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{stat.label}</p>
            <p className="text-xl font-bold mt-1" style={{ color: 'var(--tblr-text)' }}>{stat.value}</p>
            {stat.sub && <p className="text-xs mt-0.5" style={{ color: 'var(--tblr-muted)' }}>{stat.sub}</p>}
          </div>
        ))}
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-1 border-b overflow-x-auto" style={{ borderColor: 'var(--tblr-border)' }}>
        {tabs.map(tabItem => (
          <button
            key={tabItem.id}
            onClick={() => setActiveTab(tabItem.id)}
            className="flex items-center gap-2 px-4 py-2 text-sm font-medium -mb-px border-b-2 transition-colors whitespace-nowrap"
            style={{
              borderColor: activeTab === tabItem.id ? 'var(--tblr-primary)' : 'transparent',
              color: activeTab === tabItem.id ? 'var(--tblr-primary)' : 'var(--tblr-muted)',
            }}
          >
            {tabItem.label}
            {tabItem.count !== undefined && (
              <span className="px-1.5 py-0.5 rounded-full text-[0.6875rem] font-bold" style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)' }}>{tabItem.count}</span>
            )}
          </button>
        ))}
      </div>

      {/* Aperçu */}
      {activeTab === 'apercu' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 space-y-6">
            <TenderDecision key={tender.id} tender={tender}
              onSaved={assessment => setTender(prev => prev?.id === tender.id ? { ...prev, bid_assessment: assessment } : prev)} />
            <div className="rounded-lg p-5 space-y-4" style={surfaceCardStyle()}>
              <div>
                <label className="block text-xs font-bold uppercase tracking-wider mb-1" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_field_description')}</label>
                <textarea
                  rows={3}
                  className="w-full px-3 py-2 rounded-lg text-sm outline-none"
                  style={inputStyle()}
                  value={descriptionDraft}
                  onChange={e => setDescriptionDraft(e.target.value)}
                  onBlur={saveDescription}
                />
              </div>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('client')}</p>
                  <p style={{ color: 'var(--tblr-text)' }}>{tender.client}</p>
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>Type</p>
                  <p style={{ color: 'var(--tblr-text)' }}>{tender.type || '—'}</p>
                </div>
                <div className="col-span-2">
                  <p className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_field_specialites')}</p>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {(tender.specialties_list || []).length > 0 ? tender.specialties_list!.map(s => (
                      <span key={s.id} className="px-2 py-0.5 rounded text-xs" style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}>{s.specialty_name}</span>
                    )) : <span className="text-xs italic" style={{ color: 'var(--tblr-muted)' }}>{t('tenders_no_specialties')}</span>}
                  </div>
                </div>
              </div>
            </div>

            {/* Visite obligatoire */}
            {tender.mandatory_visit && (
              <div className="rounded-lg p-5 flex items-center gap-3" style={surfaceCardStyle()}>
                <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0" style={{ background: 'var(--tblr-warning-lt)' }}>
                  <IconCalendar size={18} style={{ color: 'var(--tblr-warning)' }} />
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_mandatory_visit_title')}</p>
                  <p className="text-sm font-bold" style={{ color: 'var(--tblr-text)' }}>
                    {tender.visit_date ? new Date(tender.visit_date).toLocaleDateString('fr-FR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }) : t('tender_detail_mandatory_visit_no_date')}
                  </p>
                </div>
              </div>
            )}

            {/* Évaluation */}
            <div className="rounded-lg p-5 space-y-3" style={surfaceCardStyle()}>
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold" style={{ color: 'var(--tblr-text)' }}>{t('tender_detail_field_evaluation')}</h3>
                <button onClick={addCriterion} className="text-xs flex items-center gap-1 font-bold uppercase" style={{ color: 'var(--tblr-primary)' }}>
                  <IconPlus size={12} /> {t('tender_detail_add_criterion')}
                </button>
              </div>

              {/* Enveloppe prévisionnelle des honoraires */}
              <div className="space-y-1.5 pb-2 border-b" style={{ borderColor: 'var(--tblr-border)' }}>
                <label className="block text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_enveloppe_label')}</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number" min={0}
                    placeholder={t('tender_detail_enveloppe_placeholder')}
                    className="flex-1 px-3 py-1.5 rounded-lg text-sm outline-none"
                    style={inputStyle()}
                    value={enveloppeDraft}
                    onChange={e => setEnveloppeDraft(e.target.value)}
                    onBlur={saveEnveloppe}
                  />
                  {isEnterprise && (
                    <button
                      onClick={estimateEnveloppeWithAi}
                      disabled={isEstimatingEnveloppe}
                      className="flex items-center gap-1 text-[0.6875rem] font-bold uppercase px-2 py-1.5 rounded-lg disabled:opacity-60 whitespace-nowrap"
                      style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }}
                    >
                      <IconSparkles size={12} className={isEstimatingEnveloppe ? 'animate-pulse' : ''} />
                      {isEstimatingEnveloppe ? t('tender_detail_analyzing_dce') : t('tender_detail_enveloppe_search_dce')}
                    </button>
                  )}
                </div>
                {!isEnterprise && <p className="text-[0.6875rem] italic" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_enveloppe_ai_enterprise_hint')}</p>}
                {enveloppeError && (
                  <p className="text-xs flex items-center gap-1" style={{ color: 'var(--tblr-danger)' }}><IconAlertTriangle size={12} /> {enveloppeError}</p>
                )}
              </div>

              <div className="space-y-2">
                {criteriaForm.map((c, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      placeholder={t('tender_detail_criterion_label_placeholder')}
                      className="flex-1 px-3 py-1.5 rounded-lg text-sm outline-none"
                      style={inputStyle()}
                      value={c.label}
                      onChange={e => updateCriterion(idx, 'label', e.target.value)}
                    />
                    <input
                      type="number" min={0} max={100}
                      className="w-20 px-3 py-1.5 rounded-lg text-sm outline-none"
                      style={inputStyle()}
                      value={c.weight_pct}
                      onChange={e => updateCriterion(idx, 'weight_pct', e.target.value)}
                    />
                    <span className="text-xs" style={{ color: 'var(--tblr-muted)' }}>%</span>
                    <button onClick={() => removeCriterion(idx)} style={{ color: 'var(--tblr-muted)' }}><IconTrash size={16} /></button>
                  </div>
                ))}
                {criteriaForm.length === 0 && <p className="text-xs italic" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_no_criteria')}</p>}
              </div>
              <div className="flex items-center justify-between pt-2 border-t" style={{ borderColor: 'var(--tblr-border)' }}>
                <span className="text-xs" style={{ color: criteriaTotal === 100 || criteriaForm.length === 0 ? 'var(--tblr-muted)' : 'var(--tblr-warning)' }}>
                  {t('tender_detail_criteria_total', { total: criteriaTotal })}
                </span>
                <button onClick={saveCriteria} disabled={isSavingApercu} className="text-xs font-bold uppercase px-3 py-1.5 rounded-lg" style={{ background: 'var(--tblr-primary)', color: '#fff' }}>{t('save')}</button>
              </div>
            </div>

            {/* Analyse concurrentielle */}
            <div className="rounded-lg p-5 space-y-3" style={surfaceCardStyle()}>
              <h3 className="text-sm font-bold" style={{ color: 'var(--tblr-text)' }}>{t('tender_detail_competitive_analysis')}</h3>
              <div className="space-y-2">
                {competitors.map(comp => (
                  <div key={comp.id} className="flex items-center justify-between gap-2 p-2 rounded-lg" style={{ border: '1px solid var(--tblr-border)' }}>
                    <div className="min-w-0">
                      <p className="text-sm font-medium truncate" style={{ color: 'var(--tblr-text)' }}>{comp.name}</p>
                      {comp.info && <p className="text-xs truncate" style={{ color: 'var(--tblr-muted)' }}>{comp.info}</p>}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <select
                        value={comp.risk_level}
                        onChange={e => updateCompetitorRisk(comp, e.target.value as TenderCompetitor['risk_level'])}
                        className="text-[0.6875rem] font-bold uppercase px-2 py-1 rounded-full outline-none"
                        style={{ background: RISK_COLORS[comp.risk_level].bg, color: RISK_COLORS[comp.risk_level].color, border: 'none' }}
                      >
                        <option value="faible">{t('tender_detail_risk_faible')}</option>
                        <option value="moyen">{t('tender_detail_risk_moyen')}</option>
                        <option value="eleve">{t('tender_detail_risk_eleve')}</option>
                      </select>
                      <button onClick={() => removeCompetitor(comp.id)} style={{ color: 'var(--tblr-muted)' }}><IconTrash size={14} /></button>
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex items-center gap-2 pt-2 border-t" style={{ borderColor: 'var(--tblr-border)' }}>
                <input
                  placeholder={t('tender_detail_competitor_name_placeholder')}
                  className="flex-1 px-3 py-1.5 rounded-lg text-sm outline-none"
                  style={inputStyle()}
                  value={competitorForm.name}
                  onChange={e => setCompetitorForm(prev => ({ ...prev, name: e.target.value }))}
                />
                <input
                  placeholder={t('tender_detail_competitor_info_placeholder')}
                  className="flex-1 px-3 py-1.5 rounded-lg text-sm outline-none"
                  style={inputStyle()}
                  value={competitorForm.info}
                  onChange={e => setCompetitorForm(prev => ({ ...prev, info: e.target.value }))}
                />
                <button onClick={addCompetitor} className="p-1.5 rounded-lg" style={{ background: 'var(--tblr-primary)', color: '#fff' }}><IconPlus size={16} /></button>
              </div>

              {/* Candidatures similaires — autres affaires du cabinet, même type de procédure ou même spécialité, dont le groupement retenu est connu */}
              {similarTenders.length > 0 && (
                <div className="space-y-2 pt-3 border-t" style={{ borderColor: 'var(--tblr-border)' }}>
                  <p className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_similar_tenders_title')}</p>
                  {similarTenders.map(st => (
                    <div key={st.id} className="flex items-center justify-between gap-2 p-2 rounded-lg" style={{ border: '1px solid var(--tblr-border)' }}>
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate" style={{ color: 'var(--tblr-text)' }}>{st.title}</p>
                        <p className="text-xs truncate" style={{ color: 'var(--tblr-muted)' }}>{st.client}</p>
                      </div>
                      <div className="text-right shrink-0">
                        {st.groupement_retenu_list.map((m, i) => (
                          <p key={i} className="text-xs font-bold truncate" style={{ color: 'var(--tblr-primary)' }}>
                            {groupementMemberLabel(m)}{m.role ? ` — ${m.role}` : ''}
                          </p>
                        ))}
                        {st.honoraires_retenus_montant != null && <p className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>{formatCurrency(st.honoraires_retenus_montant)}</p>}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Site du chantier : carte, distance depuis l'agence et isochrones */}
            <div className="rounded-lg p-5 space-y-3" style={surfaceCardStyle()}>
              <h3 className="text-sm font-bold" style={{ color: 'var(--tblr-text)' }}>{t('tender_site_title')}</h3>
              <TenderSiteMap
                address={tender.adresse_terrain}
                lat={tender.site_lat}
                lon={tender.site_lon}
                agencyAddress={agencySettings?.address}
                suggestedAddress={usableSiteAddress(tender.ville_execution) || usableSiteAddress(sourceMatch?.ville_execution)}
                onSiteChange={async site => { await saveTenderPatch({ adresse_terrain: site.address || null, site_lat: site.lat, site_lon: site.lon }); }}
              />
            </div>

            {/* Correspondance */}
            <div className="rounded-lg p-5" style={surfaceCardStyle()}>
              <h3 className="text-sm font-bold mb-4" style={{ color: 'var(--tblr-text)' }}>{t('correspondence_title')}</h3>
              <CorrespondenceTab localType="tender" localId={tender.id} contactEmail={mandataireContact?.email} />
            </div>
          </div>

          {/* Annonce d'origine — même panneau de détail que "Annonces surveillées" (src/components/tenderRss/MatchDetailContent.tsx), pour un appel d'offres créé depuis la veille RSS/BOAMP/TED. */}
          {sourceMatch && (
            <div className="rounded-lg p-5 space-y-3 h-fit" style={surfaceCardStyle()}>
              <h3 className="text-sm font-bold" style={{ color: 'var(--tblr-text)' }}>{t('tender_detail_source_match_title')}</h3>
              <MatchDetailContent match={sourceMatch} t={t} />
            </div>
          )}

          {/* Résultat de la consultation */}
          <div className="rounded-lg p-5 space-y-3 h-fit" style={surfaceCardStyle()}>
            <h3 className="text-sm font-bold" style={{ color: 'var(--tblr-text)' }}>{t('tender_detail_result_title')}</h3>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_result_groupement_label')}</label>
                <button onClick={addGroupementRow} className="text-[0.6875rem] flex items-center gap-1 font-bold uppercase" style={{ color: 'var(--tblr-primary)' }}>
                  <IconPlus size={12} /> {t('tender_detail_result_groupement_add')}
                </button>
              </div>
              <div className="space-y-2">
                {groupementForm.map((m, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <input
                      placeholder={t('tender_detail_result_groupement_role_placeholder')}
                      className="w-28 shrink-0 px-3 py-1.5 rounded-lg text-sm outline-none"
                      style={inputStyle()}
                      value={m.role}
                      onChange={e => updateGroupementRow(idx, 'role', e.target.value)}
                    />
                    <ContactAutocomplete
                      className="flex-1"
                      contacts={contacts}
                      value={m.contact_id || ''}
                      onChange={val => updateGroupementRow(idx, 'contact_id', val)}
                      onAddNew={() => { setContactModalCategory(CONTACT_CATEGORY_COTRAITANT); setIsContactModalOpen(true); }}
                    />
                    <button onClick={() => removeGroupementRow(idx)} style={{ color: 'var(--tblr-muted)' }}><IconTrash size={16} /></button>
                  </div>
                ))}
                {groupementForm.length === 0 && <p className="text-xs italic" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_result_groupement_empty')}</p>}
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold uppercase tracking-wider mb-1" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_result_honoraires_label')}</label>
              <input
                type="number" min={0}
                placeholder={t('tender_detail_result_honoraires_placeholder')}
                className="w-full px-3 py-1.5 rounded-lg text-sm outline-none"
                style={inputStyle()}
                value={honorairesRetenusDraft}
                onChange={e => setHonorairesRetenusDraft(e.target.value)}
              />
            </div>
            <div className="flex items-center justify-between pt-2 border-t" style={{ borderColor: 'var(--tblr-border)' }}>
              <span className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_result_percent_label')}</span>
              <span className="text-sm font-bold" style={{ color: 'var(--tblr-text)' }}>
                {resultPercent !== null ? `${resultPercent.toFixed(1)} %` : '—'}
              </span>
            </div>
            {resultPercent === null && !tender.enveloppe_previsionnelle && (
              <p className="text-[0.6875rem] italic" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_result_percent_hint')}</p>
            )}
            <button onClick={saveResult} disabled={isSavingResult} className="w-full text-xs font-bold uppercase px-3 py-1.5 rounded-lg" style={{ background: 'var(--tblr-primary)', color: '#fff' }}>{isSavingResult ? t('saving') : t('save')}</button>
            <button onClick={() => setShowRejection(v => !v)} className="btn btn-secondary w-full text-xs">{t('rejection_open')}</button>
          </div>

          {/* Notes de suivi */}
          <ActivityNotes key={tender.id} tenderId={tender.id} />
          <BidCosts key={"cost-" + tender.id} tender={tender} saved={bid_costs => setTender(prev => prev?.id === tender.id ? { ...prev, bid_costs } : prev)} />
        </div>
      )}

      {(showRejection || tender.resultat_consultation) && (
        <section className="rounded-lg p-5 space-y-3" style={surfaceCardStyle()} aria-label={t('rejection_title')}>
          <h3 className="text-sm font-bold" style={{ color: 'var(--tblr-text)' }}>{t('rejection_title')}</h3>
          <RejectionLetterAnalysis
            key={tender.resultat_consultation?.letter?.letterDate ?? 'nouveau'}
            tender={tender as any}
            onSaved={r => setTender(prev => prev ? { ...prev, status: r.status as any, resultat_consultation: r.resultat_consultation } : prev)}
          />
        </section>
      )}

      {/* Documents */}
      {activeTab === 'documents' && (
        <div className="space-y-6">
          <div className="rounded-lg p-5" style={surfaceCardStyle()}>
            <ResourceAttachments resourceType="tenders" resourceId={tender.id} category="DCE" />
          </div>

          <div className="rounded-lg p-5 space-y-3" style={surfaceCardStyle()}>
            <div className="flex items-center justify-between flex-wrap gap-3">
              <h3 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--tblr-text)' }}>
                <IconFileText size={18} /> {t('tender_detail_pieces_title')}
              </h3>
              {isEnterprise ? (
                <button
                  onClick={handleAnalyzeDce}
                  disabled={isAnalyzingDce}
                  className="flex items-center gap-2 text-xs font-bold uppercase px-3 py-1.5 rounded-lg disabled:opacity-60"
                  style={{ background: 'var(--tblr-primary)', color: '#fff' }}
                >
                  <IconSparkles size={14} className={isAnalyzingDce ? 'animate-pulse' : ''} />
                  {isAnalyzingDce ? t('tender_detail_analyzing_dce') : t('tender_detail_analyze_dce')}
                </button>
              ) : null}
            </div>
            {!isEnterprise && <EnterpriseLockBanner label={t('tender_detail_ai_enterprise_only')} />}
            {analyzeError && (
              <p className="text-xs flex items-center gap-1" style={{ color: 'var(--tblr-danger)' }}><IconAlertTriangle size={12} /> {analyzeError}</p>
            )}

            {tender.dce_review && <DceReviewPanel key={tender.dce_review.analyzedAt} review={tender.dce_review} />}

            {(['candidature', 'offre_technique', 'offre_financiere'] as const).map(section => {
              const sectionPieces = pieces.filter(p => p.section === section);
              if (sectionPieces.length === 0) return null;
              return (
                <div key={section} className="space-y-2">
                  <p className="text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{SECTION_LABELS[section]}</p>
                  {sectionPieces.map(piece => (
                    <div key={piece.id} className="flex items-center justify-between gap-3 p-2.5 rounded-lg" style={{ border: '1px solid var(--tblr-border)' }}>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm" style={{ color: 'var(--tblr-text)' }}>{piece.label}</span>
                          {piece.quantity_required && <span className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>({piece.quantity_required} {t('tender_detail_required_count_suffix')})</span>}
                          {piece.status === 'detectee_ia' && (
                            <span className="text-[0.6875rem] font-bold uppercase px-1.5 py-0.5 rounded-full" style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }}>{t('tender_detail_detected_ia')}</span>
                          )}
                        </div>
                        {piece.source_hint && <p className="text-[0.6875rem] mt-0.5" style={{ color: 'var(--tblr-muted)' }}>{piece.source_hint}</p>}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => markPieceStatus(piece, piece.status === 'fournie' ? 'a_fournir' : 'fournie')}
                          className="flex items-center gap-1 text-[0.6875rem] font-bold uppercase px-2 py-1 rounded-full"
                          style={piece.status === 'fournie'
                            ? { background: 'var(--tblr-success-lt)', color: 'var(--tblr-success)' }
                            : { background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)' }}
                        >
                          <IconCheck size={12} /> {piece.status === 'fournie' ? t('tender_detail_piece_fournie') : t('tender_detail_piece_mark_fournie')}
                        </button>
                        <button onClick={() => removePiece(piece.id)} style={{ color: 'var(--tblr-muted)' }}><IconTrash size={14} /></button>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })}
            {pieces.length === 0 && <p className="text-xs italic" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_no_pieces')}</p>}

            <div className="flex items-center gap-2 pt-2 border-t" style={{ borderColor: 'var(--tblr-border)' }}>
              <select
                value={newPiece.section}
                onChange={e => setNewPiece(prev => ({ ...prev, section: e.target.value as TenderPieceRequise['section'] }))}
                className="px-2 py-1.5 rounded-lg text-sm outline-none"
                style={inputStyle()}
              >
                <option value="candidature">{SECTION_LABELS.candidature}</option>
                <option value="offre_technique">{SECTION_LABELS.offre_technique}</option>
                <option value="offre_financiere">{SECTION_LABELS.offre_financiere}</option>
              </select>
              <input
                placeholder={t('tender_detail_add_piece_placeholder')}
                className="flex-1 px-3 py-1.5 rounded-lg text-sm outline-none"
                style={inputStyle()}
                value={newPiece.label}
                onChange={e => setNewPiece(prev => ({ ...prev, label: e.target.value }))}
              />
              <button onClick={addManualPiece} className="p-1.5 rounded-lg" style={{ background: 'var(--tblr-primary)', color: '#fff' }}><IconPlus size={16} /></button>
            </div>
          </div>
        </div>
      )}

      {/* Partenaires */}
      {activeTab === 'partenaires' && (
        <div className="space-y-6">
        <div className="rounded-lg p-5 space-y-4" style={surfaceCardStyle()}>
          {tender.partner_analysis ? (
            <section className="rounded-lg p-3 space-y-2 text-sm" style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)' }}>
              <h3 className="flex items-center gap-1 font-bold">
                <IconSparkles size={15} /> {t('tender_partner_analysis')}
              </h3>
              {tender.partner_analysis.specialties.length ? (
                <ul className="flex flex-wrap gap-2">
                  {tender.partner_analysis.specialties.map(name => (
                    <li key={name} className="rounded px-2 py-1 text-xs break-words max-w-full" style={{ border: '1px solid var(--tblr-border)' }}>{name}</li>
                  ))}
                </ul>
              ) : <p>{t('tender_partner_empty')}</p>}
              <p>{t(`tender_partner_exclusivity_${tender.partner_analysis.exclusivity}`)}</p>
              {tender.partner_analysis.excerpt && (
                <blockquote className="border-l-2 pl-3 text-xs break-words" style={{ borderColor: 'var(--tblr-primary)' }}>
                  « {tender.partner_analysis.excerpt} »
                </blockquote>
              )}
            </section>
          ) : isEnterprise && (
            <button type="button" className="text-sm flex items-center gap-1 text-left" style={{ color: 'var(--tblr-primary)' }} onClick={() => setActiveTab('documents')}>
              <IconSparkles size={15} /> {t('tender_partner_prompt')}
            </button>
          )}
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider mb-1" style={{ color: 'var(--tblr-muted)' }}>{t('tenders_representative_label')}</label>
            <ContactAutocomplete
              contacts={contacts}
              value={mandataireId}
              onChange={setMandataireId}
              onAddNew={() => { setContactModalCategory(CONTACT_CATEGORY_CLIENT); setIsContactModalOpen(true); }}
            />
          </div>
          <div>
            <label className="block text-xs font-bold uppercase tracking-wider mb-2" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_exclusivite_label')}</label>
            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--tblr-text)' }}>
                <input type="checkbox" checked={exclusiviteForm === 'totale'} onChange={() => toggleExclusivite('totale')} />
                {t('tender_detail_exclusivite_totale')}
              </label>
              <label className="flex items-center gap-2 text-sm" style={{ color: 'var(--tblr-text)' }}>
                <input type="checkbox" checked={exclusiviteForm === 'partielle'} onChange={() => toggleExclusivite('partielle')} />
                {t('tender_detail_exclusivite_partielle')}
              </label>
            </div>
          </div>
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="block text-xs font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('tenders_required_specialties_label')}</label>
              <button onClick={addSpecialtyRow} className="text-[0.6875rem] flex items-center gap-1 font-bold uppercase" style={{ color: 'var(--tblr-primary)' }}>
                <IconPlus size={12} /> {t('tenders_add_specialty_btn')}
              </button>
            </div>
            <div className="space-y-2">
              {specialtiesForm.map((spec, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input
                    placeholder={t('tenders_specialty_placeholder')}
                    className="flex-1 px-3 py-1.5 rounded-lg text-sm outline-none"
                    style={inputStyle()}
                    value={spec.specialty_name}
                    onChange={e => updateSpecialtyRow(idx, 'specialty_name', e.target.value)}
                  />
                  <ContactAutocomplete
                    className="flex-1"
                    contacts={contacts}
                    value={spec.contact_id || ''}
                    onChange={val => updateSpecialtyRow(idx, 'contact_id', val)}
                    onAddNew={() => { setContactModalCategory(CONTACT_CATEGORY_COTRAITANT); setIsContactModalOpen(true); }}
                  />
                  <button onClick={() => removeSpecialtyRow(idx)} style={{ color: 'var(--tblr-muted)' }}><IconTrash size={16} /></button>
                </div>
              ))}
              {specialtiesForm.length === 0 && <p className="text-xs italic" style={{ color: 'var(--tblr-muted)' }}>{t('tenders_no_specialties_yet')}</p>}
            </div>
          </div>
          <button onClick={savePartners} disabled={isSavingPartners} className="text-xs font-bold uppercase px-4 py-2 rounded-lg" style={{ background: 'var(--tblr-primary)', color: '#fff' }}>{t('save')}</button>
        </div>

        <TenderPartnerGuide key={tender.id} tender={tender} contacts={contacts} members={specialtiesForm}
          solicitations={solicitations} manual={exclusiviteForm} onPick={(specialty_name, contact_id) => {
            setNewSolicitation({ specialty_name, contact_id });
            setSolicitationError(null);
            document.getElementById('partner-request-specialty')?.focus();
          }} />

        {/* Suivi des sollicitations des bureaux d'études */}
        <div className="rounded-lg p-5 space-y-4" style={surfaceCardStyle()}>
          <h3 className="text-sm font-bold" style={{ color: 'var(--tblr-text)' }}>{t('tender_detail_solicitations_title')}</h3>
          <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_solicitations_hint')}</p>

          <TenderSolicitationPieces key={'pieces-' + tender.id} tenderId={tender.id} dceUrl={tender.dce_url} onChange={setSolicitationDce} />

          <div>
            <label className="block text-xs font-bold uppercase tracking-wider mb-1" style={{ color: 'var(--tblr-muted)' }}>{t('tender_sol_other_files')}</label>
            <EmailAttachmentsField
              attachments={solicitationAttachments}
              onChange={setSolicitationAttachments}
              documentsQuery={{ resource_type: 'tenders', resource_id: tender.id }}
            />
          </div>
          {solicitationTropLourde && (
            <p role="alert" className="text-xs flex items-center gap-1" style={{ color: 'var(--tblr-danger)' }}><IconAlertTriangle size={12} /> {t('tender_sol_too_big')}</p>
          )}

          <CopieCcField value={solicitationCc} onChange={setSolicitationCc} disabled={solicitationBusyId !== null} aide={t('tender_sol_cc_hint')} />

          <div className="flex items-center gap-2 flex-wrap">
            <input
              placeholder={t('tenders_specialty_placeholder')}
              className="flex-1 min-w-[10rem] px-3 py-1.5 rounded-lg text-sm outline-none"
              style={inputStyle()}
              id="partner-request-specialty"
              value={newSolicitation.specialty_name}
              onChange={e => setNewSolicitation(prev => ({ ...prev, specialty_name: e.target.value }))}
            />
            <ContactAutocomplete
              className="flex-1 min-w-[12rem]"
              contacts={contacts}
              value={newSolicitation.contact_id}
              onChange={val => setNewSolicitation(prev => ({ ...prev, contact_id: val }))}
              onAddNew={() => { setContactModalCategory(CONTACT_CATEGORY_COTRAITANT); setIsContactModalOpen(true); }}
            />
            <button onClick={addSolicitation} className="flex items-center gap-1 text-xs font-bold uppercase px-3 py-1.5 rounded-lg" style={{ background: 'var(--tblr-primary)', color: '#fff' }}>
              <IconPlus size={14} /> {t('tender_detail_solicitations_add')}
            </button>
          </div>
          {solicitationError && (
            <p className="text-xs flex items-center gap-1" style={{ color: 'var(--tblr-danger)' }}><IconAlertTriangle size={12} /> {solicitationError}</p>
          )}

          <div className="space-y-2">
            {solicitations.map(sol => {
              const contact = solicitationContact(sol);
              const contactName = contact ? `${contact.first_name} ${contact.last_name}${contact.company_name ? ` (${contact.company_name})` : ''}` : '—';
              const isBusy = solicitationBusyId === sol.id;
              return (
                <div key={sol.id} className="flex items-center justify-between gap-3 p-2.5 rounded-lg flex-wrap" style={{ border: '1px solid var(--tblr-border)' }}>
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate" style={{ color: 'var(--tblr-text)' }}>{sol.specialty_name}</p>
                    <p className="text-xs truncate" style={{ color: 'var(--tblr-muted)' }}>{contactName}</p>
                    <PartnerDeclaration solicitation={sol} rule={exclusiviteForm ?? tender.partner_analysis?.exclusivity ?? null}
                      onSaved={other_team => setSolicitations(prev => prev.map(item => item.id === sol.id ? { ...item, other_team } : item))} />
                    {sol.sent_at && (
                      <p className="text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>
                        {t('tender_detail_solicitation_sent_on', { date: new Date(sol.sent_at).toLocaleDateString('fr-FR') })}
                        {sol.relance_count > 0 && ` · ${t('tender_detail_solicitation_relance_count', { count: sol.relance_count })}`}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    <select
                      value={sol.status}
                      onChange={e => setSolicitationStatus(sol, e.target.value as TenderPartnerSolicitation['status'])}
                      className="text-[0.6875rem] font-bold uppercase px-2 py-1 rounded-full outline-none"
                      style={
                        sol.status === 'accepte' ? { background: 'var(--tblr-success-lt)', color: 'var(--tblr-success)', border: 'none' }
                        : sol.status === 'decline' ? { background: 'var(--tblr-danger-lt)', color: 'var(--tblr-danger)', border: 'none' }
                        : { background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', border: 'none' }
                      }
                    >
                      <option value="a_solliciter">{t('tender_detail_solicitation_status_a_solliciter')}</option>
                      <option value="sollicite">{t('tender_detail_solicitation_status_sollicite')}</option>
                      <option value="relance">{t('tender_detail_solicitation_status_relance')}</option>
                      <option value="accepte">{t('tender_detail_solicitation_status_accepte')}</option>
                      <option value="decline">{t('tender_detail_solicitation_status_decline')}</option>
                    </select>
                    <button
                      onClick={() => sendSolicitation(sol, sol.status !== 'a_solliciter')}
                      disabled={solicitationBusyId !== null || solicitationBloquee}
                      className="flex items-center gap-1 text-[0.6875rem] font-bold uppercase px-2 py-1 rounded-lg disabled:opacity-60"
                      style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }}
                    >
                      <IconMail size={12} /> {isBusy ? t('tender_detail_solicitation_sending') : (sol.status === 'a_solliciter' ? t('tender_detail_solicitation_send') : t('tender_detail_solicitation_relance'))}
                    </button>
                    <button onClick={() => removeSolicitation(sol.id)} style={{ color: 'var(--tblr-muted)' }}><IconTrash size={14} /></button>
                  </div>
                </div>
              );
            })}
            {solicitations.length === 0 && <p className="text-xs italic" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_solicitations_empty')}</p>}
          </div>
        </div>
        </div>
      )}

      {/* Honoraires (MAPA uniquement) — calcul identique à une proposition */}
      {activeTab === 'honoraires' && tender.type === 'MAPA' && (
        <div className="rounded-lg p-5" style={surfaceCardStyle()}>
          <HonorairesSection
            doc={honorairesForm}
            onChange={patch => setHonorairesForm(prev => ({ ...prev, ...patch }))}
            contacts={contacts}
            onContactCreated={contact => setContacts(prev => [...prev, contact])}
            milestones={tenderMilestones}
            onMilestonesChange={setTenderMilestones}
            milestoneEntityField="tender_id"
            filenameLabel={tender.title}
            showCotraitantsTable={false}
          />
          <div className="pt-4">
            <button onClick={saveHonoraires} disabled={isSavingHonoraires} className="text-xs font-bold uppercase px-4 py-2 rounded-lg" style={{ background: 'var(--tblr-primary)', color: '#fff' }}>{isSavingHonoraires ? t('saving') : t('save')}</button>
          </div>
        </div>
      )}

      {/* Organigramme */}
      {activeTab === 'organigramme' && (
        <div className="rounded-2xl p-8 overflow-hidden" style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)' }}>
          <OrgChart data={orgData} />
        </div>
      )}

      {/* Références */}
      {activeTab === 'references' && (
        <div className="rounded-lg p-5 space-y-4" style={surfaceCardStyle()}>
          <div className="flex items-center justify-between flex-wrap gap-3">
            <p className="text-sm" style={{ color: 'var(--tblr-text)' }}>
              {t('tender_detail_references_stat', { selected: references.length, required: references.filter(r => r.required).length })}
            </p>
            <button onClick={openRefPicker} className="flex items-center gap-2 text-xs font-bold uppercase px-3 py-1.5 rounded-lg" style={{ background: 'var(--tblr-primary)', color: '#fff' }}>
              <IconPlus size={14} /> {t('tender_detail_add_reference')}
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {references.map(ref => (
              <div key={ref.id} className="p-3 rounded-lg" style={{ border: ref.required ? '1px solid var(--tblr-primary)' : '1px solid var(--tblr-border)' }}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate" style={{ color: 'var(--tblr-text)' }}>{ref.name}</p>
                    <p className="text-xs truncate" style={{ color: 'var(--tblr-muted)' }}>{ref.client}{ref.category ? ` · ${ref.category}` : ''}</p>
                  </div>
                  <button onClick={() => removeReference(ref.id)} style={{ color: 'var(--tblr-muted)' }}><IconTrash size={14} /></button>
                </div>
                <label className="flex items-center gap-2 mt-2 text-xs" style={{ color: 'var(--tblr-muted)' }}>
                  <input type="checkbox" checked={ref.required} onChange={() => toggleReferenceRequired(ref)} />
                  {t('tender_detail_reference_required_label')}
                </label>
              </div>
            ))}
            {references.length === 0 && <p className="text-xs italic col-span-2" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_no_references')}</p>}
          </div>
        </div>
      )}

      {/* Réunions liées (visite de site, réunion de groupement...) */}
      {activeTab === 'reunions' && (
        <div className="rounded-xl border p-4" style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface)' }}>
          <LinkedMeetings kind="tender" parentId={tender.id} onCount={setMeetingsCount} />
        </div>
      )}

      {/* Note méthodologique */}
      {activeTab === 'methodologie' && (
        <div className="space-y-4">
          {!isEnterprise && <EnterpriseLockBanner label={t('tender_detail_ai_enterprise_only')} />}
          {isEnterprise && (
            <section className="rounded-lg p-4 text-sm" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
              <div className="flex items-center justify-between gap-3">
                <h3 className="flex items-center gap-2 font-semibold"><IconSparkles size={16} />{t('tender_summary')}</h3>
                <button disabled={summarizing} className="text-xs font-medium disabled:opacity-60" style={{ color: 'var(--tblr-primary)' }}
                  onClick={() => loadSummary(tender.id, !!tender.consultation_summary)}>
                  {t(summarizing ? 'tender_summarizing' : tender.consultation_summary ? 'tender_refresh_summary' : 'tender_retry')}
                </button>
              </div>
              {tender.consultation_summary && <p className="mt-2 leading-relaxed">{tender.consultation_summary}</p>}
              {summaryError && <p role="alert" className="mt-2" style={{ color: 'var(--tblr-danger)' }}>{summaryError}</p>}
            </section>
          )}
          {methodologyError && (
            <div className="flex items-center gap-2 p-3 rounded-lg text-sm" style={{ background: 'var(--tblr-danger-lt)', color: 'var(--tblr-danger)' }}>
              <IconAlertTriangle size={16} /> {methodologyError}
            </div>
          )}
          {isEnterprise && (
            <div className="flex justify-end">
              <button
                onClick={prefillMethodologySections}
                disabled={prefillingSections}
                className="flex items-center gap-1.5 text-xs font-bold uppercase px-3 py-1.5 rounded-lg disabled:opacity-60"
                style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }}
              >
                <IconSparkles size={14} /> {prefillingSections ? t('tender_detail_prefilling') : t('tender_detail_prefill_sections')}
              </button>
            </div>
          )}
          {methodologyNotes.map(note => (
            <div key={note.id} className="rounded-lg p-5 space-y-3" style={surfaceCardStyle()}>
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-bold" style={{ color: 'var(--tblr-text)' }}>{note.title}</h3>
                <div className="flex items-center gap-2">
                  <span className="text-[0.6875rem] font-bold uppercase px-1.5 py-0.5 rounded-full" style={note.status === 'redige'
                    ? { background: 'var(--tblr-success-lt)', color: 'var(--tblr-success)' }
                    : { background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)' }}>
                    {note.status === 'redige' ? t('tender_detail_note_redige') : t('tender_detail_note_a_rediger')}
                  </span>
                  {isEnterprise && (
                    <button
                      onClick={() => draftNoteWithAi(note)}
                      disabled={draftingNoteId === note.id}
                      title={t('tender_detail_draft_with_ai_hint') as string}
                      className="flex items-center gap-1 text-[0.6875rem] font-bold uppercase px-2 py-1 rounded-lg disabled:opacity-60"
                      style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }}
                    >
                      <IconWand size={12} /> {draftingNoteId === note.id ? t('tender_detail_drafting') : t('tender_detail_draft_with_ai')}
                    </button>
                  )}
                  <button onClick={() => removeMethodologyNote(note.id)} style={{ color: 'var(--tblr-muted)' }}><IconTrash size={14} /></button>
                </div>
              </div>
              <textarea
                rows={5}
                className="w-full px-3 py-2 rounded-lg text-sm outline-none"
                style={inputStyle()}
                value={note.content}
                onChange={e => updateMethodologyNoteContent(note, e.target.value)}
                onBlur={() => saveMethodologyNote(note)}
              />
            </div>
          ))}
          <div className="rounded-lg p-4 flex items-center gap-2" style={surfaceCardStyle()}>
            <input
              placeholder={t('tender_detail_add_note_section_placeholder')}
              className="flex-1 px-3 py-1.5 rounded-lg text-sm outline-none"
              style={inputStyle()}
              value={newNoteTitle}
              onChange={e => setNewNoteTitle(e.target.value)}
            />
            <button onClick={addMethodologyNote} className="p-1.5 rounded-lg" style={{ background: 'var(--tblr-primary)', color: '#fff' }}><IconPlus size={16} /></button>
          </div>
        </div>
      )}

      {/* Sélecteur de références */}
      {isRefPickerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="rounded-lg shadow-xl w-full max-w-xl max-h-[85dvh] flex flex-col overflow-hidden" style={surfaceCardStyle()}>
            <div className="p-4 flex items-center justify-between" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
              <h3 className="text-sm font-bold" style={{ color: 'var(--tblr-text)' }}>{t('tender_detail_add_reference')}</h3>
              <button onClick={() => setIsRefPickerOpen(false)} style={{ color: 'var(--tblr-muted)' }}><IconX size={18} /></button>
            </div>
            <div className="p-4 space-y-3" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
              <div className="relative">
                <IconSearch className="absolute left-3 top-1/2 -translate-y-1/2" size={16} style={{ color: 'var(--tblr-muted)' }} />
                <input
                  placeholder={t('tender_detail_reference_search_placeholder')}
                  className="w-full pl-9 pr-3 py-2 rounded-lg text-sm outline-none"
                  style={inputStyle()}
                  value={refPickerQuery}
                  onChange={e => setRefPickerQuery(e.target.value)}
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {(['all', '3', '5', '10'] as const).map(period => (
                  <button
                    key={period}
                    onClick={() => setRefPickerPeriod(period)}
                    className="text-xs font-medium px-2.5 py-1 rounded-full"
                    style={refPickerPeriod === period
                      ? { background: 'var(--tblr-primary)', color: '#fff' }
                      : { background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', border: '1px solid var(--tblr-border)' }}
                  >
                    {t(period === 'all' ? 'tender_detail_reference_filter_period_all' : `tender_detail_reference_filter_period_${period}`)}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <select
                  className="flex-1 min-w-[10rem] px-3 py-1.5 rounded-lg text-xs outline-none"
                  style={inputStyle()}
                  value={refPickerCategory}
                  onChange={e => setRefPickerCategory(e.target.value)}
                >
                  <option value="all">{t('tender_detail_reference_filter_category_all')}</option>
                  {refPickerCategories.map(cat => <option key={cat} value={cat}>{cat}</option>)}
                </select>
                <select
                  className="flex-1 min-w-[10rem] px-3 py-1.5 rounded-lg text-xs outline-none"
                  style={inputStyle()}
                  value={refPickerSort}
                  onChange={e => setRefPickerSort(e.target.value as typeof refPickerSort)}
                >
                  <option value="none">{t('tender_detail_reference_filter_sort_none')}</option>
                  <option value="budget_desc">{t('tender_detail_reference_filter_sort_budget_desc')}</option>
                  <option value="budget_asc">{t('tender_detail_reference_filter_sort_budget_asc')}</option>
                </select>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-2">
              {filteredRefPickerItems.map(item => (
                <button
                  key={`${item.source}:${item.id}`}
                  onClick={() => { addReference(item); }}
                  className="w-full flex items-center justify-between gap-2 p-2.5 rounded-lg text-left"
                  style={{ border: '1px solid var(--tblr-border)' }}
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate" style={{ color: 'var(--tblr-text)' }}>{item.name}</p>
                    <p className="text-xs truncate" style={{ color: 'var(--tblr-muted)' }}>{item.client}{item.category ? ` · ${item.category}` : ''}</p>
                    <p className="text-xs truncate" style={{ color: 'var(--tblr-muted)' }}>
                      {item.end_date
                        ? t('tender_detail_reference_delivery_date', { date: new Date(item.end_date).toLocaleDateString('fr-FR') })
                        : t('tender_detail_reference_delivery_date_unknown')}
                      {item.budget ? ` · ${formatCurrency(item.budget)}` : ''}
                    </p>
                  </div>
                  <IconPlus size={16} style={{ color: 'var(--tblr-primary)' }} />
                </button>
              ))}
              {filteredRefPickerItems.length === 0 && <p className="text-xs italic text-center py-6" style={{ color: 'var(--tblr-muted)' }}>{t('tender_detail_no_search_results')}</p>}
            </div>
          </div>
        </div>
      )}

      <ContactModal
        isOpen={isContactModalOpen}
        initialCategory={contactModalCategory}
        onClose={() => setIsContactModalOpen(false)}
        onSuccess={() => {
          fetchJson<Contact[]>('/api/contacts').then(setContacts).catch(console.error);
        }}
      />
    </div>
  );
}
