import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useToastWithUndo } from '../hooks/useToastWithUndo';
import { Toast } from './ui/Toast';
import { PillTabs } from './ui/PillTabs';
import { BottomSheet, SheetOption } from './ui/BottomSheet';
import { DiffusionDialog, type DiffusionResult } from './chantier/DiffusionDialog';
import { isDiffusionActive, startDiffusionJob, updateDiffusionJob } from '../lib/diffusionJobs';
import { applyCrTemplate, buildDiffusionRecipients, crTemplateValues, DEFAULT_CR_SUBJECT_TEMPLATE, type LotIntervenantInput } from '../lib/crDiffusion';
import { apiFetch, baseFetchJson, SERVER_UNAVAILABLE_CODE } from '../lib/api';
import { checkAttachment, MAX_ATTACHMENTS } from '../lib/pdfAttachments';
import { getAccessToken } from '../lib/authToken';
import { applyTenantHeader } from '../lib/activeTenant';
import {
  IconPlus, IconFileDownload, IconCopy, IconSend, IconCloud, IconTemperature,
  IconUsers, IconChevronLeft, IconChevronRight, IconCamera,
  IconBuilding, IconTools, IconFileDiff, IconPhoto, IconClipboardList, IconAlertTriangle,
  IconRefresh, IconListDetails, IconDots, IconPaperclip, IconX, IconChartBar, IconPencil,
} from '@tabler/icons-react';
import PlanningChantierTab from './chantier/PlanningChantierTab';
import EntreprisesTab from './chantier/EntreprisesTab';
import { Project, ProjectLot, ProjectStakeholder, SiteReport, SiteReportNote, SiteReportAttendee, SiteReportLotTracking, PresenceStatus, Observation, OrdreDeService, Contact } from '../types';
import ObservationsTable from './ObservationsTable';
import { SignedImage } from './SignedImage';
import { openSignedUrl } from '../lib/signedStorageUrl';
import { queuedJsonRequest, queuedMultipartRequest, listPendingWrites, OFFLINE_WRITE_SYNCED_EVENT } from '../lib/offlineQueue';
import {
  DECOUPAGE_VIDE, sanitizeDecoupage, superposerEcrituresEnAttente, correspondDecoupage, etiquetteDecoupage,
  batimentsActifs, phasesActives, registreDepuisDocument, type DecoupageChantier, type FiltreDecoupage,
} from '../lib/chantierDecoupage';
import type { Batiment } from '../types/dpgf';
import { DecoupageSelects, DecoupageFilters, DecoupagePanelChantier } from './chantier/DecoupageFields';
import { cachedListFirst } from '../lib/offlineReadCache';
import { db } from '../db';
import { cn } from '../lib/utils';
import type { AgencySettings } from '../lib/proposalExport';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { Section } from './chantier/Section';
import CroquisPanel from './croquis/CroquisPanel';
import MeetingRecordingPanel from './MeetingRecordingPanel';
import { DraftInput, parseDays } from './chantier/fields';
import { upsertById } from '../lib/observationsLocal';
import { DecisionRow, ObservationRow, RubriqueRow } from './chantier/ReportRows';
import { DEFAULT_LIEU, LotTrackingCards } from './chantier/LotTrackingCards';
import { QuickCaptureBar } from './chantier/QuickCaptureBar';
import { countOpenObservations } from '../lib/observationsOpen';
import { groupObservationsByLot } from '../lib/observationLots';
import { contactLabel } from '../lib/crDiffusion';
import { NewIntervenantDialog, type IntervenantOption, type NewIntervenantInput } from './chantier/IntervenantCombobox';
import type { LotChoice } from './chantier/ObservationLotPicker';
import { LotEventsDialog } from './chantier/LotEventsDialog';
import { IntemperiesDialog } from './chantier/IntemperiesDialog';
import {
  HEURE_VALIDE, basculerBatiment, batimentsDuLot, joursIntemperies, reperBatiment, resumePenalites, retardCumule,
} from '../lib/siteReportLotSuivi';

interface ChantierModuleProps {
  project: Project;
  lots_list: ProjectLot[];
  ordresDeService: OrdreDeService[];
  osSituationsContent: React.ReactNode;
  /** Contenu de l'onglet « Travaux modificatifs » (devis reçus et FTM). */
  travauxModificatifsContent?: React.ReactNode;
  contacts: Contact[];
  settings?: AgencySettings | null;
  /** Rafraîchit les réserves de l'AOR après une reprise d'observations. */
  onReservesChanged?: () => void;
  /** Liste des intervenants de l'opération après l'ajout d'un nouvel intervenant depuis une rubrique. */
  onStakeholdersChange?: (stakeholders: ProjectStakeholder[]) => void;
  /** Fiche contact créée depuis une rubrique : à ajouter à la liste des contacts de l'affaire. */
  onContactCreated?: (contact: Contact) => void;
}

const PRESENCE_LABELS: Record<PresenceStatus, string> = { P: 'Présent', R: 'Retard', AE: 'Absent excusé', ANE: 'Absent non excusé', NC: 'Non convoqué' };

type ChantierTab = 'comptes-rendus' | 'reserves' | 'entreprises' | 'os' | 'travaux-modificatifs' | 'planning' | 'photos';

const STATUT_CR_LABELS: Record<string, string> = {
  brouillon: 'BROUILLON',
  diffuse: 'DIFFUSÉ',
  archive: 'ARCHIVÉ',
};

const STATUT_CR_COLORS: Record<string, string> = {
  brouillon: 'bg-zinc-200 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-200',
  diffuse: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300',
  archive: 'bg-zinc-100 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400',
};

const WEATHER_ALERT_KEYWORDS = ['pluie', 'neige', 'intemp', 'orage', 'gel', 'vent fort'];
/** Plafond du serveur pour le PDF diffusé (server/routes/siteReportDiffusion.ts). */
const MAX_DIFFUSION_PDF_BYTES = 20 * 1024 * 1024;

function isBadWeather(meteo?: string) {
  if (!meteo) return false;
  const lower = meteo.toLowerCase();
  return WEATHER_ALERT_KEYWORDS.some(k => lower.includes(k));
}

export default function ChantierModule({ project, lots_list: lotsBruts, ordresDeService, osSituationsContent, travauxModificatifsContent, contacts, settings, onReservesChanged, onStakeholdersChange, onContactCreated }: ChantierModuleProps) {
  const { t } = useTranslation();
  // Lots et entreprises classés par numéro de lot (« 2 » avant « 10 »), partout dans le module.
  const lots_list = useMemo(
    () => [...lotsBruts].sort((a, b) => String(a.lot_number ?? '').localeCompare(String(b.lot_number ?? ''), 'fr', { numeric: true })),
    [lotsBruts],
  );
  const { toast, showToast } = useToastWithUndo();
  const [diffusionOpen, setDiffusionOpen] = useState(false);
  const [diffusionResult, setDiffusionResult] = useState<DiffusionResult | null>(null);
  const [diffusionError, setDiffusionError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ChantierTab>('comptes-rendus');
  // Revue des non levées : le badge du compte-rendu ouvre l'onglet Observations déjà filtré sur « Ouverts seulement ».
  const [reviewOpenOnly, setReviewOpenOnly] = useState(false);
  // Lot des observations saisies depuis le compte-rendu (vide = sans lot).
  const [newObsLotId, setNewObsLotId] = useState('');
  // Bâtiment et phase de la prochaine observation : sans choix, ceux du compte-rendu.
  const [newObsDecoupage, setNewObsDecoupage] = useState<{ batiment_id?: string | null; phase_id?: string | null }>({});  // Option d'export et de diffusion, propre au poste : joindre les anciennes observations restées non levées.
  const [includePrevious, setIncludePrevious] = useState(() => {
    try { return localStorage.getItem('chantier:pdf:previousOpen') === '1'; } catch { return false; }
  });
  const changeIncludePrevious = (value: boolean) => {
    setIncludePrevious(value);
    try { localStorage.setItem('chantier:pdf:previousOpen', value ? '1' : '0'); } catch { /* préférence non mémorisée */ }
  };
  // Création d'un intervenant depuis le champ « Société » d'une rubrique.
  const [newIntervenant, setNewIntervenant] = useState<{ query: string; noteId: string } | null>(null);
  // Classement de la présence des intervenants : ordre de la fiche, par entité (groupé), par rôle ou par nom.
  const [intervenantSort, setIntervenantSort] = useState<'liste' | 'entite' | 'role' | 'nom'>(() => {
    try {
      const v = localStorage.getItem('chantier.intervenantSort');
      return v === 'entite' || v === 'role' || v === 'nom' ? v : 'liste';
    } catch { return 'liste'; }
  });
  const changeIntervenantSort = (v: 'liste' | 'entite' | 'role' | 'nom') => {
    setIntervenantSort(v);
    try { localStorage.setItem('chantier.intervenantSort', v); } catch { /* préférence non conservée */ }
  };

  const [reports, setReports] = useState<SiteReport[]>([]);
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);
  useEffect(() => { setNewObsDecoupage({}); }, [selectedReportId]);
  const selectedReportIdRef = useRef(selectedReportId);
  selectedReportIdRef.current = selectedReportId;
  const [reportObservations, setReportObservations] = useState<Observation[]>([]);
  const [allObservations, setAllObservations] = useState<Observation[]>([]);
  const [reportNotes, setReportNotes] = useState<SiteReportNote[]>([]);
  const [newRubriqueName, setNewRubriqueName] = useState('');

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newReportDate, setNewReportDate] = useState(new Date().toISOString().split('T')[0]);
  const [weatherLoading, setWeatherLoading] = useState(false);
  const [fetchedWeather, setFetchedWeather] = useState<{ meteo: string; temperature: number | null } | null>(null);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [saveError, setSaveError] = useState(false);

  // Bâtiments et phases du chantier : lus de la fiche (donc aussi de son cliché hors
  // connexion), écrits par leur route dédiée — jamais avec l'enregistrement de la fiche.
  const [decoupage, setDecoupage] = useState<DecoupageChantier>(() => sanitizeDecoupage(project.chantier_decoupage ?? DECOUPAGE_VIDE));
  useEffect(() => { setDecoupage(sanitizeDecoupage(project.chantier_decoupage ?? DECOUPAGE_VIDE)); }, [project.id, project.chantier_decoupage]);
  const [isDecoupageOpen, setIsDecoupageOpen] = useState(false);
  const [filtreDecoupage, setFiltreDecoupage] = useState<FiltreDecoupage>({ batimentId: '', phaseId: '' });
  const [newReportDecoupage, setNewReportDecoupage] = useState<{ batiment_id?: string | null; phase_id?: string | null }>({});

  // Raccourci « Réunion de chantier » du plan d'actions de l'aperçu
  // (?tab=DET&newReport=1) : ouvre le formulaire de nouveau compte-rendu, puis
  // retire le paramètre pour qu'un rechargement ne le rouvre pas.
  const [searchParams, setSearchParams] = useSearchParams();
  useEffect(() => {
    if (searchParams.get('newReport') !== '1') return;
    setActiveTab('comptes-rendus');
    setIsModalOpen(true);
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      next.delete('newReport');
      return next;
    }, { replace: true });
  }, [searchParams, setSearchParams]);
  const aDecoupage = batimentsActifs(decoupage).length + phasesActives(decoupage).length > 0;

  const saveDecoupage = async (next: DecoupageChantier) => {
    setDecoupage(next);
    setIsDecoupageOpen(false);
    try {
      const { data } = await queuedJsonRequest<DecoupageChantier>({
        entity: 'chantierDecoupage', id: crypto.randomUUID(), method: 'PUT', url: `/api/projects/${project.id}/chantier-decoupage`, body: next,
      });
      if (data) setDecoupage(sanitizeDecoupage(data));
    } catch (err) {
      console.error(err);
      showToast((err as Error).message || 'Impossible d’enregistrer les bâtiments et phases.', 'error');
    }
  };

  const selectedReport = useMemo(
    () => reports.find(r => r.id === selectedReportId) || null,
    [reports, selectedReportId]
  );

  // Cache d'abord, puis réseau, avec par-dessus la file d'écritures hors ligne
  // (src/lib/chantierDecoupage.ts::superposerEcrituresEnAttente) : sans réseau, les
  // comptes-rendus déjà consultés restent listés, et celui qu'on vient de créer
  // sur le chantier reste là au lieu de disparaître au premier rechargement.
  const visibleReports = useMemo(
    () => reports.filter(r => correspondDecoupage(r, filtreDecoupage)),
    [reports, filtreDecoupage],
  );

  const fetchReports = useCallback(async () => {
    const pending = await listPendingWrites('siteReport');
    await cachedListFirst(
      db.siteReportsCache,
      r => r.project_id === project.id,
      `/api/projects/${project.id}/reports`,
      list => setReports(superposerEcrituresEnAttente(Array.isArray(list) ? list : [], pending, project.id)),
    );
    // Rien en cache ni réseau : les créations en attente restent affichées seules.
    setReports(prev => (prev.length === 0 && pending.length > 0 ? superposerEcrituresEnAttente([], pending, project.id) : prev));
  }, [project.id]);

  // Premier compte-rendu sélectionné d'office, une fois la liste connue.
  useEffect(() => {
    if (!selectedReportId && reports.length > 0) setSelectedReportId(reports[0].id);
  }, [reports, selectedReportId]);

  // Enregistre un compte-rendu entier : en ligne, la réponse du serveur fait foi ;
  // hors ligne, la modification est mise en file (rejouée dans l'ordre) et le cache
  // local garde la version affichée.
  // Le numéro d'un compte-rendu encore en attente est provisoire : il ne part jamais
  // dans une modification (le serveur le renumérotait, ou refusait un doublon).
  const persistReport = async (
    updated: SiteReport,
    body: Record<string, unknown> = (() => {
      const { report_number, ...sansNumero } = updated as any;
      return updated.pendingSync ? sansNumero : (updated as any);
    })(),
  ): Promise<SiteReport | null> => {
    setReports(prev => prev.map(r => (r.id === updated.id ? updated : r)));
    db.siteReportsCache.put(updated).catch(() => {});
    const { queued, data } = await queuedJsonRequest<SiteReport>({
      entity: 'siteReport', id: crypto.randomUUID(), method: 'PUT', url: `/api/reports/${updated.id}`, body,
    });
    if (queued || !data) return null;
    const saved = { ...data, pendingSync: updated.pendingSync };
    setReports(prev => prev.map(r => (r.id === saved.id ? saved : r)));
    db.siteReportsCache.put(saved).catch(() => {});
    return saved;
  };

  // Cache d'abord (src/lib/offlineReadCache.ts) : hors-ligne, les
  // observations déjà consultées pour ce compte rendu/cette affaire restent
  // affichées plutôt que de disparaître.
  const fetchReportObservations = useCallback(async () => {
    if (!selectedReportId) { setReportObservations([]); return; }
    await cachedListFirst(
      db.observationsCache,
      o => (o.report_ids || []).includes(selectedReportId),
      `/api/reports/${selectedReportId}/observations`,
      setReportObservations,
    );
  }, [selectedReportId]);

  const fetchAllObservations = useCallback(async () => {
    await cachedListFirst(
      db.observationsCache,
      o => o.project_id === project.id,
      `/api/projects/${project.id}/observations`,
      setAllObservations,
    );
  }, [project.id]);

  const fetchReportNotes = useCallback(async () => {
    setReportNotes([]);
    if (!selectedReportId) return;
    await cachedListFirst(
      db.siteReportNotesCache,
      n => n.report_id === selectedReportId,
      `/api/reports/${selectedReportId}/notes`,
      list => setReportNotes(Array.isArray(list) ? list : []),
    );
  }, [selectedReportId]);

  useEffect(() => { fetchReports().catch(() => {}); }, [fetchReports]);
  useEffect(() => { fetchReportObservations(); }, [fetchReportObservations]);
  useEffect(() => { fetchAllObservations(); }, [fetchAllObservations]);
  useEffect(() => { fetchReportNotes(); }, [fetchReportNotes]);

  useEffect(() => {
    if (isModalOpen && project.address) {
      const fetchWeather = async () => {
        setWeatherLoading(true);
        try {
          const res = await fetch(`/api/weather?q=${encodeURIComponent(project.address ?? '')}&date=${newReportDate}`);
          if (res.ok) setFetchedWeather(await res.json());
        } catch (err) {
          console.error('Failed to fetch weather:', err);
        } finally {
          setWeatherLoading(false);
        }
      };
      fetchWeather();
    }
  }, [isModalOpen, newReportDate, project.address]);

  const handleCreateReport = async (duplicateFrom?: SiteReport) => {
    // Id généré côté client : une création rejouée après coupure réseau
    // (file de synchro hors-ligne, src/lib/offlineQueue.ts) ne crée jamais
    // deux comptes-rendus. Le numéro exact (calculé côté serveur à partir
    // des comptes-rendus existants) n'est connu qu'une fois la requête
    // effectivement traitée — hors ligne, une valeur provisoire est
    // affichée en attendant, corrigée au retour du réseau (voir l'écoute de
    // OFFLINE_WRITE_SYNCED_EVENT ci-dessous).
    const id = crypto.randomUUID();
    const body = {
      id,
      date: duplicateFrom ? duplicateFrom.date : newReportDate,
      meteo: duplicateFrom ? duplicateFrom.meteo : (fetchedWeather?.meteo || 'Inconnu'),
      temperature: duplicateFrom ? duplicateFrom.temperature : (fetchedWeather?.temperature || 0),
      effectif_total: 0,
      batiment_id: (duplicateFrom ? duplicateFrom.batiment_id : newReportDecoupage.batiment_id) || null,
      phase_id: (duplicateFrom ? duplicateFrom.phase_id : newReportDecoupage.phase_id) || null,
    };
    try {
      const { queued, data } = await queuedJsonRequest<{ id: string; report_number: number }>({
        entity: 'siteReport', id, method: 'POST', url: `/api/projects/${project.id}/reports`, body,
      });
      const provisionalNumber = Math.max(0, ...reports.map(r => r.report_number || 0)) + 1;
      const newReport: SiteReport = {
        ...body,
        project_id: project.id,
        report_number: queued ? provisionalNumber : data!.report_number,
        pendingSync: queued,
      };
      setReports(prev => [newReport, ...prev]);
      db.siteReportsCache.put(newReport).catch(() => {});
      setSelectedReportId(newReport.id);
      setIsModalOpen(false);
      setFetchedWeather(null);
      setNewReportDecoupage({});
    } catch (err) { console.error(err); }
  };

  // Lève le badge « en attente » d'un compte-rendu et recale son numéro
  // (attribué par le serveur, jamais connu avec certitude hors ligne) dès
  // que sa création a effectivement atteint le serveur.
  useEffect(() => {
    const onSynced = (e: Event) => {
      const { entity } = (e as CustomEvent).detail || {};
      if (entity !== 'siteReport') return;
      fetchReports().catch(() => {});
    };
    window.addEventListener(OFFLINE_WRITE_SYNCED_EVENT, onSynced);
    return () => window.removeEventListener(OFFLINE_WRITE_SYNCED_EVENT, onSynced);
  }, [fetchReports]);

  const refreshWeather = async (report: SiteReport) => {
    if (!project.address) return;
    setWeatherLoading(true);
    try {
      const res = await fetch(`/api/weather?q=${encodeURIComponent(project.address)}&date=${report.date}`);
      if (!res.ok) return;
      const data = await res.json();
      if (!data.meteo || data.meteo === 'Inconnu') return;
      await persistReport({ ...report, meteo: data.meteo, temperature: data.temperature ?? report.temperature });
    } catch (err) {
      console.error('Failed to refresh weather:', err);
    } finally {
      setWeatherLoading(false);
    }
  };

  // Météo automatique : un CR dont la météo n'a jamais été renseignée
  // (« Inconnu », vide) est complété une seule fois à son ouverture.
  const autoWeatherTried = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!selectedReport || selectedReport.pendingSync || !project.address) return;
    const unknown = !selectedReport.meteo || selectedReport.meteo === 'Inconnu';
    if (!unknown || autoWeatherTried.current.has(selectedReport.id)) return;
    autoWeatherTried.current.add(selectedReport.id);
    refreshWeather(selectedReport);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedReport?.id, selectedReport?.meteo, project.address]);

  // Numéro de CR : saisie libre, enregistrée à la sortie du champ. Refus
  // serveur (doublon dans l'affaire) : on annonce et on rétablit l'ancien.
  const [numberDraft, setNumberDraft] = useState('');
  useEffect(() => { setNumberDraft(selectedReport ? String(selectedReport.report_number ?? '') : ''); }, [selectedReport?.id, selectedReport?.report_number]);
  const commitReportNumber = async () => {
    if (!selectedReport) return;
    const n = parseInt(numberDraft, 10);
    if (!Number.isInteger(n) || n < 1) { setNumberDraft(String(selectedReport.report_number ?? '')); return; }
    if (n === selectedReport.report_number) return;
    try {
      const withNumber = { ...selectedReport, report_number: n };
      await persistReport(withNumber, withNumber as any);
    } catch (err) {
      // Refus du serveur (numéro déjà pris) : on annonce et on rétablit l'ancien.
      setReports(prev => prev.map(r => (r.id === selectedReport.id ? selectedReport : r)));
      db.siteReportsCache.put(selectedReport).catch(() => {});
      showToast((err as Error).message || 'Impossible de modifier le numéro.', 'error');
      setNumberDraft(String(selectedReport.report_number ?? ''));
    }
  };

  // La météo est celle du jour du compte-rendu : changer la date la recalcule.
  // Si elle est introuvable, on ne garde pas la météo d'un autre jour.
  const changeReportDate = async (date: string) => {
    if (!selectedReport || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date === selectedReport.date) return;
    let meteo = 'Inconnu';
    let temperature: number | null = null;
    if (project.address) {
      setWeatherLoading(true);
      try {
        const res = await fetch(`/api/weather?q=${encodeURIComponent(project.address)}&date=${date}`);
        if (res.ok) {
          const data = await res.json();
          if (data.meteo) { meteo = data.meteo; temperature = data.temperature ?? null; }
        }
      } catch (err) {
        console.error('Failed to fetch weather:', err);
      } finally {
        setWeatherLoading(false);
      }
    }
    const updated: SiteReport = { ...selectedReport, date, meteo, temperature: temperature ?? undefined };
    try {
      // null (et non undefined) pour que le serveur efface l'ancienne température.
      await persistReport(updated, { ...updated, temperature });
    } catch {
      setReports(prev => prev.map(r => (r.id === selectedReport.id ? selectedReport : r)));
      db.siteReportsCache.put(selectedReport).catch(() => {});
    }
  };

  const updateReportField = async (field: keyof SiteReport, value: SiteReport[keyof SiteReport]) => {
    if (!selectedReport) return;
    try {
      await persistReport({ ...selectedReport, [field]: value });
    } catch (err) {
      console.error(err);
      setSaveError(true);
    }
  };

  // ── Diffusion par e-mail ────────────────────────────────────────────────────
  // Le PDF part avec les identifiants des contacts cochés ; le serveur retrouve
  // lui-même adresses et observations (server/routes/siteReportDiffusion.ts).
  // Anciennes observations : celles de l'opération restées non levées (ni levées, ni refusées) et absentes de ce compte-rendu.
  const previousOpenObservations = useMemo(() => {
    const inReport = new Set(reportObservations.map(o => o.id));
    return allObservations.filter(o => !inReport.has(o.id) && o.statut !== 'Levée' && o.statut !== 'Refusée');
  }, [allObservations, reportObservations]);
  const previousOpenByLot = useMemo(() => groupObservationsByLot(previousOpenObservations, lots_list), [previousOpenObservations, lots_list]);

  // Intervenants des entreprises (onglet Entreprises) : relus à chaque ouverture de la fenêtre, pour
  // ne jamais proposer une personne retirée ou une adresse corrigée depuis.
  const [lotIntervenants, setLotIntervenants] = useState<LotIntervenantInput[]>([]);

  const diffusionRecipients = useMemo(
    () => buildDiffusionRecipients({
      lots: lots_list,
      stakeholders: project.stakeholders_list || [],
      contacts,
      observations: reportObservations,
      previousObservations: includePrevious ? previousOpenObservations : [],
      intervenants: lotIntervenants,
    }),
    [lots_list, project.stakeholders_list, contacts, reportObservations, includePrevious, previousOpenObservations, lotIntervenants],
  );

  const openDiffusion = async () => {
    if (!selectedReport) return;
    if (!navigator.onLine) { showToast('La diffusion nécessite une connexion : reconnectez-vous puis réessayez.', 'error'); return; }
    // Une saisie encore en attente de synchronisation n'est pas sur le serveur : le message partirait sans elle.
    if (selectedReport.pendingSync || reportObservations.some(o => o.pendingSync)) {
      showToast('Des saisies de ce compte-rendu ne sont pas encore synchronisées. Attendez la synchronisation avant de diffuser.', 'error');
      return;
    }
    setDiffusionResult(null);
    setDiffusionError(null);
    // Lecture avant l'ouverture : la fenêtre coche tous les destinataires à l'ouverture, une liste qui arrive
    // après réinitialiserait la sélection de la personne. Table absente ou lecture en échec : liste vide.
    const lus = await apiFetch<LotIntervenantInput[]>(`/api/projects/${project.id}/lot-intervenants`).catch(() => []);
    setLotIntervenants(Array.isArray(lus) ? lus : []);
    setDiffusionOpen(true);
  };

  // Le serveur poursuit les envois après sa réponse (202) ou après une coupure de la passerelle (502, 503, 504) :
  // on relit le compte-rendu jusqu'à ce qu'il passe en « diffusé » plutôt que d'inviter à renvoyer, ce qui
  // doublerait les messages. Une minute d'attente au plus (12 relectures espacées de 5 secondes).
  const attendreDiffusion = async (reportId: string, essais = 12): Promise<SiteReport | undefined> => {
    for (let essai = 0; essai < essais; essai++) {
      await new Promise(r => setTimeout(r, 5000));
      const relu = await apiFetch<SiteReport[]>(`/api/projects/${project.id}/reports`).catch(() => null);
      const serveur = Array.isArray(relu) ? relu.find(r => r.id === reportId) : undefined;
      if (serveur?.statut === 'diffuse') return serveur;
    }
    return undefined;
  };

  /** Les croquis du compte-rendu, prêts à entrer dans le PDF (une lecture qui échoue n'empêche jamais l'export). */
  const loadCroquisForExport = async () => {
    if (!selectedReport) return [];
    const { loadCroquisExportItems } = await import('../lib/croquisExport');
    return loadCroquisExportItems({ kind: 'siteReport', id: selectedReport.id, projectId: project.id, pending: selectedReport.pendingSync });
  };

  // Objet proposé dans la fenêtre : celui du modèle du cabinet (Réglages), les variables remplacées pour ce compte-rendu.
  const diffusionDefaultSubject = useMemo(() => {
    if (!selectedReport) return '';
    const modele = typeof settings?.crMailSubjectTemplate === 'string' ? settings.crMailSubjectTemplate.trim() : '';
    return applyCrTemplate(modele || DEFAULT_CR_SUBJECT_TEMPLATE, crTemplateValues({
      reportNumber: selectedReport.report_number, reportDate: selectedReport.date, nextMeeting: selectedReport.nextMeeting,
      projectName: project.name, projectCode: project.project_code, projectAddress: project.address,
      agencyName: settings?.agencyName,
    }));
  }, [selectedReport, settings, project.name, project.project_code, project.address]);

  /** Objet et remarque de la dernière diffusion qui n'a pas pu partir : la fenêtre les reprend à sa réouverture. */
  const [diffusionDraft, setDiffusionDraft] = useState<{ subject: string; note: string; cc?: string } | null>(null);

  /** Marque le compte-rendu « diffusé » à l'écran et dans le cache hors ligne. */
  const marquerDiffuse = (report: SiteReport) => {
    setReports(prev => prev.map(r => (r.id === report.id ? { ...r, statut: 'diffuse' } : r)));
    db.siteReportsCache.put({ ...report, statut: 'diffuse' }).catch(() => {});
  };

  /**
   * Suit l'envoi que le serveur poursuit en arrière-plan : relit son avancement toutes les 1,5 s et le
   * publie dans la carte flottante. Rend le bilan final, ou `null` si le suivi est perdu (serveur redémarré,
   * réseau coupé trop longtemps) : l'appelant relit alors le statut du compte-rendu.
   */
  const suivreEnvoi = async (jobId: string, reportId: string, total: number, ageMaxMs?: number) => {
    type Avancement = { found: boolean; total: number; done: number; finished: boolean; age_ms?: number; sent: DiffusionResult['sent'] | number; failed: DiffusionResult['failed'] | number; skipped?: DiffusionResult['skipped']; error?: string };
    updateDiffusionJob(jobId, { phase: 'sending', total, done: 0 });
    let echecsLecture = 0;
    const debut = Date.now();
    while (Date.now() - debut < 15 * 60 * 1000) {
      await new Promise(r => setTimeout(r, 1500));
      const p = await apiFetch<Avancement>(`/api/reports/${reportId}/diffuse/progress`).catch(() => null);
      if (!p) { if (++echecsLecture >= 20) return null; continue; }
      echecsLecture = 0;
      // Avec `ageMaxMs` (reprise après une coupure), un envoi plus ancien que notre tentative n'est pas le nôtre.
      if (!p.found || (ageMaxMs !== undefined && (p.age_ms ?? 0) > ageMaxMs)) return null;
      if (!p.finished) {
        updateDiffusionJob(jobId, { phase: 'sending', total: p.total, done: p.done, failed: typeof p.failed === 'number' ? p.failed : 0 });
        continue;
      }
      return { sent: Array.isArray(p.sent) ? p.sent : [], failed: Array.isArray(p.failed) ? p.failed : [], skipped: p.skipped || [], error: p.error };
    }
    return null;
  };

  const sendDiffusion = async (contactIds: string[], custom: { subject: string; note: string; cc?: string } = { subject: '', note: '' }) => {
    if (!selectedReport || contactIds.length === 0) return;
    if (!settings) { setDiffusionError('Réglages du cabinet non chargés, réessayez dans un instant.'); return; }
    const report = selectedReport;
    if (isDiffusionActive(report.id)) { setDiffusionError('Un envoi de ce compte-rendu est déjà en cours.'); return; }

    // La fenêtre se ferme tout de suite : la préparation du PDF, son envoi et celui des messages se poursuivent
    // pendant que la personne continue de travailler, sous l'œil de la carte d'avancement (DiffusionProgressCard).
    const jobId = startDiffusionJob({ reportId: report.id, reportNumber: report.report_number });
    setDiffusionOpen(false);
    setDiffusionError(null);
    setDiffusionResult(null);
    const echec = (message: string) => {
      updateDiffusionJob(jobId, { phase: 'error', message });
      setDiffusionDraft(custom);
    };

    const envoyeA = Date.now();
    try {
      const { exportSiteReportToPDF } = await import('../lib/siteReportExport');
      const { blob, filename } = await exportSiteReportToPDF(
        report,
        reportNotes,
        observationsByLot,
        { id: project.id, name: project.name, project_code: project.project_code, address: project.address, client: project.client },
        lots_list,
        project.stakeholders_list || [],
        contacts,
        settings,
        { decoupageLabel: etiquetteDecoupage(report, decoupage), decoupage: decoupageEffectif, download: false, attachments: pdfAttachments, allReports: reports, previousOpenByLot: includePrevious ? previousOpenByLot : undefined, croquis: await loadCroquisForExport() },
      );
      if (blob.size > MAX_DIFFUSION_PDF_BYTES) {
        echec(`Le PDF fait ${(blob.size / 1024 / 1024).toFixed(1)} Mo, la limite d'envoi est de 20 Mo : retirez un document joint ou décochez les photos des rubriques.`);
        return;
      }
      updateDiffusionJob(jobId, { phase: 'upload' });
      const body = new FormData();
      body.append('file', blob, filename);
      body.append('contact_ids', JSON.stringify(contactIds));
      body.append('background', '1');
      if (includePrevious) body.append('include_previous', '1');
      if (custom.subject) body.append('subject', custom.subject);
      if (custom.note) body.append('note', custom.note);
      if (custom.cc) body.append('cc', custom.cc);
      // Pas d'apiFetch ici : il imposerait un Content-Type JSON, or un envoi multipart doit
      // laisser le navigateur poser sa propre limite.
      const headers = new Headers();
      const token = await getAccessToken();
      if (token) headers.set('Authorization', `Bearer ${token}`);
      applyTenantHeader(headers);

      let total = 0;
      let bilan: Awaited<ReturnType<typeof suivreEnvoi>> = null;
      try {
        const res = await baseFetchJson<DiffusionResult & { pending?: boolean; total?: number }>(`/api/reports/${report.id}/diffuse`, { method: 'POST', body, headers });
        if (!res.pending) {
          // Serveur sans mode arrière-plan : réponse complète, bilan immédiat.
          bilan = { sent: res.sent || [], failed: res.failed || [], skipped: res.skipped || [], error: undefined };
        } else {
          total = res.total ?? 0;
          setDiffusionDraft(null);
          bilan = await suivreEnvoi(jobId, report.id, total);
        }
      } catch (err) {
        if ((err as { code?: string }).code !== SERVER_UNAVAILABLE_CODE) throw err;
        // La passerelle a coupé : le serveur a peut-être déjà accepté l'envoi. S'il en annonce un, on le suit ;
        // sinon rien n'est parti et on peut réessayer sans risque de doublon.
        bilan = await suivreEnvoi(jobId, report.id, total, Date.now() - envoyeA + 5000);
        if (!bilan) {
          echec('Le serveur n’a pas répondu et aucun envoi n’a démarré. Vous pouvez réessayer.');
          return;
        }
      }

      if (!bilan) {
        // Suivi perdu : l'envoi a pu se terminer sans nous. Le statut du compte-rendu dit ce qu'il en est.
        const attendu = await attendreDiffusion(report.id, 3);
        if (attendu) {
          marquerDiffuse(report);
          updateDiffusionJob(jobId, { phase: 'done', message: 'Compte-rendu diffusé.' });
        } else {
          updateDiffusionJob(jobId, { phase: 'error', message: 'Le suivi de l’envoi a été interrompu. Vérifiez le dossier des éléments envoyés avant de renvoyer, pour éviter les doublons.' });
        }
        return;
      }

      if (bilan.sent.length === 0) {
        echec(`Aucun message n'a pu être envoyé : ${bilan.failed[0]?.error || bilan.error || 'envoi impossible'}`);
        return;
      }
      marquerDiffuse(report);
      const n = bilan.sent.length;
      if (bilan.failed.length > 0) {
        setDiffusionResult({ sent: bilan.sent, failed: bilan.failed, skipped: bilan.skipped });
        updateDiffusionJob(jobId, {
          phase: 'partial', done: n + bilan.failed.length, failed: bilan.failed.length,
          message: `Diffusé à ${n} destinataire${n > 1 ? 's' : ''}, ${bilan.failed.length} échec${bilan.failed.length > 1 ? 's' : ''} (${bilan.failed.map(f => f.name).join(', ')}). « Rediffuser » permet de réessayer.`,
        });
      } else {
        updateDiffusionJob(jobId, { phase: 'done', done: n, total: n, message: `Compte-rendu diffusé à ${n} destinataire${n > 1 ? 's' : ''}.` });
      }
    } catch (err) {
      console.error('Diffusion du compte-rendu :', err);
      echec((err as Error).message || 'La diffusion a échoué.');
    }
  };

  const setAttendance = (index: number, patch: Partial<SiteReportAttendee>) => {
    const list = [...(selectedReport?.attendance || [])];
    list[index] = { ...list[index], ...patch };
    updateReportField('attendance', list);
  };

  const setAttendanceStatus = (index: number, status: PresenceStatus) => {
    setAttendance(index, { status, present: status === 'P' || status === 'R', excused: status === 'AE' });
  };

  const ensureAttendanceRow = (lot: ProjectLot, status: PresenceStatus = 'P') => {
    const list = selectedReport?.attendance || [];
    if (list.some(a => a.role === lot.lot_title)) return;
    const name = lot.contact_name?.split(' - ')[1] || lot.contact_name?.split(' - ')[0] || '';
    updateReportField('attendance', [...list, { name, role: lot.lot_title, present: status === 'P' || status === 'R', excused: status === 'AE', status }]);
  };

  // Statut de présence d'un lot (« Présent » tant qu'aucune ligne n'existe) et son
  // changement : le premier choix crée la ligne AVEC le statut choisi (il était
  // auparavant ignoré, la ligne naissant « Présent »).
  const lotStatus = (lot: ProjectLot): PresenceStatus => {
    const row = (selectedReport?.attendance || []).find(a => a.role === lot.lot_title);
    return row ? (row.status || (row.present ? 'P' : row.excused ? 'AE' : 'ANE')) : 'P';
  };
  const changeLotStatus = (lot: ProjectLot, status: PresenceStatus) => {
    const idx = (selectedReport?.attendance || []).findIndex(a => a.role === lot.lot_title);
    if (idx < 0) ensureAttendanceRow(lot, status);
    else setAttendanceStatus(idx, status);
  };
  // Historique complet et sous-onglets sur ordinateur ; fiches dès que
  // l'espace restant à côté de la liste des CR est trop étroit pour le tableau.
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const wideTracking = useMediaQuery('(min-width: 1280px)');
  const canEditLotConvocation = useMediaQuery('(min-width: 768px)');
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  // Téléphone : seul le compte-rendu ouvert est affiché, les autres s'atteignent par cette feuille.
  const [crSheetOpen, setCrSheetOpen] = useState(false);
  // Pénalités d'un lot (LotEventsDialog) et intempéries du compte-rendu (IntemperiesDialog).
  const [penaliteLotId, setPenaliteLotId] = useState<string | null>(null);
  const [intemperiesOpen, setIntemperiesOpen] = useState(false);
  // Cases « W/D » : un bâtiment chacune (WETLAB, DRYLAB...). Ils viennent du registre du chantier
  // et, tant qu'il n'en a pas, automatiquement de celui du CCTP/DPGF de l'affaire : pas de bouton
  // à presser. Les identifiants sont ceux du DPGF, donc stables d'un compte-rendu à l'autre.
  const [batimentsDpgf, setBatimentsDpgf] = useState<Batiment[]>([]);
  const registreAChercher = batimentsActifs(decoupage).length === 0;
  useEffect(() => {
    if (!registreAChercher) { setBatimentsDpgf([]); return; }
    let annule = false;
    apiFetch<any>(`/api/projects/${project.id}/dpgf`)
      .then(doc => { if (!annule) setBatimentsDpgf(doc?.multiBatiments === false ? [] : batimentsActifs(registreDepuisDocument(doc))); })
      .catch(() => { if (!annule) setBatimentsDpgf([]); });
    return () => { annule = true; };
  }, [project.id, registreAChercher]);
  const batimentsChantier = useMemo(() => {
    const propres = batimentsActifs(decoupage);
    return propres.length > 0 ? propres : batimentsDpgf;
  }, [decoupage, batimentsDpgf]);
  // Registre transmis à l'export PDF : celui du chantier, complété par celui du DPGF si besoin.
  const decoupageEffectif = useMemo<DecoupageChantier>(
    () => (batimentsActifs(decoupage).length > 0 || batimentsDpgf.length === 0
      ? decoupage
      : { ...decoupage, multiBatiments: true, batiments: batimentsDpgf }),
    [decoupage, batimentsDpgf],
  );
  // Modifie le suivi de plusieurs lots d'un seul enregistrement (une intempérie en touche plusieurs).
  const mutateLotTracking = (transform: (list: SiteReportLotTracking[]) => SiteReportLotTracking[]) => {
    updateReportField('lot_tracking', transform([...(selectedReport?.lot_tracking || [])]));
  };
  const codesBatiments = batimentsChantier.map(reperBatiment).join('/');
  // Heure de convocation commune à tous les lots du compte-rendu, remplaçable lot par lot.
  const heureDefaut = selectedReport?.heure_convocation || '';
  // Retard cumulé : somme des retards de la semaine du compte-rendu et de tous les précédents.
  const retardCumuleDuLot = (lotId: string) => (selectedReport ? retardCumule(lotId, reports, selectedReport) : 0);

  // Présence des intervenants du projet (MOA/AMO/MOE/CT/CSPS...), distincte
  // de la présence des lots ci-dessus : même tableau `attendance`, ligne
  // repérée par contact_id plutôt que par intitulé de lot.
  const stakeholderAttendanceIndex = (s: { contact_id?: string; role: string; name: string }) =>
    (selectedReport?.attendance || []).findIndex(a =>
      s.contact_id ? a.contact_id === s.contact_id : (!a.contact_id && a.role === s.role && a.name === s.name)
    );

  const ensureStakeholderAttendance = (s: { contact_id?: string; role: string; name: string }) => {
    if (stakeholderAttendanceIndex(s) >= 0) return;
    const list = selectedReport?.attendance || [];
    updateReportField('attendance', [...list, { name: s.name, role: s.role, contact_id: s.contact_id, present: true, status: 'P' as PresenceStatus }]);
  };

  // Suivi par lot, page 2 du CR (effectif, retards, intempéries...) — table
  // séparée de la présence, indexée par lot_id. Crée la ligne à la volée.
  const setLotTracking = (lotId: string, patch: Partial<Omit<SiteReportLotTracking, 'lot_id'>>) => {
    const list = [...(selectedReport?.lot_tracking || [])];
    const idx = list.findIndex(t => t.lot_id === lotId);
    if (idx < 0) { list.push({ lot_id: lotId, ...patch }); } else { list[idx] = { ...list[idx], ...patch }; }
    updateReportField('lot_tracking', list);
  };

  const addRubrique = async () => {
    const category = newRubriqueName.trim();
    if (!category || !selectedReportId) return;
    setNewRubriqueName('');
    await addRubriqueEntry(category);
  };

  // Renomme une rubrique : toutes ses entrées du compte-rendu passent sous le nouveau nom
  // (un nom déjà utilisé les fusionne avec cette rubrique).
  const renameRubrique = (ancien: string, brut: string) => {
    const category = brut.trim();
    if (!category || category === ancien) return;
    const ids = reportNotes.filter(n => n.category === ancien).map(n => n.id);
    setReportNotes(prev => prev.map(n => (n.category === ancien ? { ...n, category } : n)));
    ids.forEach(id => { db.siteReportNotesCache.update(id, { category }).catch(() => {}); });
    void Promise.all(ids.map(id => queuedJsonRequest({
      entity: 'siteReportNote', id: crypto.randomUUID(), method: 'PUT', url: `/api/notes/${id}`, body: { category },
    }))).catch(err => {
      console.error('renameRubrique failed:', err);
      showToast('La rubrique n\'a pas pu être renommée.', 'error');
    });
  };

  const addRubriqueEntry = async (category: string) => {
    if (!selectedReportId) return;
    // Id côté client : la création peut être mise en file hors ligne et rejouée sans doublon.
    const id = crypto.randomUUID();
    const body = {
      id,
      category,
      note_number: reportNotes.length + 1,
      issue_date: selectedReport?.date || new Date().toISOString().split('T')[0],
      text: '',
      status: 'open' as const,
    };
    try {
      const { queued, data } = await queuedJsonRequest<SiteReportNote>({
        entity: 'siteReportNote', id, method: 'POST', url: `/api/reports/${selectedReportId}/notes`, body,
      });
      const created: SiteReportNote = queued || !data ? { ...body, report_id: selectedReportId } : data;
      setReportNotes(prev => [...prev, created]);
      db.siteReportNotesCache.put(created).catch(() => {});
    } catch (err) { console.error(err); }
  };

  const saveNoteField = async (noteId: string, field: keyof SiteReportNote, value: SiteReportNote[keyof SiteReportNote]) => {
    setReportNotes(prev => prev.map(n => (n.id === noteId ? { ...n, [field]: value } : n)));
    db.siteReportNotesCache.update(noteId, { [field]: value } as any).catch(() => {});
    try {
      await queuedJsonRequest({ entity: 'siteReportNote', id: crypto.randomUUID(), method: 'PUT', url: `/api/notes/${noteId}`, body: { [field]: value } });
    } catch (err) {
      console.error('saveNoteField failed:', err);
    }
  };

  const deleteNote = async (noteId: string) => {
    setReportNotes(prev => prev.filter(n => n.id !== noteId));
    db.siteReportNotesCache.delete(noteId).catch(() => {});
    try {
      await queuedJsonRequest({ entity: 'siteReportNote', id: crypto.randomUUID(), method: 'DELETE', url: `/api/notes/${noteId}` });
    } catch (err) { console.error('deleteNote failed:', err); }
  };

  const uploadNotePhoto = async (noteId: string, file: File) => {
    const photoId = crypto.randomUUID();
    try {
      const { queued, data } = await queuedMultipartRequest<{ photos: string[] }>({
        entity: 'siteReportNotePhoto', id: photoId, method: 'POST', url: `/api/notes/${noteId}/photos`,
        blob: file, blobFieldName: 'file', blobFilename: file.name, extraFields: { id: photoId },
      });
      if (!queued) setReportNotes(prev => prev.map(n => (n.id === noteId ? { ...n, photos: data!.photos } : n)));
    } catch (err) { console.error('uploadNotePhoto failed:', err); showToast("La photo n'a pas pu être envoyée.", 'error'); }
  };

  const removeNotePhoto = async (noteId: string, url: string) => {
    const photos = (reportNotes.find(n => n.id === noteId)?.photos || []).filter(u => u !== url);
    setReportNotes(prev => prev.map(n => (n.id === noteId ? { ...n, photos } : n)));
    try {
      await queuedJsonRequest({ entity: 'siteReportNote', id: crypto.randomUUID(), method: 'PUT', url: `/api/notes/${noteId}/photos`, body: { photos } });
    } catch (err) { console.error('removeNotePhoto failed:', err); }
  };

  // Réglage d'export, propre au poste : imprimer ou non les photos des rubriques.
  const [pdfRubriquePhotos, setPdfRubriquePhotos] = useState(() => {
    try { return localStorage.getItem('chantier:pdf:rubriquePhotos') !== '0'; } catch { return true; }
  });
  const changePdfRubriquePhotos = (value: boolean) => {
    setPdfRubriquePhotos(value);
    try { localStorage.setItem('chantier:pdf:rubriquePhotos', value ? '1' : '0'); } catch { /* préférence non mémorisée */ }
  };

  // Documents joints à l'export PDF (compte rendu OPC, notice...), par compte-rendu et pour la session :
  // les fichiers choisis sur le poste ne sont pas enregistrés avec le compte-rendu.
  const [pdfAttachmentsByReport, setPdfAttachmentsByReport] = useState<Record<string, File[]>>({});
  const attachmentInputRef = useRef<HTMLInputElement>(null);
  const pdfAttachments = selectedReport ? pdfAttachmentsByReport[selectedReport.id] ?? [] : [];
  const addPdfAttachments = (picked: FileList | null) => {
    if (!selectedReport || !picked) return;
    const reportId = selectedReport.id;
    const kept = [...(pdfAttachmentsByReport[reportId] ?? [])];
    const errors: string[] = [];
    for (const file of Array.from(picked)) {
      const check = checkAttachment(file, kept.length);
      if (check.ok) kept.push(file); else if (check.error) errors.push(check.error);
    }
    setPdfAttachmentsByReport(prev => ({ ...prev, [reportId]: kept }));
    if (errors.length > 0) showToast(errors.join(' '), 'error', { duration: 6000 });
  };
  const removePdfAttachment = (index: number) => {
    if (!selectedReport) return;
    const reportId = selectedReport.id;
    setPdfAttachmentsByReport(prev => ({ ...prev, [reportId]: (prev[reportId] ?? []).filter((_, i) => i !== index) }));
  };

  const rubriquesByCategory = useMemo(() => {
    const groups = new Map<string, SiteReportNote[]>();
    reportNotes.forEach(n => {
      if (!groups.has(n.category)) groups.set(n.category, []);
      groups.get(n.category)!.push(n);
    });
    return Array.from(groups.entries());
  }, [reportNotes]);

  const addDecision = () => {
    const list = selectedReport?.decisions || [];
    updateReportField('decisions', [...list, { auteur: '', texte: '', tag: 'technique' as const }]);
  };
  const updateDecision = (index: number, patch: Partial<{ auteur: string; texte: string; tag: 'planning' | 'technique' | 'financier' }>) => {
    const list = [...(selectedReport?.decisions || [])];
    list[index] = { ...list[index], ...patch };
    updateReportField('decisions', list);
  };
  const removeDecision = (index: number) => {
    updateReportField('decisions', (selectedReport?.decisions || []).filter((_, i) => i !== index));
  };

  // Une création à la fois : sans ce verrou, un second appui avant la réponse du serveur
  // (rien ne s'affichait jusque-là) créait une seconde observation, avec un autre identifiant.
  const creatingObservationRef = useRef(false);
  const addObservation = async (type: Observation['type'] = 'observation'): Promise<string | undefined> => {
    if (!selectedReportId || creatingObservationRef.current) return undefined;
    creatingObservationRef.current = true;
    // Id généré côté client : une création rejouée après coupure réseau
    // (file de synchro hors-ligne, src/lib/offlineQueue.ts) ne crée jamais
    // deux observations.
    const id = crypto.randomUUID();
    const lot = lots_list.find(l => l.id === newObsLotId);
    const body = {
      id, texte: '', statut: 'À faire' as const, type, created_report_id: selectedReportId,
      lot_id: lot?.id || undefined,
      // Bâtiment et phase choisis avant l'ajout, à défaut ceux du compte-rendu.
      batiment_id: ('batiment_id' in newObsDecoupage ? newObsDecoupage.batiment_id : selectedReport?.batiment_id) || null,
      phase_id: ('phase_id' in newObsDecoupage ? newObsDecoupage.phase_id : selectedReport?.phase_id) || null,
    };
    // La création ne renvoie pas la jointure du lot : sans elle, l'observation tomberait sous « Sans lot ».
    const lotJoin = lot ? { lot: { id: lot.id, lot_number: lot.lot_number, lot_title: lot.lot_title } } : {};
    // Ligne affichée tout de suite (en attente), remplacée par la réponse du serveur.
    setReportObservations(prev => upsertById(prev, { ...body, project_id: project.id, pendingSync: true, ...lotJoin } as unknown as Observation));
    try {
      const { queued, data } = await queuedJsonRequest<Observation>({ entity: 'observation', id, method: 'POST', url: `/api/projects/${project.id}/observations`, body });
      if (!queued && data) setReportObservations(prev => upsertById(prev, { ...data, ...lotJoin }));
      fetchAllObservations().catch(() => {});
      return id;
    } catch (err) {
      console.error(err);
      setReportObservations(prev => prev.filter(o => o.id !== id));
      setSaveError(true);
      return undefined;
    } finally {
      creatingObservationRef.current = false;
    }
  };

  // Photo prise depuis la barre du bas : elle crée l'observation à laquelle elle se rattache.
  const captureObservationPhoto = async (file: File) => {
    const id = await addObservation('observation');
    if (id) await uploadObservationPhoto(id, file);
  };

  const saveObservationField = async (obsId: string, field: string, value: any) => {
    setReportObservations(prev => prev.map(o => (o.id === obsId ? { ...o, [field]: value } : o)));
    try {
      await queuedJsonRequest({ entity: 'observation', id: crypto.randomUUID(), method: 'PUT', url: `/api/observations/${obsId}`, body: { [field]: value } });
      setSaveError(false);
    } catch (err) {
      // The optimistic update above already landed locally regardless of
      // outcome — a failed PUT here silently leaves the UI showing an edit
      // the server never persisted (see 2026-09-08 incident: writes
      // occasionally 500 transiently with no corresponding DB error).
      // Hors-ligne, la modification est mise en file plutôt que rejetée :
      // ce n'est donc plus un échec ici.
      console.error(err);
      setSaveError(true);
    }
    fetchAllObservations().catch(() => {});
  };

  // Lève le badge « en attente » d'une observation dès que sa création a
  // effectivement atteint le serveur (voir src/lib/offlineQueue.ts).
  useEffect(() => {
    const onSynced = (e: Event) => {
      const { id, entity } = (e as CustomEvent).detail || {};
      if (entity !== 'observation') return;
      setReportObservations(prev => prev.map(o => o.id === id ? { ...o, pendingSync: false } : o));
    };
    window.addEventListener(OFFLINE_WRITE_SYNCED_EVENT, onSynced);
    return () => window.removeEventListener(OFFLINE_WRITE_SYNCED_EVENT, onSynced);
  }, []);

  const uploadObservationPhoto = async (obsId: string, file: File) => {
    const photoId = crypto.randomUUID();
    try {
      const { queued, data } = await queuedMultipartRequest<{ photos: string[] }>({
        entity: 'observationPhoto', id: photoId, method: 'POST', url: `/api/observations/${obsId}/photos`,
        blob: file, blobFieldName: 'file', blobFilename: file.name, extraFields: { id: photoId },
      });
      if (!queued) {
        setReportObservations(prev => prev.map(o => (o.id === obsId ? { ...o, photos: data!.photos } : o)));
        fetchAllObservations().catch(() => {});
      }
      // Hors-ligne, la photo est en file : pas d'URL serveur à afficher tant
      // qu'elle n'a pas été envoyée (photos est un simple tableau d'URL, pas
      // d'objet à marquer « en attente » comme pour les réunions/réserves —
      // voir CLAUDE.md « fiabiliser la synchro hors-ligne »).
    } catch (err) { console.error(err); }
  };

  // TCE d'abord, puis chaque lot (ou ensemble de lots), puis « Sans lot identifié ».
  const observationsByLot = useMemo(() => groupObservationsByLot(reportObservations, lots_list), [reportObservations, lots_list]);

  // Nouvelle attribution d'une observation : un autre lot (correction de l'entreprise), plusieurs lots, ou TCE.
  // L'observation change de groupe tout de suite ; la jointure `lot` du serveur est recalculée localement.
  const assignObservationLots = async (obsId: string, choice: LotChoice) => {
    const lot = lots_list.find(l => l.id === choice.lot_id);
    setReportObservations(prev => prev.map(o => (o.id === obsId ? {
      ...o, lot_id: choice.lot_id ?? undefined, lot_ids: choice.lot_ids, tce: choice.tce, contact_id: choice.contact_id ?? undefined,
      ...(choice.contact_ids ? { contact_ids: choice.contact_ids } : {}),
      pour_agence: choice.pour_agence,
      lot: lot ? { id: lot.id, lot_number: lot.lot_number, lot_title: lot.lot_title } : undefined,
    } : o)));
    try {
      await queuedJsonRequest({
        entity: 'observation', id: crypto.randomUUID(), method: 'PUT', url: `/api/observations/${obsId}`,
        body: { lot_id: choice.lot_id, lot_ids: choice.lot_ids, tce: choice.tce, contact_id: choice.contact_id, ...(choice.contact_ids ? { contact_ids: choice.contact_ids } : {}), pour_agence: choice.pour_agence },
      });
      setSaveError(false);
    } catch (err) {
      console.error(err);
      setSaveError(true);
      showToast((err as Error).message || "L'attribution n'a pas pu être enregistrée.", 'error', { duration: 6000 });
      fetchReportObservations();
    }
    fetchAllObservations().catch(() => {});
  };

  // Intervenants proposés pour la société d'une rubrique : entreprises des lots, puis autres intervenants de l'opération.
  const intervenantOptions = useMemo<IntervenantOption[]>(() => {
    const seen = new Set<string>();
    const out: IntervenantOption[] = [];
    const add = (value: string, detail: string) => {
      const name = value.trim();
      const key = name.toLowerCase();
      if (!name || seen.has(key)) return;
      seen.add(key);
      out.push({ value: name, label: name, detail });
    };
    for (const lot of lots_list) add((lot.contact_name || '').split(' - ')[0], `Lot ${lot.lot_number} ${lot.lot_title}`.trim());
    const contactById = new Map(contacts.map(c => [c.id, c]));
    for (const s of project.stakeholders_list || []) {
      const contact = s.contact_id ? contactById.get(s.contact_id) : undefined;
      add(contact ? contactLabel(contact) : s.name, s.role);
    }
    return out;
  }, [lots_list, contacts, project.stakeholders_list]);

  // Crée (ou retrouve) la fiche contact, l'ajoute aux intervenants de l'opération, puis la choisit comme société de la rubrique.
  const createIntervenant = async ({ name, role }: NewIntervenantInput) => {
    const noteId = newIntervenant?.noteId;
    const wanted = name.toLowerCase();
    let contact = contacts.find(c => contactLabel(c).toLowerCase() === wanted);
    if (!contact) {
      const id = crypto.randomUUID();
      await apiFetch(`/api/contacts`, { method: 'POST', body: JSON.stringify({ id, company_name: name, category: 'Entreprise' }) });
      contact = { id, company_name: name, first_name: '', last_name: '', category: 'Entreprise', name: '' } as unknown as Contact;
      onContactCreated?.(contact);
    }
    const current = project.stakeholders_list || [];
    if (!current.some(s => s.contact_id === contact!.id && s.role.toLowerCase() === role.toLowerCase())) {
      const res = await apiFetch<{ stakeholders: Omit<ProjectStakeholder, 'project_id'>[] }>(`/api/projects/${project.id}/stakeholders`, {
        method: 'PUT',
        body: JSON.stringify({ stakeholders: [...current.map(s => ({ id: s.id, name: s.name, role: s.role, contact_id: s.contact_id || null })), { name, role, contact_id: contact.id }] }),
      });
      onStakeholdersChange?.(res.stakeholders.map(s => ({ ...s, project_id: project.id })));
    }
    if (noteId) await saveNoteField(noteId, 'responsible_company', name);
    setNewIntervenant(null);
    showToast(`${name} ajouté aux intervenants du chantier.`, 'success', { duration: 5000 });
  };

  const generatePdf = async () => {
    if (!selectedReport) return;
    if (!settings) { showToast('Réglages du cabinet non chargés, réessayez dans un instant.', 'error'); return; }
    setIsGeneratingPdf(true);
    try {
      const { exportSiteReportToPDF } = await import('../lib/siteReportExport');
      await exportSiteReportToPDF(
        selectedReport,
        reportNotes,
        observationsByLot,
        { id: project.id, name: project.name, project_code: project.project_code, address: project.address, client: project.client },
        lots_list,
        project.stakeholders_list || [],
        contacts,
        settings,
        { decoupageLabel: etiquetteDecoupage(selectedReport, decoupage), decoupage: decoupageEffectif, includeRubriquePhotos: pdfRubriquePhotos, attachments: pdfAttachments, allReports: reports, previousOpenByLot: includePrevious ? previousOpenByLot : undefined, croquis: await loadCroquisForExport() },
      );
    } catch (error) {
      console.error('Error generating PDF:', error);
      showToast(error instanceof Error ? error.message : 'Le PDF n\'a pas pu être généré.', 'error', { duration: 6000 });
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  // ---- Sidebar stats (derived from existing data only — no invented metrics) ----
  const reserves = useMemo(() => allObservations.filter(o => o.type === 'reserve'), [allObservations]);
  const reservesOuvertes = useMemo(() => reserves.filter(o => o.statut !== 'Levée'), [reserves]);
  const reservesLevees = reserves.length - reservesOuvertes.length;
  const avancementDet = reserves.length > 0 ? Math.round((reservesLevees / reserves.length) * 100) : 0;
  const crDiffuses = reports.filter(r => r.statut === 'diffuse').length;
  const osEmisTravaux = ordresDeService.filter(o => (o.type === 'travaux' || !o.type) && o.status !== 'draft').length;
  const intemperies = reports.filter(r => isBadWeather(r.meteo)).length;
  const dernierCrDiffuse = [...reports].filter(r => r.statut === 'diffuse').sort((a, b) => (b.date || '').localeCompare(a.date || ''))[0];

  const tabs: { id: ChantierTab; label: string; icon: React.ComponentType<{ size?: number }> }[] = [
    { id: 'comptes-rendus', label: 'Comptes-rendus', icon: IconClipboardList },
    { id: 'reserves', label: 'Observations', icon: IconAlertTriangle },
    { id: 'entreprises', label: 'Entreprises', icon: IconBuilding },
    { id: 'os', label: 'OS & situations', icon: IconTools },
    ...(travauxModificatifsContent ? [{ id: 'travaux-modificatifs' as ChantierTab, label: t('travaux_modif_tab'), icon: IconFileDiff }] : []),
    { id: 'planning', label: 'Planning', icon: IconChartBar },
    { id: 'photos', label: 'Photos', icon: IconPhoto },
  ];

  // Sous 1024 px, les onglets dépassent la largeur : les deux sections du
  // quotidien restent en barre, les autres passent sous « Plus » (feuille en liste).
  const MOBILE_TAB_COUNT = 2;
  const MORE_TAB_ID = '__more';
  const primaryTabs = tabs.slice(0, MOBILE_TAB_COUNT);
  const overflowTabs = tabs.slice(MOBILE_TAB_COUNT);
  const activeOverflowTab = overflowTabs.find(tab => tab.id === activeTab);
  const openObservationsCount = countOpenObservations(allObservations);
  const mobileTabs = [
    ...primaryTabs.map(tab => ({
      id: tab.id as string,
      label: tab.label,
      badge: tab.id === 'reserves' && openObservationsCount > 0 ? String(openObservationsCount) : undefined,
    })),
    { id: MORE_TAB_ID, label: activeOverflowTab?.label ?? 'Plus', icon: IconDots, title: 'Autres sections du chantier' },
  ];

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="hidden lg:block rounded-xl p-4 sm:p-6" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)] mb-1">
              Phase DET · Direction de l'exécution des travaux
            </p>
            <h2 className="text-2xl font-bold text-[var(--tblr-text)]">Chantier</h2>
            <p className="text-sm text-[var(--tblr-muted)] mt-1 max-w-xl">
              Suivi de l'exécution : visites, comptes-rendus diffusés aux entreprises, observations et ordres de service.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsDecoupageOpen(true)}
              className="flex items-center gap-2 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-[var(--tblr-text)] px-3 py-2 rounded-lg text-sm font-bold transition"
            >
              <IconBuilding size={16} /> {aDecoupage
                ? `${batimentsActifs(decoupage).length} bât. · ${phasesActives(decoupage).length} phase${phasesActives(decoupage).length > 1 ? 's' : ''}`
                : 'Bâtiments et phases'}
            </button>
            <button
              onClick={() => setIsModalOpen(true)}
              className="flex items-center gap-2 bg-[var(--tblr-primary)] hover:brightness-90 text-white px-4 py-2 rounded-lg text-sm font-bold transition"
            >
              <IconPlus size={16} /> Nouveau compte-rendu
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-7 gap-4 mt-5">
          <StatPill label="Avancement DET" value={`${avancementDet} %`} />
          <StatPill label="Comptes-rendus" value={String(reports.length)} />
          <StatPill label="CR diffusés" value={String(crDiffuses)} />
          <StatPill label="Dernier CR diffusé" value={dernierCrDiffuse ? `n° ${dernierCrDiffuse.report_number}` : '—'} hint={dernierCrDiffuse?.date} />
          <StatPill
            label="Observations à lever"
            value={String(reservesOuvertes.length)}
            accent={reservesOuvertes.length > 0}
            hint={reservesOuvertes.length > 0 ? reservesOuvertes.slice(0, 3).map(o => o.texte).join(' · ') : undefined}
            title={reservesOuvertes.map(o => o.texte).join('\n') || undefined}
          />
          <StatPill label="OS émis" value={String(osEmisTravaux)} />
          <StatPill label="Intempéries cumulées" value={`${intemperies} j`} />
        </div>
      </div>

      {/* Tabs : restent visibles au défilement (collés en haut du conteneur qui défile) */}
      <div className="sticky top-0 z-20 -mx-1 px-1 py-2 bg-[var(--tblr-bg,var(--tblr-surface))]">
      {isDesktop ? (
        <PillTabs
          ariaLabel="Sections du chantier"
          tabs={tabs}
          activeId={activeTab}
          onChange={id => { setReviewOpenOnly(false); setActiveTab(id as ChantierTab); }}
        />
      ) : (
        <>
          <PillTabs
            className="w-full [&>button]:min-h-11 [&>button]:min-w-0 [&>button]:flex-1 [&>button]:justify-center [&>button]:gap-1 [&>button]:whitespace-normal [&>button]:px-2 [&>button]:text-xs"
            ariaLabel="Sections du chantier"
            tabs={mobileTabs}
            activeId={activeOverflowTab ? MORE_TAB_ID : activeTab}
            onChange={id => {
              if (id === MORE_TAB_ID) { setMoreSheetOpen(true); return; }
              setReviewOpenOnly(false);
              setActiveTab(id as ChantierTab);
            }}
          />
          <BottomSheet open={moreSheetOpen} onClose={() => setMoreSheetOpen(false)} title="Autres sections du chantier">
            {overflowTabs.map(tab => {
              const Icon = tab.icon;
              return (
                <SheetOption
                  key={tab.id}
                  selected={tab.id === activeTab}
                  onSelect={() => { setMoreSheetOpen(false); setReviewOpenOnly(false); setActiveTab(tab.id); }}
                >
                  <Icon size={18} />
                  {tab.label}
                </SheetOption>
              );
            })}
          </BottomSheet>
        </>
      )}
      </div>

      {/* Body */}
      <div>
        <div className="min-w-0">
          {activeTab === 'comptes-rendus' && (
            <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-4 items-start">
              <button
                type="button"
                onClick={() => setIsModalOpen(true)}
                className="lg:hidden min-h-11 flex items-center justify-center gap-2 bg-[var(--tblr-primary)] hover:brightness-90 text-white px-4 py-2 rounded-lg text-sm font-bold transition"
              >
                <IconPlus size={16} /> Nouveau compte-rendu
              </button>
              {/* Téléphone et tablette compacte : l'historique s'ouvre depuis une feuille. */}
              {!isDesktop && (
                <>
                  <button
                    type="button"
                    onClick={() => setCrSheetOpen(true)}
                    aria-haspopup="dialog" aria-expanded={crSheetOpen}
                    className="min-h-11 flex items-center justify-between gap-2 rounded-lg border border-[var(--tblr-border)] px-4 py-2 text-sm font-semibold text-[var(--tblr-text)]"
                    style={{ background: 'var(--tblr-surface)' }}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <IconListDetails size={16} aria-hidden="true" />
                      <span className="truncate">Tous les comptes-rendus</span>
                    </span>
                    <span className="shrink-0 text-xs text-[var(--tblr-muted)]">{reports.length}</span>
                  </button>
                  <BottomSheet open={crSheetOpen} onClose={() => setCrSheetOpen(false)} title="Comptes-rendus du chantier">
                    {aDecoupage && (
                      <div className="flex flex-wrap gap-2 px-2 pb-2">
                        <DecoupageFilters decoupage={decoupage} filtre={filtreDecoupage} onChange={setFiltreDecoupage} />
                      </div>
                    )}
                    {visibleReports.map(r => (
                      <SheetOption
                        key={r.id}
                        selected={selectedReportId === r.id}
                        onSelect={() => { setSelectedReportId(r.id); setCrSheetOpen(false); window.scrollTo({ top: 0 }); }}
                        trailing={
                          r.pendingSync
                            ? <span className="text-[0.6875rem] font-bold uppercase">en attente</span>
                            : <span className={cn('text-[0.6875rem] font-bold px-1.5 py-0.5 rounded-full', STATUT_CR_COLORS[r.statut || 'brouillon'])}>{STATUT_CR_LABELS[r.statut || 'brouillon']}</span>
                        }
                      >
                        <span className="min-w-0">
                          <span className="block">CR {r.report_number}</span>
                          <span className="block text-xs font-normal text-[var(--tblr-muted)]">
                            {r.date}{etiquetteDecoupage(r, decoupage) && ` · ${etiquetteDecoupage(r, decoupage)}`}
                          </span>
                        </span>
                      </SheetOption>
                    ))}
                    {visibleReports.length === 0 && (
                      <p className="p-4 text-sm text-[var(--tblr-muted)] italic text-center">
                        {reports.length === 0 ? 'Aucun compte-rendu.' : 'Aucun compte-rendu pour ce bâtiment ou cette phase.'}
                      </p>
                    )}
                  </BottomSheet>
                </>
              )}
              {/* CR list */}
              <div role="region" aria-label="Historique des comptes-rendus" className={cn('rounded-xl overflow-hidden', !isDesktop && 'hidden')} style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
                <div className="px-3 py-2 text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)] border-b border-[var(--tblr-border)]">
                  Comptes-rendus · {visibleReports.length}{visibleReports.length !== reports.length ? ` / ${reports.length}` : ''}
                </div>
                {aDecoupage && (
                  <div className="flex flex-wrap gap-2 p-2 border-b border-[var(--tblr-border)]">
                    <DecoupageFilters decoupage={decoupage} filtre={filtreDecoupage} onChange={setFiltreDecoupage} />
                  </div>
                )}
                <div className="max-h-[70dvh] overflow-y-auto">
                  {visibleReports.map(r => (
                    <button
                      key={r.id}
                      onClick={() => setSelectedReportId(r.id)}
                      className={cn(
                        'w-full text-left px-3 py-3 border-b border-[var(--tblr-border)] transition-colors',
                        selectedReportId === r.id ? 'bg-[var(--tblr-primary-lt)]' : 'hover:bg-zinc-50 dark:hover:bg-zinc-800/50'
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-sm text-[var(--tblr-text)]">CR {r.report_number}</span>
                        {r.pendingSync ? (
                          <span className="text-[0.6875rem] font-bold uppercase px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">en attente</span>
                        ) : (
                          <span className={cn('text-[0.6875rem] font-bold px-1.5 py-0.5 rounded-full', STATUT_CR_COLORS[r.statut || 'brouillon'])}>
                            {STATUT_CR_LABELS[r.statut || 'brouillon']}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[var(--tblr-muted)] mt-0.5">
                        {r.date}{etiquetteDecoupage(r, decoupage) && ` · ${etiquetteDecoupage(r, decoupage)}`}
                      </div>
                    </button>
                  ))}
                  {visibleReports.length === 0 && (
                    <p className="p-4 text-sm text-[var(--tblr-muted)] italic text-center">
                      {reports.length === 0 ? 'Aucun compte-rendu.' : 'Aucun compte-rendu pour ce bâtiment ou cette phase.'}
                    </p>
                  )}
                </div>
              </div>

              {/* CR detail */}
              {selectedReport ? (
                <div className="space-y-4 min-w-0">
                  <div className="rounded-xl p-4 sm:p-5" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex w-full min-w-0 items-center gap-2 sm:w-auto sm:gap-3">
                        <button
                          type="button" onClick={() => {
                            const idx = reports.findIndex(r => r.id === selectedReportId);
                            if (idx < reports.length - 1) setSelectedReportId(reports[idx + 1].id);
                          }}
                          disabled={reports.findIndex(r => r.id === selectedReportId) >= reports.length - 1}
                          aria-label="Compte-rendu plus ancien"
                          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-[var(--tblr-muted)] hover:text-[var(--tblr-text)] disabled:opacity-40"
                        ><IconChevronLeft size={18} /></button>
                        <div className="min-w-0 flex-1">
                          <h3 className="text-lg font-bold text-[var(--tblr-text)]">
                            Compte-rendu de visite n°{' '}
                            <input
                              type="number" min={1}
                              aria-label="Numéro du compte-rendu"
                              title="Modifier le numéro du compte-rendu"
                              className="w-16 bg-transparent border-b border-dashed border-[var(--tblr-border)] focus:border-[var(--tblr-primary)] outline-none font-bold text-lg text-center"
                              value={numberDraft}
                              onChange={e => setNumberDraft(e.target.value)}
                              onBlur={commitReportNumber}
                              onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                            />
                          </h3>
                          <span className={cn('text-[0.6875rem] font-bold px-1.5 py-0.5 rounded-full', STATUT_CR_COLORS[selectedReport.statut || 'brouillon'])}>
                            {STATUT_CR_LABELS[selectedReport.statut || 'brouillon']}
                          </span>
                        </div>
                        <button
                          type="button" onClick={() => {
                            const idx = reports.findIndex(r => r.id === selectedReportId);
                            if (idx > 0) setSelectedReportId(reports[idx - 1].id);
                          }}
                          disabled={reports.findIndex(r => r.id === selectedReportId) <= 0}
                          aria-label="Compte-rendu plus récent"
                          className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-md text-[var(--tblr-muted)] hover:text-[var(--tblr-text)] disabled:opacity-40"
                        ><IconChevronRight size={18} /></button>
                      </div>
                      <DecoupageSelects
                        decoupage={decoupage}
                        batimentId={selectedReport.batiment_id}
                        phaseId={selectedReport.phase_id}
                        onChange={patch => persistReport({ ...selectedReport, ...patch }).catch(err => { console.error(err); setSaveError(true); })}
                      />
                      <div role="group" aria-label="Actions du compte-rendu" className="flex min-w-0 flex-wrap items-center gap-2">
                        <button type="button" onClick={generatePdf} disabled={isGeneratingPdf}
                          className="flex min-h-11 lg:min-h-0 items-center gap-1.5 px-3 py-1.5 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 rounded-lg text-xs font-bold transition">
                          <IconFileDownload size={14} /> PDF
                        </button>
                        <button type="button" onClick={() => handleCreateReport(selectedReport)}
                          className="flex min-h-11 lg:min-h-0 items-center gap-1.5 px-3 py-1.5 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 rounded-lg text-xs font-bold transition">
                          <IconCopy size={14} /> Dupliquer
                        </button>
                        <button type="button" onClick={openDiffusion}
                          className="flex min-h-11 lg:min-h-0 items-center gap-1.5 px-3 py-1.5 bg-[var(--tblr-primary)] hover:brightness-90 text-white rounded-lg text-xs font-bold transition">
                          <IconSend size={14} /> {selectedReport.statut === 'diffuse' ? 'Rediffuser' : 'Diffuser'}
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4 mt-3 text-sm text-[var(--tblr-muted)]">
                      <input
                        type="date"
                        aria-label="Date du compte-rendu"
                        title="La météo suit la date du compte-rendu"
                        className="bg-transparent border-none outline-none"
                        value={selectedReport.date || ''}
                        onChange={e => changeReportDate(e.target.value)}
                      />
                      <span className="flex items-center gap-1"><IconCloud size={14} />
                        <input className="bg-transparent border-none outline-none w-28" aria-label="Météo"
                          value={selectedReport.meteo || ''} onChange={e => updateReportField('meteo', e.target.value)} />
                      </span>
                      <span className="flex items-center gap-1"><IconTemperature size={14} />
                        <input type="number" className="bg-transparent border-none outline-none w-14" aria-label="Température en degrés Celsius"
                          value={selectedReport.temperature ?? ''} onChange={e => updateReportField('temperature', parseInt(e.target.value) || 0)} />°C
                      </span>
                      <label className="flex items-center gap-1 text-xs">
                        Format PDF
                        <select aria-label="Format de page du PDF" className="bg-transparent border border-[var(--tblr-border)] rounded px-1 py-0.5"
                          value={selectedReport.pageFormat || 'portrait'}
                          onChange={e => updateReportField('pageFormat', e.target.value as SiteReport['pageFormat'])}>
                          <option value="portrait">Portrait</option>
                          <option value="landscape">Paysage</option>
                        </select>
                      </label>
                      <label className="flex items-center gap-1 text-xs">
                        <input type="checkbox" checked={pdfRubriquePhotos} onChange={e => changePdfRubriquePhotos(e.target.checked)} />
                        Photos des rubriques dans le PDF
                      </label>
                      <label className="flex items-center gap-1 text-xs" title="Imprime à la suite du compte-rendu, et ajoute au message de diffusion de chaque destinataire, les observations des comptes-rendus précédents qui ne sont pas encore levées">
                        <input type="checkbox" checked={includePrevious} onChange={e => changeIncludePrevious(e.target.checked)} />
                        Joindre les anciennes observations non levées{previousOpenObservations.length > 0 ? ` (${previousOpenObservations.length})` : ''}
                      </label>
                      <span className="flex flex-wrap items-center gap-1.5 text-xs">
                        <input ref={attachmentInputRef} type="file" multiple hidden
                          accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
                          onChange={e => { addPdfAttachments(e.target.files); e.target.value = ''; }} />
                        <button type="button" onClick={() => attachmentInputRef.current?.click()}
                          disabled={pdfAttachments.length >= MAX_ATTACHMENTS}
                          title="Ajouter à la suite du PDF un document : compte rendu OPC, notice, planning... (PDF, JPEG ou PNG)"
                          className="inline-flex items-center gap-1 text-[var(--tblr-primary)] hover:underline disabled:opacity-50 disabled:no-underline">
                          <IconPaperclip size={13} /> Joindre un document au PDF
                        </button>
                        {pdfAttachments.map((file, i) => (
                          <span key={`${file.name}-${i}`} className="inline-flex items-center gap-1 rounded border border-[var(--tblr-border)] px-1.5 py-0.5">
                            <span className="max-w-[12rem] truncate" title={file.name}>{file.name}</span>
                            <button type="button" aria-label={`Retirer ${file.name}`} onClick={() => removePdfAttachment(i)}
                              className="text-[var(--tblr-muted)] hover:text-[var(--tblr-text)]"><IconX size={12} /></button>
                          </span>
                        ))}
                      </span>
                      <button
                        onClick={() => refreshWeather(selectedReport)}
                        disabled={weatherLoading || !project.address}
                        title={project.address ? 'Actualiser la météo pour la date du compte-rendu' : "Renseignez l'adresse de l'affaire (onglet INFOS) pour récupérer la météo"}
                        className="flex items-center gap-1 text-xs text-[var(--tblr-primary)] hover:underline disabled:opacity-50 disabled:no-underline"
                      >
                        <IconRefresh size={13} className={weatherLoading ? 'animate-spin' : ''} /> Actualiser
                      </button>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
                      <MiniStat label="Présents" value={String((selectedReport.attendance || []).filter(a => a.present).length)} />
                      <MiniStat label="Absents/Excusés" value={String((selectedReport.attendance || []).filter(a => !a.present && a.status !== 'NC').length)} />
                      <MiniStat label="Observations" value={String(reportObservations.length)} />
                      <MiniStat label="À lever (ouv./tot.)" value={`${reportObservations.filter(o => o.type === 'reserve' && o.statut !== 'Levée').length}/${reportObservations.filter(o => o.type === 'reserve').length}`} />
                    </div>
                  </div>

                  {/* Présence des intervenants (page de garde du CR) */}
                  <Section id="intervenants" title="Présence des intervenants" icon={IconUsers}
                    action={(project.stakeholders_list || []).length > 1 ? (
                      <label className="flex items-center gap-2 text-xs text-[var(--tblr-muted)]">
                        <span className="font-bold uppercase tracking-wider text-[0.6875rem]">Classer par</span>
                        <select
                          aria-label="Classement des intervenants"
                          className="p-1.5 rounded-lg border border-[var(--tblr-border)] bg-transparent text-xs text-[var(--tblr-text)]"
                          value={intervenantSort}
                          onChange={e => changeIntervenantSort(e.target.value as 'liste' | 'entite' | 'role' | 'nom')}
                        >
                          <option value="liste">Ordre de la fiche</option>
                          <option value="entite">Entité (regroupé)</option>
                          <option value="role">Rôle</option>
                          <option value="nom">Nom</option>
                        </select>
                      </label>
                    ) : undefined}
                  >
                    {(project.stakeholders_list || []).length === 0 && (
                      <p className="text-sm text-[var(--tblr-muted)] italic py-2 text-center">
                        Aucun intervenant renseigné — ajoutez le groupement (MOA, AMO, MOE, CT, CSPS...) depuis l'onglet Infos de l'affaire.
                      </p>
                    )}
                    <div className="overflow-x-auto">
                      <table className="min-w-full text-sm">
                        <tbody>
                          {(() => {
                            // Entité : société du contact, à défaut la mention entre parenthèses du rôle.
                            const entiteDe = (s: ProjectStakeholder) => {
                              const contact = s.contact_id ? contacts.find(c => c.id === s.contact_id) : undefined;
                              return (contact?.company_name || s.role.match(/\(([^)]+)\)\s*$/)?.[1] || '').trim();
                            };
                            const cmp = (a: string, b: string) => a.localeCompare(b, 'fr', { sensitivity: 'base' });
                            const base = (project.stakeholders_list || []).map(s => ({ s, entite: entiteDe(s) }));
                            const tries = intervenantSort === 'liste' ? base : [...base].sort((x, y) => {
                              if (intervenantSort === 'nom') return cmp(x.s.name, y.s.name);
                              if (intervenantSort === 'role') return cmp(x.s.role, y.s.role) || cmp(x.s.name, y.s.name);
                              // Entité : les sans entité en dernier, puis rôle et nom à l'intérieur du groupe.
                              if (!x.entite !== !y.entite) return x.entite ? -1 : 1;
                              return cmp(x.entite, y.entite) || cmp(x.s.role, y.s.role) || cmp(x.s.name, y.s.name);
                            });
                            return tries.map(({ s, entite }, i) => {
                            const idx = stakeholderAttendanceIndex(s);
                            const row = idx >= 0 ? selectedReport.attendance![idx] : undefined;
                            const contact = s.contact_id ? contacts.find(c => c.id === s.contact_id) : undefined;
                            const nouveauGroupe = intervenantSort === 'entite' && (i === 0 || tries[i - 1].entite !== entite);
                            const taille = nouveauGroupe ? tries.filter(t => t.entite === entite).length : 0;
                            const status: PresenceStatus = row ? (row.status || (row.present ? 'P' : row.excused ? 'AE' : 'ANE')) : 'P';
                            return (
                              <React.Fragment key={s.id}>
                              {nouveauGroupe && (
                                <tr>
                                  <th colSpan={2} className="pt-4 pb-1 text-left text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)] border-b border-[var(--tblr-border)]">
                                    {entite || 'Sans entité'} <span className="font-normal normal-case tracking-normal">({taille})</span>
                                  </th>
                                </tr>
                              )}
                              <tr className="border-b border-[var(--tblr-border)] last:border-0">
                                <td className="py-2 pr-2">
                                  <div className="font-semibold text-[var(--tblr-text)]">{s.role}</div>
                                  <div className="text-xs text-[var(--tblr-muted)]">
                                    {[s.name, contact?.company_name].filter(Boolean).join(' — ')}
                                  </div>
                                </td>
                                <td className="py-2 text-right whitespace-nowrap">
                                  <select
                                    className="p-1.5 rounded-lg border border-[var(--tblr-border)] bg-transparent text-xs"
                                    value={status}
                                    onFocus={() => ensureStakeholderAttendance(s)}
                                    onChange={e => {
                                      if (idx < 0) { ensureStakeholderAttendance(s); return; }
                                      setAttendanceStatus(idx, e.target.value as PresenceStatus);
                                    }}
                                  >
                                    {(Object.keys(PRESENCE_LABELS) as PresenceStatus[]).map(v => (
                                      <option key={v} value={v}>{PRESENCE_LABELS[v]}</option>
                                    ))}
                                  </select>
                                  <label className="ml-3 inline-flex items-center gap-1 text-xs text-[var(--tblr-muted)]">
                                    <input
                                      type="checkbox"
                                      checked={!!row?.diffusion}
                                      onFocus={() => ensureStakeholderAttendance(s)}
                                      onChange={e => { if (idx < 0) return; setAttendance(idx, { diffusion: e.target.checked }); }}
                                    /> Diffusion
                                  </label>
                                </td>
                              </tr>
                              </React.Fragment>
                            );
                            });
                          })()}
                        </tbody>
                      </table>
                    </div>
                  </Section>

                  {/* Présence & suivi des lots (page 2 du CR) */}
                  <Section id="presence" title="Présence & suivi des lots" icon={IconBuilding}
                    action={
                      <div className="flex w-full sm:w-auto flex-wrap items-center justify-between sm:justify-end gap-x-3 gap-y-2 sm:gap-x-4">
                        <label className="flex min-w-0 items-center gap-2">
                          <span className="text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">
                            <span className="sm:hidden">Convocation</span>
                            <span className="hidden sm:inline">Heure par défaut</span>
                          </span>
                          <DraftInput
                            type="time"
                            aria-label="Heure de convocation par défaut, tous les lots"
                            title="Heure de convocation de tous les lots, modifiable pour chacun"
                            className="w-36 max-w-full min-h-11 lg:min-h-0 rounded-md border border-[var(--tblr-border)] bg-[var(--tblr-surface)] px-2.5 py-1.5 text-sm text-[var(--tblr-text)] focus:border-[var(--tblr-primary)] outline-none"
                            value={heureDefaut}
                            onCommit={v => updateReportField('heure_convocation', v && HEURE_VALIDE.test(v) ? v : null)}
                          />
                        </label>
                        <button type="button" onClick={() => setIntemperiesOpen(true)}
                          className="inline-flex shrink-0 min-h-11 lg:min-h-0 items-center justify-center gap-1.5 rounded-lg border border-[var(--tblr-border)] px-3 py-1.5 text-xs font-bold text-[var(--tblr-text)] hover:bg-[var(--tblr-surface-2)]">
                          <IconPlus size={14} /> Intempérie
                        </button>
                      </div>
                    }
                  >
                    {lots_list.length === 0 && (
                      <p className="text-sm text-[var(--tblr-muted)] italic py-2 text-center">Aucun lot renseigné pour ce projet.</p>
                    )}
                    {!wideTracking ? (
                      <LotTrackingCards
                        lots={lots_list}
                        statusLabels={PRESENCE_LABELS}
                        getStatus={lotStatus}
                        onStatus={changeLotStatus}
                        getTracking={lotId => (selectedReport.lot_tracking || []).find(x => x.lot_id === lotId)}
                        onTrack={setLotTracking}
                        batiments={batimentsChantier}
                        retardCumule={retardCumuleDuLot}
                        onOpenPenalites={setPenaliteLotId}
                        allowLotConvocation={canEditLotConvocation}
                        heureDefaut={heureDefaut}
                      />
                    ) : (
                    <div role="region" aria-label="Tableau du suivi des lots" tabIndex={0} className="relative min-w-0 overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[var(--tblr-primary)]">
                      <table className="min-w-full text-sm">
                        <thead className="text-[var(--tblr-muted)] text-[0.6875rem] font-bold uppercase tracking-wider">
                          <tr>
                            <th className="text-left py-1.5 pr-2">Lot / Entreprise</th>
                            <th className="text-left py-1.5 pr-2">Statut</th>
                            <th className="text-left py-1.5 pr-2">Effectif</th>
                            <th className="text-center py-1.5 pr-2">Retard sem. (j)</th>
                            <th className="text-center py-1.5 pr-2" title="Somme des retards de la semaine de tous les comptes-rendus">Retard cumulé (j)</th>
                            <th className="text-left py-1.5 pr-2">Pénalités</th>
                            <th className="text-center py-1.5 pr-2">Convoqué suiv.</th>
                            <th className="text-left py-1.5 pr-2">Lieu</th>
                            <th className="text-left py-1.5 pr-2">Heure</th>
                            {batimentsChantier.length > 1 && <th className="text-left py-1.5" title="Bâtiments concernés par le lot">{codesBatiments}</th>}
                          </tr>
                        </thead>
                        <tbody>
                          {lots_list.map(lot => {
                            const idx = (selectedReport.attendance || []).findIndex(a => a.role === lot.lot_title);
                            const row = idx >= 0 ? selectedReport.attendance![idx] : undefined;
                            const status: PresenceStatus = row ? (row.status || (row.present ? 'P' : row.excused ? 'AE' : 'ANE')) : 'P';
                            const t = (selectedReport.lot_tracking || []).find(x => x.lot_id === lot.id);
                            return (
                              <tr key={lot.id} className="border-b border-[var(--tblr-border)] last:border-0">
                                <td className="py-2 pr-2">
                                  <div className="font-semibold text-[var(--tblr-text)]">{lot.contact_name?.split(' - ')[0]}</div>
                                  <div className="text-xs text-[var(--tblr-muted)]">{lot.lot_number} — {lot.lot_title}</div>
                                  {joursIntemperies(t) > 0 && (
                                    <div className="mt-0.5 text-xs text-[var(--tblr-muted)]">{joursIntemperies(t)} j d'intempéries</div>
                                  )}
                                </td>
                                <td className="py-2 pr-2 whitespace-nowrap">
                                  <select
                                    className="p-1.5 rounded-lg border border-[var(--tblr-border)] bg-transparent text-xs"
                                    aria-label={`Statut de présence, ${lot.lot_title}`}
                                    value={status}
                                    onChange={e => changeLotStatus(lot, e.target.value as PresenceStatus)}
                                  >
                                    {(Object.keys(PRESENCE_LABELS) as PresenceStatus[]).map(v => (
                                      <option key={v} value={v}>{PRESENCE_LABELS[v]}</option>
                                    ))}
                                  </select>
                                </td>
                                <td className="py-2 pr-2">
                                  <DraftInput type="number" min={0} aria-label={`Effectif, ${lot.lot_title}`}
                                    className="w-16 p-1 rounded border border-[var(--tblr-border)] bg-transparent text-xs"
                                    value={t?.effectif != null ? String(t.effectif) : ''}
                                    onCommit={v => setLotTracking(lot.id, { effectif: parseDays(v) })} />
                                </td>
                                <td className="py-2 pr-2 text-center">
                                  <DraftInput type="number" min={0} aria-label={`Retard de la semaine en jours, ${lot.lot_title}`}
                                    className="w-16 p-1 rounded border border-[var(--tblr-border)] bg-transparent text-xs text-center"
                                    value={t?.retard_semaine != null ? String(t.retard_semaine) : ''}
                                    onCommit={v => setLotTracking(lot.id, { retard_semaine: parseDays(v) })} />
                                </td>
                                <td className="py-2 pr-2 text-center">
                                  <output
                                    aria-label={`Retard cumulé en jours, ${lot.lot_title}, calculé`}
                                    title="Somme des retards de la semaine de tous les comptes-rendus"
                                    className="inline-block min-w-12 rounded bg-[var(--tblr-surface-2)] px-2 py-1 text-xs font-semibold text-[var(--tblr-text)]"
                                  >
                                    {retardCumuleDuLot(lot.id)}
                                  </output>
                                </td>
                                <td className="py-2 pr-2">
                                  <button type="button" onClick={() => setPenaliteLotId(lot.id)}
                                    aria-label={`Ajouter une pénalité, ${lot.lot_title}`}
                                    className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[var(--tblr-border)] px-2 text-xs font-semibold text-[var(--tblr-text)] hover:bg-[var(--tblr-surface-2)] pointer-coarse:min-h-11">
                                    <IconPlus size={14} /> Pénalité
                                  </button>
                                  {resumePenalites(t) && <div className="mt-1 text-xs text-[var(--tblr-muted)] whitespace-nowrap">{resumePenalites(t)}</div>}
                                </td>
                                <td className="py-2 pr-2 text-center">
                                  <input type="checkbox" aria-label={`Convoqué à la prochaine réunion, ${lot.lot_title}`} checked={!!t?.convoque_reunion_suivante} onChange={e => setLotTracking(lot.id, { convoque_reunion_suivante: e.target.checked })} />
                                </td>
                                <td className="py-2 pr-2">
                                  <DraftInput aria-label={`Lieu de la réunion, ${lot.lot_title}`}
                                    className="w-28 p-1 rounded border border-[var(--tblr-border)] bg-transparent text-xs"
                                    value={t?.lieu ?? DEFAULT_LIEU}
                                    onCommit={v => setLotTracking(lot.id, { lieu: v.trim() || DEFAULT_LIEU })} />
                                </td>
                                <td className="py-2">
                                  <DraftInput type="time" aria-label={`Heure de convocation, ${lot.lot_title}`}
                                    className="w-24 p-1 rounded border border-[var(--tblr-border)] bg-transparent text-xs"
                                    title={heureDefaut ? `Heure par défaut : ${heureDefaut}` : undefined}
                                    value={t?.heure || heureDefaut || ''}
                                    onCommit={v => setLotTracking(lot.id, { heure: v && v !== heureDefaut ? v : undefined })} />
                                </td>
                                {batimentsChantier.length > 1 && (
                                  <td className="py-2">
                                    <div className="flex items-center gap-3" role="group" aria-label={`Bâtiments concernés, ${lot.lot_title}`}>
                                      {batimentsChantier.map(b => (
                                        <label key={b.id} title={b.libelle || reperBatiment(b)} className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--tblr-text)] pointer-coarse:min-h-11">
                                          <input
                                            type="checkbox"
                                            className="size-4 pointer-coarse:size-5"
                                            checked={batimentsDuLot(t, batimentsChantier).includes(b.id)}
                                            onChange={e => setLotTracking(lot.id, { batiment_ids: basculerBatiment(t, b.id, e.target.checked, batimentsChantier), concerned: undefined })}
                                          />
                                          {reperBatiment(b)}
                                        </label>
                                      ))}
                                    </div>
                                  </td>
                                )}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                    )}
                  </Section>

                  {penaliteLotId && (() => {
                    const lot = lots_list.find(l => l.id === penaliteLotId);
                    if (!lot) return null;
                    return (
                      <LotEventsDialog
                        lotLabel={[lot.contact_name?.split(' - ')[0], `${lot.lot_number} ${lot.lot_title}`].filter(Boolean).join(' · ')}
                        tracking={(selectedReport.lot_tracking || []).find(x => x.lot_id === lot.id)}
                        onChange={patch => setLotTracking(lot.id, patch)}
                        onClose={() => setPenaliteLotId(null)}
                      />
                    );
                  })()}
                  {intemperiesOpen && (
                    <IntemperiesDialog
                      lots={lots_list}
                      tracking={selectedReport.lot_tracking || []}
                      reportDate={selectedReport.date}
                      onChange={mutateLotTracking}
                      onClose={() => setIntemperiesOpen(false)}
                    />
                  )}

                  {/* Rubriques personnalisées (corps administratif du CR) */}
                  <MeetingRecordingPanel kind="siteReport" parentId={selectedReport.id} onInsert={async (text, id) => {
                    const report = selectedReport;
                    const body = {
                      id, category: 'Notes de réunion', text, note_number: reportNotes.length + 1,
                      issue_date: report.date, status: 'open' as const,
                    };
                    const { queued, data } = await queuedJsonRequest<SiteReportNote>({
                      entity: 'siteReportNote', id, method: 'POST', url: `/api/reports/${report.id}/notes`, body,
                    });
                    const created: SiteReportNote = queued || !data ? { ...body, report_id: report.id } : data;
                    if (selectedReportIdRef.current === report.id) setReportNotes(prev => [...prev.filter(n => n.id !== id), created]);
                    db.siteReportNotesCache.put(created).catch(() => {});
                  }} />
                  <Section id="rubriques"
                    title="Rubriques"
                    icon={IconListDetails}
                    action={
                      <div className="flex items-center gap-2 w-full sm:w-auto">
                        <input
                          className="min-w-0 flex-1 sm:flex-none text-sm sm:text-xs px-2.5 py-2 sm:py-1.5 rounded-lg border border-[var(--tblr-border)] bg-transparent sm:w-40"
                          placeholder="Nouvelle rubrique..."
                          value={newRubriqueName}
                          onChange={e => setNewRubriqueName(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter') addRubrique(); }}
                        />
                        <button type="button" onClick={addRubrique}
                          className="shrink-0 flex items-center gap-1.5 px-3 py-2 sm:py-1.5 bg-[var(--tblr-primary)] hover:brightness-90 text-white rounded-lg text-xs font-bold transition">
                          <IconPlus size={14} /> Ajouter
                        </button>
                      </div>
                    }
                  >
                    {rubriquesByCategory.length === 0 && (
                      <p className="text-sm text-[var(--tblr-muted)] italic py-4 text-center">Aucune rubrique pour ce compte-rendu.</p>
                    )}
                    <div className="space-y-4">
                      {rubriquesByCategory.map(([category, items]) => (
                        <div key={category}>
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <DraftInput
                              aria-label={`Nom de la rubrique ${category}`}
                              title="Modifier le nom de la rubrique"
                              className="min-w-0 flex-1 bg-transparent border-b border-transparent hover:border-[var(--tblr-border)] focus:border-[var(--tblr-primary)] outline-none text-sm font-bold uppercase tracking-wide text-[var(--tblr-text)] pointer-coarse:min-h-11"
                              value={category}
                              onCommit={v => renameRubrique(category, v)} />
                            <button type="button" onClick={() => addRubriqueEntry(category)}
                              className="text-xs font-semibold text-[var(--tblr-primary)] hover:underline">
                              + Entrée
                            </button>
                          </div>
                          <div className="space-y-1.5">
                            {[...items].sort((a, b) => (a.issue_date || '').localeCompare(b.issue_date || '')).map(n => (
                              <RubriqueRow key={n.id} note={n} intervenants={intervenantOptions} onCreateIntervenant={(query, noteId) => setNewIntervenant({ query, noteId })} onSave={saveNoteField} onDelete={deleteNote} onUploadPhoto={uploadNotePhoto} onRemovePhoto={removeNotePhoto} />
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </Section>

                  {/* Observations par lot */}
                  <Section id="observations"
                    title="Observations par lot"
                    icon={IconClipboardList}
                    action={
                      <div className="flex flex-wrap items-center gap-2">
                        <select aria-label="Lot de la nouvelle observation" value={newObsLotId} onChange={e => setNewObsLotId(e.target.value)}
                          className="text-xs px-2 py-1.5 rounded-lg border border-[var(--tblr-border)] bg-transparent max-w-[11rem]">
                          <option value="">Sans lot</option>
                          {lots_list.map(l => <option key={l.id} value={l.id}>{l.lot_number} · {l.lot_title}</option>)}
                        </select>
                        {/* Invisibles tant que l'affaire n'a ni bâtiment ni phase. */}
                        <DecoupageSelects
                          decoupage={decoupage}
                          batimentId={'batiment_id' in newObsDecoupage ? newObsDecoupage.batiment_id : selectedReport.batiment_id}
                          phaseId={'phase_id' in newObsDecoupage ? newObsDecoupage.phase_id : selectedReport.phase_id}
                          onChange={patch => setNewObsDecoupage(prev => ({ ...prev, ...patch }))}
                          className="contents" />
                        <button type="button" onClick={() => addObservation('observation')}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--tblr-primary)] hover:brightness-90 text-white rounded-lg text-xs font-bold transition">
                          <IconPlus size={14} /> Ajouter une observation
                        </button>
                      </div>
                    }
                  >
                    {countOpenObservations(allObservations) > 0 && (
                      <button type="button" onClick={() => { setReviewOpenOnly(true); setActiveTab('reserves'); }}
                        className="mb-3 inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300 hover:brightness-95"
                        title="Ouvrir l'onglet Observations, filtré sur les observations non levées">
                        <IconAlertTriangle size={14} /> {countOpenObservations(allObservations)} observation{countOpenObservations(allObservations) > 1 ? 's' : ''} non levée{countOpenObservations(allObservations) > 1 ? 's' : ''} sur l'opération
                        <span aria-hidden="true">→</span>
                      </button>
                    )}
                    {saveError && (
                      <div className="flex items-center justify-between gap-3 mb-3 px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 text-xs text-amber-700 dark:text-amber-300">
                        <span>Une modification n'a pas pu être enregistrée (connexion interrompue). Rafraîchissez avant de reprendre votre saisie.</span>
                        <button
                          onClick={() => { setSaveError(false); fetchReportObservations(); }}
                          className="shrink-0 px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white font-bold transition"
                        >
                          Rafraîchir
                        </button>
                      </div>
                    )}
                    {observationsByLot.length === 0 && (
                      <p className="text-sm text-[var(--tblr-muted)] italic py-4 text-center">Aucune observation saisie pour ce compte-rendu.</p>
                    )}
                    <div className="space-y-4">
                      {observationsByLot.map(group => (
                        <div key={group.key}>
                          <div className="flex items-center gap-2 text-sm font-bold text-[var(--tblr-text)] mb-2">
                            {group.title} {group.entreprise && <span className="text-xs font-normal text-[var(--tblr-muted)]">{group.entreprise}</span>}
                          </div>
                          <div className="space-y-1.5">
                            {group.items.map(o => (
                              <ObservationRow key={o.id} obs={o} lots={lots_list} onAssignLots={assignObservationLots} onSave={saveObservationField} onUploadPhoto={uploadObservationPhoto} />
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </Section>

                  {/* Décisions de la maîtrise d'œuvre */}
                  <Section id="decisions"
                    title="Décisions de la maîtrise d'œuvre"
                    action={
                      <button type="button" onClick={addDecision}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 rounded-lg text-xs font-bold transition">
                        <IconPlus size={14} /> Ajouter
                      </button>
                    }
                  >
                    {(selectedReport.decisions || []).length === 0 && (
                      <p className="text-sm text-[var(--tblr-muted)] italic py-2 text-center">Aucune décision consignée.</p>
                    )}
                    <div className="space-y-2">
                      {(selectedReport.decisions || []).map((d, i) => (
                        <DecisionRow key={i} decision={d} onChange={patch => updateDecision(i, patch)} onRemove={() => removeDecision(i)} />
                      ))}
                    </div>
                  </Section>

                  {/* Croquis : schéma rapide, sur feuille blanche ou par-dessus un plan ou une photo */}
                  <Section id="croquis" title="Croquis" icon={IconPencil}>
                    <CroquisPanel
                      parent={{ kind: 'siteReport', id: selectedReport.id, projectId: project.id, pending: selectedReport.pendingSync }}
                      readOnly={Boolean(project.archived_at)}
                    />
                  </Section>

                  {/* Reportage photo */}
                  <Section id="photos" title="Reportage photo" icon={IconCamera}>
                    {(() => {
                      const photos = reportObservations.flatMap(o => o.photos || []);
                      if (photos.length === 0) return <p className="text-sm text-[var(--tblr-muted)] italic py-2 text-center">Aucune photo pour ce compte-rendu.</p>;
                      return (
                        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2">
                          {photos.map((url, i) => (
                            <SignedPhotoButton
                              key={i}
                              src={url}
                              label={`Ouvrir la photo ${i + 1} du compte-rendu n° ${selectedReport.report_number}`}
                              className="block aspect-square rounded-lg overflow-hidden bg-zinc-100 dark:bg-zinc-800"
                              frameClassName="h-full w-full"
                              imageClassName="w-full h-full object-cover"
                            />
                          ))}
                        </div>
                      );
                    })()}
                  </Section>

                  {/* Réserve la place de la barre fixe du bas (téléphone) pour que la dernière section reste atteignable. */}
                  <div className="h-16 md:hidden" aria-hidden="true" />
                  <QuickCaptureBar onAddObservation={() => { void addObservation('observation'); }} onCapturePhoto={file => { void captureObservationPhoto(file); }} />
                </div>
              ) : (
                <div className="rounded-xl p-10 text-center text-[var(--tblr-muted)] italic" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
                  Sélectionnez ou créez un compte-rendu.
                </div>
              )}
            </div>
          )}

          {activeTab === 'reserves' && (
            <ObservationsTable key={reviewOpenOnly ? 'open' : 'all'} projectId={project.id} lots={lots_list} decoupage={decoupage} project={{ name: project.name, project_code: project.project_code, address: project.address, client: project.client }} defaultType="reserve" onReservesChanged={onReservesChanged} initialOpenOnly={reviewOpenOnly}
              onChanged={() => { fetchAllObservations().catch(() => {}); fetchReportObservations().catch(() => {}); }} />
          )}

          {activeTab === 'entreprises' && <EntreprisesTab projectId={project.id} lots_list={lots_list} observations={allObservations} onObservationsChange={() => { void fetchAllObservations(); }} />}

          {activeTab === 'os' && osSituationsContent}

          {activeTab === 'travaux-modificatifs' && travauxModificatifsContent}

          {activeTab === 'planning' && <PlanningChantierTab project={project} lots={lots_list} settings={settings} showToast={showToast} />}

          {activeTab === 'photos' && <PhotosTab observations={allObservations} reports={reports} />}
        </div>

      </div>

      <Toast toast={toast} />
      <DiffusionDialog
        open={diffusionOpen}
        reportNumber={selectedReport?.report_number ?? ''}
        alreadyDiffused={selectedReport?.statut === 'diffuse'}
        recipients={diffusionRecipients}
        busy={false}
        draft={diffusionDraft}
        result={diffusionResult}
        error={diffusionError}
        includePrevious={includePrevious}
        previousCount={previousOpenObservations.length}
        onIncludePreviousChange={changeIncludePrevious}
        defaultSubject={diffusionDefaultSubject}
        onSend={(ids, custom) => void sendDiffusion(ids, custom)}
        onClose={() => setDiffusionOpen(false)}
      />

      <NewIntervenantDialog
        open={!!newIntervenant}
        initialName={newIntervenant?.query ?? ''}
        knownNames={contacts.map(c => contactLabel(c)).filter(Boolean)}
        onSubmit={createIntervenant}
        onClose={() => setNewIntervenant(null)}
      />

      {isDecoupageOpen && (
        <DecoupagePanelChantier decoupage={decoupage} projectId={project.id} onSave={saveDecoupage} onClose={() => setIsDecoupageOpen(false)} />
      )}

      {/* New CR modal */}
      {isModalOpen && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50" onClick={() => setIsModalOpen(false)}>
          <div className="bg-white dark:bg-zinc-900 p-6 rounded-xl w-full max-w-md" onClick={e => e.stopPropagation()}>
            <h3 className="text-lg font-bold mb-4 dark:text-white">Nouveau compte-rendu</h3>
            <label className="block text-sm font-bold mb-1 dark:text-zinc-300">Date de la visite</label>
            <input type="date" className="w-full p-2 border rounded-lg mb-4 dark:bg-zinc-800 dark:border-zinc-700 dark:text-white"
              value={newReportDate} onChange={e => setNewReportDate(e.target.value)} />
            <DecoupageSelects className="flex flex-wrap gap-2 mb-4" decoupage={decoupage}
              batimentId={newReportDecoupage.batiment_id} phaseId={newReportDecoupage.phase_id}
              onChange={patch => setNewReportDecoupage(prev => ({ ...prev, ...patch }))} />
            {project.address && (
              <div className="mb-4 p-3 bg-zinc-50 dark:bg-zinc-800 rounded-lg border border-zinc-200 dark:border-zinc-700 text-sm">
                {weatherLoading ? 'Récupération météo...' : fetchedWeather ? `${fetchedWeather.meteo} — ${fetchedWeather.temperature}°C` : 'Météo indisponible'}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setIsModalOpen(false)} className="px-4 py-2 text-sm font-semibold dark:text-zinc-300">Annuler</button>
              <button
                onClick={() => handleCreateReport()}
                disabled={weatherLoading}
                title={weatherLoading ? 'Récupération de la météo en cours...' : undefined}
                className="px-4 py-2 bg-[var(--tblr-primary)] hover:brightness-90 disabled:opacity-50 text-white rounded-lg text-sm font-bold"
              >
                Créer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StatPill({ label, value, accent, hint, title }: { label: string; value: string; accent?: boolean; hint?: string; title?: string }) {
  return (
    <div className="min-w-0" title={title}>
      <p className="text-[0.6875rem] font-bold uppercase tracking-wider text-[var(--tblr-muted)]">{label}</p>
      <p className={cn('text-xl font-bold', accent ? 'text-red-600 dark:text-red-400' : 'text-[var(--tblr-text)]')}>{value}</p>
      {hint && <p className="text-[0.6875rem] text-[var(--tblr-muted)] truncate">{hint}</p>}
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-[var(--tblr-surface-2)] p-2.5 text-center">
      <p className="text-lg font-bold text-[var(--tblr-text)]">{value}</p>
      <p className="text-[0.6875rem] uppercase tracking-wider text-[var(--tblr-muted)]">{label}</p>
    </div>
  );
}

function PhotosTab({ observations, reports }: { observations: Observation[]; reports: SiteReport[] }) {
  const items = observations.flatMap(o =>
    (o.photos || []).map(url => ({ url, obs: o, report: reports.find(r => r.id === o.created_report_id) }))
  );
  if (items.length === 0) {
    return <p className="text-sm text-[var(--tblr-muted)] italic py-8 text-center">Aucune photo pour ce projet.</p>;
  }
  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
      {items.map((item, i) => (
        <SignedPhotoButton
          key={i}
          src={item.url}
          label={`Ouvrir la photo ${i + 1}${item.report ? ` du compte-rendu n° ${item.report.report_number}` : ''}${item.obs.lot?.lot_title ? ` — ${item.obs.lot.lot_title}` : ''}`}
          className="block text-left rounded-lg overflow-hidden"
          style={{ border: '1px solid var(--tblr-border)' }}
          frameClassName="aspect-square bg-zinc-100 dark:bg-zinc-800"
          imageClassName="w-full h-full object-cover"
          caption={item.report ? `CR ${item.report.report_number} ${item.obs.lot?.lot_title || ''}` : (item.obs.lot?.lot_title || '')}
        />
      ))}
    </div>
  );
}

function SignedPhotoButton({
  src,
  label,
  className,
  style,
  frameClassName,
  imageClassName,
  caption,
}: {
  src: string;
  label: string;
  className: string;
  style?: React.CSSProperties;
  frameClassName: string;
  imageClassName: string;
  caption?: string;
}) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const handleClick = () => {
    if (failed) {
      setFailed(false);
      setAttempt(current => current + 1);
      return;
    }
    openSignedUrl(src);
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      aria-label={failed ? `${label} — photo indisponible. Réessayer.` : label}
      className={className}
      style={style}
    >
      <div className={frameClassName}>
        {failed ? (
          <div role="status" className="flex h-full w-full flex-col items-center justify-center gap-1 p-3 text-center text-xs text-[var(--tblr-muted)]">
            <IconPhoto size={20} aria-hidden="true" />
            <span>Photo indisponible</span>
            <span className="font-semibold text-[var(--tblr-primary)] underline underline-offset-2">Réessayer</span>
          </div>
        ) : (
          <SignedImage
            key={attempt}
            src={src}
            alt=""
            deferUntilVisible
            onLoadError={() => setFailed(true)}
            className={imageClassName}
          />
        )}
      </div>
      {caption && <div className="truncate p-2 text-[0.6875rem] text-[var(--tblr-muted)]">{caption}</div>}
    </button>
  );
}
