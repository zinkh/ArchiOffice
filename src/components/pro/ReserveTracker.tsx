import * as React from 'react';
import { AnimatePresence } from 'motion/react';
import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  IconClipboardCheck,
  IconAlertTriangle,
  IconAlertCircle,
  IconClock,
  IconCheck,
  IconPlus,
  IconTrash,
  IconChevronDown,
  IconChevronRight,
  IconMapPin,
  IconCamera,
  IconSend,
  IconSearch,
  IconMessage,
  IconTag,
  IconStack2,
  IconUsers,
  IconCalendarDue,
  IconList,
  IconMap2,
  IconX,
} from '@tabler/icons-react';
import { cn } from '../../lib/utils';
import { CardHeader } from '../ui/Card';
import { StatTile } from '../ui/StatTile';
import {
  queuedJsonRequest, listPendingWrites, getReplayProgress, subscribeReplayProgress,
  OFFLINE_WRITE_SYNCED_EVENT, OFFLINE_QUEUE_CHANGED_EVENT,
} from '../../lib/offlineQueue';
import {
  photoEntityFor, pendingPhotosByReserve, overlayPendingPhotos, previewUrlFor, releasePreviewUrl,
} from '../../lib/reservePhotoQueue';
import {
  RESERVE_PAGE_SIZE, paginateFlat, paginateGroups, nextLimit, nextChunk, rankInFlat, rankInGroups, limitToReveal,
} from '../../lib/reservePagination';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import type { Plan, ReservePhoto } from '../../types';
import type { AgencySettings } from '../../lib/proposalExport';
import type { ReservesExportProject } from '../../lib/reservesExport';
import { ReserveDetail, type LotOption } from './ReserveDetail';
import { ReserveDiffusionDialog } from './ReserveDiffusionDialog';
import { ReservePlanView } from './ReservePlanView';
import { type ReserveLike, StatusSelect, ReservePhotoImage, RESERVE_STATUSES, parseJsonList, reserveOverdueDays, isReserveClosed, isReserveForRecord } from './reserveShared';
import { construireLegende, couleursParCle, couleurDe } from '../../lib/reserveCouleurs';
import {
  SANS_LOT_FILTRE, choixDeLots, cleGroupe, correspondAuLot, libelleGroupe, numerosParLot, trierGroupes, trierParLot, voisine,
} from '../../lib/reserveTri';
// Sélection multiple : les mêmes composants que le DPGF et le BPU (barre d'actions et menus à cocher).
import { SelectionBar, type SelectionAction } from './toolbar/SelectionBar';
import type { ToolbarMenuEntry } from './toolbar/toolbarState';
import { useReserveOptions } from './useReserveOptions';
import { prewarmJobs, scheduleIdlePrewarm } from '../../lib/reserveExportPrewarm';
import { preparePhotoForExport, preparePlanForExport } from '../../lib/planRender';
import { normalizeChantierDefaultView, reservesInitialFilter } from '../../lib/chantierDefaultView';
import { dueInDays, listState, setDueDate, setStatus, toggleListValue, type ListField } from '../../lib/reserveBulk';

interface ReserveTrackerProps {
  projectId: string;
  apiBase: '/api/reserves' | '/api/gpa-reserves';
  title: string;
  /** Intitulé court des tuiles de synthèse quand le titre est long (« GPA »). */
  shortTitle?: string;
  reserves: ReserveLike[];
  setReserves: React.Dispatch<React.SetStateAction<any[]>>;
  plans: Plan[];
  lotsList?: LotOption[];
  /** Pour l'export PDF : l'affaire et la charte du cabinet. */
  project?: ReservesExportProject | null;
  settings?: AgencySettings | null;
  /** Ouvre directement cette réserve à l'arrivée sur l'onglet — lien direct
   *  depuis un agent (?open=reserves:<id> sur /projects/:id, voir
   *  recordLinks.ts côté serveur et ProjectDetail.tsx). */
  initialOpenReserveId?: string | null;
  /** Réserve d'OPR transformée en réserve GPA (la fiche expose alors l'action). */
  onConvertedToGpa?: (gpa: ReserveLike) => void;
}

type Filter = 'ouvertes' | 'retard' | 'levees' | 'toutes';
/** Valeur du filtre entreprise pour les réserves qu'aucune entreprise n'a en charge. */
const SANS_ENTREPRISE = '__sans_entreprise__';

const FILTERS: { id: Filter; label: string }[] = [
  { id: 'ouvertes', label: 'Ouvertes' },
  { id: 'retard', label: 'En retard' },
  { id: 'levees', label: 'Levées' },
  { id: 'toutes', label: 'Toutes' },
];

/**
 * Suivi des réserves — la même carte pour les réserves d'OPR et les réserves
 * GPA (`apiBase`), sur le modèle d'une application de chantier : une liste de
 * cartes sur mobile, un tableau groupé par lot au bureau, et dans les deux
 * cas un appui sur la réserve ouvre sa fiche (photos, extrait de plan,
 * commentaire — voir ReserveDetail). La création passe par la même fiche,
 * avec la photo prise sur place. L'export PDF (lib/reservesExport.ts) sort
 * la liste filtrée à l'écran.
 */
export function ReserveTracker({ projectId, apiBase, title, shortTitle, reserves: serverReserves, setReserves, plans, lotsList, project, settings, initialOpenReserveId, onConvertedToGpa }: ReserveTrackerProps) {
  const { t } = useTranslation();

  // Photos prises sur l'appareil et pas encore arrivées sur le serveur : elles partent en arrière-plan
  // (voir ReserveDetail) et sont superposées ici à la liste lue, pour rester visibles, avec leur aperçu
  // local, après un rechargement ou la fermeture de la fiche.
  const photoEntity = photoEntityFor(apiBase);
  const [pendingPhotos, setPendingPhotos] = useState<Map<string, ReservePhoto[]>>(() => new Map());
  const refreshPendingPhotos = useCallback(async () => {
    const writes = await listPendingWrites(photoEntity);
    const blobs = new Map(writes.map(w => [w.id, w.blob]));
    setPendingPhotos(pendingPhotosByReserve(writes, photoEntity, id => previewUrlFor(id, blobs.get(id))));
  }, [photoEntity]);
  const reserves = useMemo(() => overlayPendingPhotos(serverReserves, pendingPhotos), [serverReserves, pendingPhotos]);

  useEffect(() => {
    void refreshPendingPhotos();
    const onQueueChanged = (e: Event) => {
      if ((e as CustomEvent).detail?.entity === photoEntity) void refreshPendingPhotos();
    };
    const onPhotoSynced = (e: Event) => {
      const { id, entity: syncedEntity, data } = (e as CustomEvent).detail || {};
      if (syncedEntity !== photoEntity) return;
      // La photo enregistrée remplace son aperçu : on l'ajoute à la réserve lue avant de relire la file.
      if (data?.file_url) {
        setReserves(prev => prev.map(r => r.id === data.reserve_id && !(r.photos || []).some((p: ReservePhoto) => p.id === data.id)
          ? { ...r, photos: [...(r.photos || []), { ...data, pendingSync: false }] }
          : r));
        releasePreviewUrl(id);
      }
      void refreshPendingPhotos();
    };
    window.addEventListener(OFFLINE_QUEUE_CHANGED_EVENT, onQueueChanged);
    window.addEventListener(OFFLINE_WRITE_SYNCED_EVENT, onPhotoSynced);
    // Fin d'un passage d'envoi : une photo refusée par le serveur change d'état sans autre signal.
    const unsubscribe = subscribeReplayProgress(() => { if (!getReplayProgress().running) void refreshPendingPhotos(); });
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_CHANGED_EVENT, onQueueChanged);
      window.removeEventListener(OFFLINE_WRITE_SYNCED_EVENT, onPhotoSynced);
      unsubscribe();
    };
  }, [photoEntity, refreshPendingPhotos, setReserves]);
  // Le plan affiché est retenu pour la session : revenir sur l'onglet (ou le rouvrir) retrouve le plan et ses repères.
  const planStorageKey = `reserves:plan:${apiBase}:${projectId}`;
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(() => {
    try { return sessionStorage.getItem(planStorageKey) || null; } catch { return null; }
  });
  useEffect(() => {
    try { selectedPlanId ? sessionStorage.setItem(planStorageKey, selectedPlanId) : sessionStorage.removeItem(planStorageKey); } catch { /* stockage indisponible */ }
  }, [planStorageKey, selectedPlanId]);
  // Deux présentations : la liste (tableau groupé par lot) ou la vue par plan (plan pleine largeur + volet des réserves).
  const viewStorageKey = `reserves:view:${apiBase}:${projectId}`;
  const [view, setView] = useState<'liste' | 'plan'>(() => {
    try { return sessionStorage.getItem(viewStorageKey) === 'plan' ? 'plan' : 'liste'; } catch { return 'liste'; }
  });
  useEffect(() => {
    try { sessionStorage.setItem(viewStorageKey, view); } catch { /* stockage indisponible */ }
  }, [viewStorageKey, view]);
  // Réserve mise en évidence dans la vue par plan (repère agrandi, ligne du volet colorée).
  const [planFocusId, setPlanFocusId] = useState<string | null>(null);
  const [annotationCoords, setAnnotationCoords] = useState<{ x: number; y: number } | null>(null);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [openReserveId, setOpenReserveId] = useState<string | null>(null);

  // Affichage progressif (src/lib/reservePagination.ts) : un OPR compte des centaines, parfois des
  // milliers de réserves. Seules les `limit` premières lignes sont rendues, la suite vient au défilement.
  // Un seul rendu à la fois (liste mobile OU tableau) : les deux étaient montés, l'un masqué par CSS.
  const isDesktop = useMediaQuery('(min-width: 768px)');
  const [limit, setLimit] = useState(RESERVE_PAGE_SIZE);
  const [revealId, setRevealId] = useState<string | null>(null);

  useEffect(() => {
    if (!initialOpenReserveId || reserves.length === 0) return;
    if (reserves.some(r => r.id === initialOpenReserveId)) setOpenReserveId(initialOpenReserveId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOpenReserveId, reserves]);
  const [creating, setCreating] = useState(false);
  // Vue par défaut du cabinet (Paramètres) : appliquée à l'ouverture, puis chacun règle ses filtres.
  const defaultFilter: Filter = reservesInitialFilter(normalizeChantierDefaultView(settings?.chantierDefaultView));
  const [filter, setFilter] = useState<Filter>(defaultFilter);
  const defaultFilterApplied = useRef(!!settings);
  useEffect(() => {
    if (!settings || defaultFilterApplied.current) return;
    defaultFilterApplied.current = true;
    setFilter(defaultFilter);
  }, [settings, defaultFilter]);
  const [search, setSearch] = useState('');
  const [entrepriseFilter, setEntrepriseFilter] = useState('');
  const [lotFilter, setLotFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const filtersActive = filter !== defaultFilter || !!entrepriseFilter || !!lotFilter || !!statusFilter || !!search.trim();
  const resetFilters = () => { setFilter(defaultFilter); setEntrepriseFilter(''); setLotFilter(''); setStatusFilter(''); setSearch(''); };

  // Numéros des lots de l'affaire (par intitulé) : classent le tableau et le volet, et préfixent les libellés.
  const numeros = useMemo(() => numerosParLot(lotsList), [lotsList]);
  const lotChoices = useMemo(() => choixDeLots(reserves, lotsList), [reserves, lotsList]);

  const reserveStats = useMemo(() => ({
    ouvertes: reserves.filter(r => r.status === 'A faire' || r.status === 'En cours').length,
    retard: reserves.filter(r => reserveOverdueDays(r) > 0).length,
    urgentes: reserves.filter(r => {
      if (isReserveClosed(r) || isReserveForRecord(r) || !r.due_date) return false;
      const today = new Date(); today.setHours(0, 0, 0, 0);
      const in7 = new Date(today.getTime() + 7 * 86400000);
      const due = new Date(r.due_date);
      return due >= today && due <= in7;
    }).length,
    levees: reserves.filter(isReserveClosed).length,
  }), [reserves]);

  // Entreprises présentes dans les réserves (une réserve peut en viser plusieurs).
  const entrepriseChoices = useMemo(() => {
    const names = new Set<string>();
    for (const r of reserves) for (const nom of parseJsonList(r.entreprises)) if (nom) names.add(nom);
    return [...names].sort((a, b) => a.localeCompare(b, 'fr'));
  }, [reserves]);

  // Une couleur par entreprise (à défaut par lot) responsable, calculée sur TOUTES les réserves :
  // filtrer la liste ne change jamais la couleur d'une entreprise.
  const legende = useMemo(() => construireLegende(reserves), [reserves]);
  const couleurs = useMemo(() => couleursParCle(legende), [legende]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reserves.filter(r => {
      if (entrepriseFilter) {
        const noms = parseJsonList(r.entreprises);
        if (entrepriseFilter === SANS_ENTREPRISE ? noms.length > 0 : !noms.includes(entrepriseFilter)) return false;
      }
      if (!correspondAuLot(r, lotFilter)) return false;
      if (statusFilter && r.status !== statusFilter) return false;
      if (filter === 'ouvertes' && isReserveClosed(r)) return false;
      if (filter === 'retard' && reserveOverdueDays(r) === 0) return false;
      if (filter === 'levees' && !isReserveClosed(r)) return false;
      if (!q) return true;
      const hay = [r.title, r.batiment, r.local, r.description, r.reponse, ...parseJsonList(r.lots), ...parseJsonList(r.entreprises), String(r.number ?? '')]
        .filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });
  }, [reserves, filter, search, entrepriseFilter, lotFilter, statusFilter]);

  const openReserve = reserves.find(r => r.id === openReserveId) || null;

  // Tous les repères de l'affaire (réserves ayant un plan et une position), tous plans confondus : le plan
  // affiché et le sélecteur de la fiche filtrent ensuite sur leur propre plan. `x` et `y` sont lus en nombres
  // (colonnes NUMERIC) et une position illisible n'est jamais dessinée.
  const allMarkers = useMemo(() => (
    reserves.flatMap(r => {
      const x = r.x == null ? NaN : Number(r.x);
      const y = r.y == null ? NaN : Number(r.y);
      if (!r.plan_id || !Number.isFinite(x) || !Number.isFinite(y)) return [];
      return [{ id: r.id, planId: String(r.plan_id), x, y, number: r.number, title: r.title, couleur: couleurDe(r, couleurs) }];
    })
  ), [reserves, couleurs]);
  const hasPlanMarker = (r: ReserveLike) => allMarkers.some(m => m.id === r.id);

  // Vue par plan : seuls les repères des réserves affichées (filtres appliqués) sont dessinés, et le volet liste les mêmes.
  const planMode = view === 'plan' && plans.length > 0;
  const visibleMarkers = useMemo(() => {
    const ids = new Set(visible.map(r => r.id));
    return allMarkers.filter(m => ids.has(m.id));
  }, [visible, allMarkers]);
  const countsByPlan = useMemo(() => {
    const counts = new Map<string, number>();
    for (const m of visibleMarkers) counts.set(m.planId, (counts.get(m.planId) ?? 0) + 1);
    return counts;
  }, [visibleMarkers]);
  // Le plan affiché : celui choisi, à défaut le premier qui porte des repères, à défaut le premier plan.
  const planViewId = useMemo(() => {
    if (plans.length === 0) return null;
    if (selectedPlanId && plans.some(p => p.id === selectedPlanId)) return selectedPlanId;
    return (plans.find(p => (countsByPlan.get(p.id) ?? 0) > 0) ?? plans[0]).id;
  }, [plans, selectedPlanId, countsByPlan]);
  const planMarkers = useMemo(() => (
    visibleMarkers.filter(m => m.planId === planViewId).map(({ planId: _planId, ...m }) => m)
  ), [visibleMarkers, planViewId]);
  const planRows = useMemo(() => {
    const ids = new Set(planMarkers.map(m => m.id));
    return trierParLot(visible.filter(r => ids.has(r.id)), numeros);
  }, [visible, planMarkers, numeros]);
  const unplacedCount = useMemo(() => visible.filter(r => !hasPlanMarker(r)).length, [visible, allMarkers]);

  const showOnPlan = (r: ReserveLike) => {
    if (!r.plan_id) return;
    // Une réserve masquée par un filtre n'aurait pas de repère à montrer : on lève les filtres.
    if (!visible.some(v => v.id === r.id)) resetFilters();
    setSelectedPlanId(String(r.plan_id));
    setAnnotationCoords(null);
    setPlanFocusId(r.id);
    setView('plan');
  };

  // Groupes du tableau rangés par NUMÉRO de lot (« 01 », « 01A », « 2 », « 10 »), les lots sans numéro puis les
  // réserves sans lot en dernier ; dans un groupe, par numéro de réserve.
  const groups = useMemo(() => {
    const acc: Record<string, ReserveLike[]> = {};
    for (const r of visible) (acc[cleGroupe(r)] ||= []).push(r);
    for (const k of Object.keys(acc)) acc[k].sort((a, b) => (a.number || 0) - (b.number || 0));
    return trierGroupes(Object.entries(acc), numeros);
  }, [visible, numeros]);
  // Libellé (avec le numéro du lot) et couleur d'un groupe, lus sur ses lignes COMPLÈTES : un groupe replié n'en affiche aucune.
  const groupInfo = useMemo(() => new Map(groups.map(([key, rows]) => [key, { label: libelleGroupe(rows[0], numeros), first: rows[0] }])), [groups, numeros]);

  const mobileList = useMemo(() => [...visible].sort((a, b) => (b.number || 0) - (a.number || 0)), [visible]);

  // Ordre dans lequel les flèches de la fiche parcourent les réserves : celui que l'écran montre.
  const navList = useMemo(
    () => (planMode ? planRows : isDesktop ? groups.flatMap(([, rows]) => rows) : mobileList),
    [planMode, planRows, isDesktop, groups, mobileList],
  );
  const goTo = (id: string) => { setOpenReserveId(id); setPlanFocusId(id); };
  const navIndex = openReserveId ? navList.findIndex(r => r.id === openReserveId) : -1;
  const previous = voisine(navList, openReserveId, -1);
  const following = voisine(navList, openReserveId, 1);
  // Un premier appui situe la réserve (plan et volet), un second l'ouvre.
  const activateOnPlan = (id: string) => { if (planFocusId === id) setOpenReserveId(id); else setPlanFocusId(id); };

  const isGroupExpanded = useCallback((key: string) => expandedGroups[key] ?? true, [expandedGroups]);
  // Seule la présentation active est paginée : l'autre n'est pas montée.
  const flatPage = useMemo(() => (isDesktop ? null : paginateFlat(mobileList, limit)), [isDesktop, mobileList, limit]);
  const groupsPage = useMemo(() => (isDesktop ? paginateGroups(groups, limit, isGroupExpanded) : null), [isDesktop, groups, limit, isGroupExpanded]);
  const shownCount = flatPage?.shown ?? groupsPage?.shown ?? 0;
  const totalCount = flatPage?.total ?? groupsPage?.total ?? 0;
  const showMore = useCallback(() => setLimit(l => nextLimit(l)), []);

  // Un autre filtre ou une autre recherche repart de la première page : sinon on resterait sur une
  // fenêtre de 500 lignes pour trois résultats, ou en bas d'une liste qui n'existe plus.
  useEffect(() => { setLimit(RESERVE_PAGE_SIZE); }, [filter, search, entrepriseFilter, lotFilter, statusFilter]);

  // Une réserve qu'on vient de créer se montre même si elle tombe au-delà de la fenêtre (elle clôt son
  // lot dans le tableau, et la liste mobile est triée du plus récent au plus ancien).
  useEffect(() => {
    if (!revealId || !reserves.some(r => r.id === revealId)) return;
    const rank = isDesktop
      ? rankInGroups(groups, isGroupExpanded, r => r.id, revealId)
      : rankInFlat(mobileList, r => r.id, revealId);
    if (rank !== null) setLimit(l => limitToReveal(rank, l));
    setRevealId(null);
  }, [revealId, isDesktop, groups, mobileList, isGroupExpanded, reserves]);

  // Export PDF et diffusion : les photos (réduites) et le rendu des plans se préparent pendant que
  // l'application n'est pas utilisée, et restent sur l'appareil (src/lib/reserveExportPrewarm.ts).
  // L'export les y trouve ensuite sans téléchargement ni recompression.
  const prewarmList = useMemo(() => prewarmJobs(serverReserves, plans), [serverReserves, plans]);
  const prewarmSignature = useMemo(() => prewarmList.map(j => `${j.kind}:${j.fileUrl}`).join('|'), [prewarmList]);
  const prewarmListRef = useRef(prewarmList);
  prewarmListRef.current = prewarmList;
  useEffect(() => {
    if (!prewarmSignature) return;
    let stop: (() => void) | null = null;
    // Quelques secondes de répit : l'affichage de l'onglet passe avant.
    const start = setTimeout(() => {
      stop = scheduleIdlePrewarm(prewarmListRef.current, { preparePlan: preparePlanForExport, preparePhoto: preparePhotoForExport });
    }, 4000);
    return () => { clearTimeout(start); stop?.(); };
  }, [prewarmSignature]);

  const entity = apiBase === '/api/gpa-reserves' ? 'gpaReserve' : 'reserve';

  // Lève le badge « en attente » d'une réserve dès que sa création a
  // effectivement atteint le serveur (voir src/lib/offlineQueue.ts).
  useEffect(() => {
    const onSynced = (e: Event) => {
      const { id, entity: syncedEntity } = (e as CustomEvent).detail || {};
      if (syncedEntity !== entity) return;
      setReserves(prev => prev.map(r => r.id === id ? { ...r, pendingSync: false } : r));
    };
    window.addEventListener(OFFLINE_WRITE_SYNCED_EVENT, onSynced);
    return () => window.removeEventListener(OFFLINE_WRITE_SYNCED_EVENT, onSynced);
  }, [entity, setReserves]);

  const changeStatus = async (res: ReserveLike, status: ReserveLike['status']) => {
    const updated = { ...res, status };
    try {
      await queuedJsonRequest({ entity, id: window.crypto.randomUUID(), method: 'PUT', url: `${apiBase}/${res.id}`, body: updated });
      setReserves(prev => prev.map(r => r.id === res.id ? updated : r));
    } catch (err) { console.error(err); }
  };

  const deleteReserve = async (res: ReserveLike) => {
    if (!confirm(t('reserve_tracker_confirm_delete', { number: res.number ?? '' }))) return;
    try {
      await queuedJsonRequest({ entity, id: window.crypto.randomUUID(), method: 'DELETE', url: `${apiBase}/${res.id}` });
      setReserves(prev => prev.filter(r => r.id !== res.id));
    } catch (err) { console.error(err); }
  };

  // ── Sélection et modifications en masse ─────────────────────────────────────
  const { lotOptions, entrepriseOptions } = useReserveOptions(projectId, lotsList);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkNotice, setBulkNotice] = useState<{ text: string; error?: boolean } | null>(null);
  // Seules les réserves affichées comptent : une réserve masquée par un filtre n'est jamais modifiée sans qu'on la voie.
  const selected = useMemo(() => visible.filter(r => selectedIds.has(r.id)), [visible, selectedIds]);
  const allSelected = visible.length > 0 && selected.length === visible.length;
  const someSelected = selected.length > 0 && !allSelected;
  const toggleSelected = (id: string) => setSelectedIds(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const selectMany = (ids: string[], on: boolean) => setSelectedIds(prev => {
    const next = new Set(prev);
    for (const id of ids) { if (on) next.add(id); else next.delete(id); }
    return next;
  });
  const clearSelection = () => setSelectedIds(new Set());

  useEffect(() => {
    if (selectedIds.size === 0) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !openReserveId && !creating) clearSelection(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectedIds.size, openReserveId, creating]);

  useEffect(() => {
    if (!bulkNotice) return;
    const timer = window.setTimeout(() => setBulkNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [bulkNotice]);

  // Même chemin que le changement de statut d'une réserve (file hors ligne comprise), une réserve à la fois :
  // l'affichage change tout de suite, et seule une réserve refusée revient à son état d'avant.
  const applyBulk = async (changed: ReserveLike[]) => {
    if (!changed.length) return;
    const originals = new Map(reserves.map(r => [r.id, r]));
    const updated = new Map(changed.map(r => [r.id, r]));
    setReserves(prev => prev.map(r => updated.get(r.id) ?? r));
    let failed = 0;
    for (const reserve of changed) {
      try {
        await queuedJsonRequest({ entity, id: window.crypto.randomUUID(), method: 'PUT', url: `${apiBase}/${reserve.id}`, body: reserve });
      } catch (err) {
        failed += 1;
        console.error(err);
        const original = originals.get(reserve.id);
        if (original) setReserves(prev => prev.map(r => r.id === reserve.id ? original : r));
      }
    }
    setBulkNotice(failed
      ? { text: `${failed} réserve${failed > 1 ? 's' : ''} sur ${changed.length} n'${failed > 1 ? 'ont' : 'a'} pas pu être modifiée${failed > 1 ? 's' : ''}.`, error: true }
      : { text: `${changed.length} réserve${changed.length > 1 ? 's modifiées' : ' modifiée'}.` });
  };

  const deleteSelected = async () => {
    const count = selected.length;
    if (!count || !confirm(`Supprimer ${count} réserve${count > 1 ? 's' : ''} ? Cette action est définitive.`)) return;
    const done: string[] = [];
    for (const reserve of selected) {
      try {
        await queuedJsonRequest({ entity, id: window.crypto.randomUUID(), method: 'DELETE', url: `${apiBase}/${reserve.id}` });
        done.push(reserve.id);
      } catch (err) { console.error(err); }
    }
    setReserves(prev => prev.filter(r => !done.includes(r.id)));
    selectMany(done, false);
    setBulkNotice(done.length === count
      ? { text: `${count} réserve${count > 1 ? 's supprimées' : ' supprimée'}.` }
      : { text: `${count - done.length} réserve${count - done.length > 1 ? 's' : ''} sur ${count} n'ont pas pu être supprimée${count - done.length > 1 ? 's' : ''}.`, error: true });
  };

  const checkedOf = (state: 'tous' | 'certains' | 'aucun'): boolean | 'mixed' => (state === 'tous' ? true : state === 'certains' ? 'mixed' : false);

  const statutEntries = (): ToolbarMenuEntry[] => RESERVE_STATUSES.map(status => ({
    id: `statut-${status}`, label: status, checked: selected.every(r => r.status === status),
    onClick: () => applyBulk(setStatus(selected, status)),
  }));

  const listEntries = (field: ListField, options: { value: string; label: string }[]): ToolbarMenuEntry[] => (
    options.length === 0
      ? [{ id: `${field}-none`, label: field === 'lots' ? 'Aucun lot déclaré' : 'Aucune entreprise connue', disabled: true, onClick: () => {} }]
      : options.map(o => ({
        id: `${field}-${o.value}`, label: o.label, checked: checkedOf(listState(selected, field, o.value)), keepOpen: true,
        onClick: () => applyBulk(toggleListValue(selected, field, o.value)),
      }))
  );

  const echeanceEntries = (): ToolbarMenuEntry[] => [
    { id: 'echeance-titre', heading: "À partir d'aujourd'hui" },
    ...[7, 15, 30].map(days => ({
      id: `echeance-${days}`, label: `Dans ${days} jours`, onClick: () => applyBulk(setDueDate(selected, dueInDays(days))),
    })),
  ];

  const selectionActions: SelectionAction[] = [
    { id: 'statut', label: 'Statut', icon: <IconTag size={16} />, onClick: () => {}, menu: statutEntries },
    { id: 'lots', label: 'Lots', icon: <IconStack2 size={16} />, onClick: () => {}, menu: () => listEntries('lots', lotOptions) },
    { id: 'entreprises', label: 'Entreprises', icon: <IconUsers size={16} />, onClick: () => {}, menu: () => listEntries('entreprises', entrepriseOptions) },
    { id: 'echeance', label: 'Échéance', icon: <IconCalendarDue size={16} />, onClick: () => {}, menu: echeanceEntries },
    { id: 'delete', label: t('pro_delete'), icon: <IconTrash size={16} />, danger: true, mobile: true, groupStart: true, onClick: deleteSelected },
  ];

  const selectCell = (res: ReserveLike) => (
    <input
      type="checkbox"
      checked={selectedIds.has(res.id)}
      onChange={() => toggleSelected(res.id)}
      aria-label={t('pro_select_row', { numero: `#${res.number ?? ''}` })}
      className="w-4 h-4 align-middle accent-[var(--tblr-primary)]"
    />
  );

  // « Diffusion et export » : fenêtre de périmètre (liste ou lots), téléchargement, envoi par e-mail et suivi.
  const [diffusionOpen, setDiffusionOpen] = useState(false);
  const openDiffusion = () => {
    if (!project || !settings) { alert(t('reserve_tracker_settings_not_loaded')); return; }
    setDiffusionOpen(true);
  };

  const openForCreation = () => setCreating(true);

  const renderThumb = (r: ReserveLike, className: string) => {
    const first = r.photos?.[0];
    if (!first) {
      return (
        <div className={cn(className, 'flex items-center justify-center rounded-lg bg-[var(--tblr-surface-2)] text-[var(--tblr-muted)]')}>
          <IconCamera size={18} />
        </div>
      );
    }
    return (
      <div className={cn(className, 'relative')}>
        {first.pendingSync ? (
          <img src={first.localPreviewUrl} alt="" className="w-full h-full object-cover rounded-lg opacity-90" />
        ) : (
          // Une liste peut compter des centaines de réserves : seules les miniatures qui approchent de
          // l'écran sont demandées (URL signée puis image), le reste attend le défilement.
          <ReservePhotoImage photo={first} alt="" className="w-full h-full object-cover rounded-lg" deferUntilVisible />
        )}
        {(r.photos?.length || 0) > 1 && (
          <span className="absolute bottom-0.5 right-0.5 px-1 rounded bg-black/60 text-white text-[0.6875rem] font-bold">{r.photos!.length}</span>
        )}
      </div>
    );
  };

  return (
    <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatTile label={`${shortTitle ?? title} ouvertes`} color="blue" icon={IconAlertTriangle} value={reserveStats.ouvertes} sub="A faire + En cours" />
        <StatTile label="En retard" color="red" icon={IconAlertCircle} value={reserveStats.retard} sub="Échéance dépassée" />
        <StatTile label="Urgentes" color="orange" icon={IconClock} value={reserveStats.urgentes} sub="Dans les 7 jours" />
        <StatTile label="Levées" color="green" icon={IconCheck} value={reserveStats.levees} sub="Levée + Quitus" />
      </div>

      <div className={cn('relative rounded-lg overflow-hidden', selected.length > 0 && 'pb-20')} style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)' }}>
        {selected.length > 0 && (
          <SelectionBar
            label={t('pro_selection_count', { count: selected.length })}
            actions={selectionActions}
            onClear={clearSelection}
            isMobile={!isDesktop}
          />
        )}
        <CardHeader
          icon={IconClipboardCheck}
          title={title}
          action={
            // Sur téléphone, les trois commandes remplissent la ligne sous le titre au lieu de se tasser à droite.
            <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto sm:justify-end">
              {plans.length > 0 && (
                <div role="group" aria-label={t('reserve_view_label')} className="flex shrink-0 rounded-lg bg-zinc-100 dark:bg-zinc-800 p-0.5">
                  {([['liste', IconList, 'reserve_view_list'], ['plan', IconMap2, 'reserve_view_plan']] as const).map(([id, Icone, cle]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => { setView(id); if (id === 'plan') setAnnotationCoords(null); }}
                      aria-pressed={view === id}
                      className={cn(
                        'flex items-center gap-1.5 rounded-md px-3 py-1.5 pointer-coarse:min-h-11 text-sm font-bold transition-colors',
                        view === id ? 'bg-white dark:bg-zinc-900 text-[var(--tblr-text)] shadow-sm' : 'text-[var(--tblr-muted)] hover:text-[var(--tblr-text)]',
                      )}
                    >
                      <Icone size={14} /> {t(cle)}
                    </button>
                  ))}
                </div>
              )}
              <button
                onClick={openDiffusion}
                disabled={reserves.length === 0}
                className="flex items-center justify-center gap-2 px-3 py-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11 bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-[var(--tblr-text)] rounded-lg text-sm font-bold transition disabled:opacity-50"
                title="Diffusion et export de la liste de réserves"
                aria-label="Diffusion et export de la liste de réserves"
              >
                <IconSend size={14} />
                <span className="hidden sm:inline">Diffusion et export</span>
              </button>
              <button
                onClick={openForCreation}
                className="flex flex-1 sm:flex-none items-center justify-center gap-2 whitespace-nowrap px-4 py-2 pointer-coarse:min-h-11 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-bold transition"
              >
                <IconPlus size={14} />
                Créer une réserve
              </button>
            </div>
          }
        />

        {/* Filtres et recherche */}
        <div className="px-3 sm:px-4 py-3 border-b border-[var(--tblr-border)] flex items-center gap-2 flex-wrap">
          {/* Les quatre filtres restent visibles, même sur téléphone. */}
          <div role="group" aria-label="Filtrer les réserves" className="flex flex-wrap items-center gap-1 w-full sm:w-auto">
            {FILTERS.map(f => (
              <button
                key={f.id}
                onClick={() => setFilter(f.id)}
                aria-pressed={filter === f.id}
                className={cn(
                  'shrink-0 whitespace-nowrap px-2.5 py-1 rounded-full text-[0.8125rem] font-bold transition-colors min-h-11 lg:min-h-8',
                  filter === f.id ? 'bg-blue-600 text-white' : 'bg-zinc-100 dark:bg-zinc-800 text-[var(--tblr-muted)] hover:text-[var(--tblr-text)]',
                )}
              >
                {f.label}
              </button>
            ))}
          </div>
          {entrepriseChoices.length > 0 && (
            <select
              value={entrepriseFilter}
              onChange={e => setEntrepriseFilter(e.target.value)}
              aria-label="Filtrer par entreprise"
              className="max-w-[14rem] px-3 py-1.5 pointer-coarse:min-h-11 rounded-lg text-sm bg-zinc-100 dark:bg-zinc-800 border-none outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">Toutes les entreprises</option>
              {entrepriseChoices.map(nom => <option key={nom} value={nom}>{nom}</option>)}
              <option value={SANS_ENTREPRISE}>Sans entreprise</option>
            </select>
          )}
          {lotChoices.length > 0 && (
            <select
              value={lotFilter}
              onChange={e => setLotFilter(e.target.value)}
              aria-label={t('reserve_filter_lot')}
              className="max-w-[14rem] px-3 py-1.5 pointer-coarse:min-h-11 rounded-lg text-sm bg-zinc-100 dark:bg-zinc-800 border-none outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">{t('reserve_filter_lot_all')}</option>
              {lotChoices.map(c => <option key={c.value} value={c.value}>{c.label} ({c.count})</option>)}
              {reserves.some(r => parseJsonList(r.lots).length === 0) && <option value={SANS_LOT_FILTRE}>{t('reserve_filter_lot_none')}</option>}
            </select>
          )}
          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            aria-label={t('reserve_filter_status')}
            className="max-w-[12rem] px-3 py-1.5 pointer-coarse:min-h-11 rounded-lg text-sm bg-zinc-100 dark:bg-zinc-800 border-none outline-none focus:ring-2 focus:ring-blue-500"
          >
            <option value="">{t('reserve_filter_status_all')}</option>
            {RESERVE_STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <div className="relative flex-1 min-w-[160px]">
            <IconSearch size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--tblr-muted)]" />
            <input
              type="search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Rechercher…"
              aria-label="Rechercher une réserve"
              className="w-full pl-8 pr-3 py-1.5 pointer-coarse:min-h-11 rounded-lg text-sm bg-zinc-100 dark:bg-zinc-800 border-none outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          {filtersActive && (
            <button
              type="button"
              onClick={resetFilters}
              className="flex items-center gap-1 px-2.5 py-1.5 pointer-coarse:min-h-11 rounded-lg text-xs font-bold text-[var(--tblr-muted)] hover:text-[var(--tblr-text)] hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <IconX size={12} /> {t('reserve_filter_reset')}
            </button>
          )}
          <span className="text-xs text-[var(--tblr-muted)] font-medium">{reserves.filter(r => !isReserveClosed(r)).length} / {reserves.length}</span>
        </div>
        {legende.length > 0 && (
          <ul
            aria-label="Légende des couleurs par entreprise ou lot"
            className="flex flex-wrap gap-x-4 gap-y-1.5 px-4 py-2 border-b border-[var(--tblr-border)] text-xs list-none m-0"
          >
            {legende.map(l => {
              const actif = l.kind === 'entreprise'
                ? entrepriseFilter === l.nom
                : lotFilter.trim().toLowerCase() === l.nom.trim().toLowerCase();
              const contenu = (
                <>
                  <span aria-hidden className="inline-block h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: l.couleur }} />
                  <span className="truncate max-w-[12rem]">{l.nom}</span>
                  <span className="text-[var(--tblr-muted)]">({l.total})</span>
                </>
              );
              return (
                <li key={l.cle}>
                  <button
                    type="button"
                    onClick={() => (l.kind === 'entreprise' ? setEntrepriseFilter(actif ? '' : l.nom) : setLotFilter(actif ? '' : l.nom))}
                    aria-pressed={actif}
                    title={actif ? 'Retirer le filtre' : `Filtrer : ${l.nom}`}
                    className={cn('inline-flex items-center gap-1.5 rounded-full px-1.5 py-0.5 pointer-coarse:min-h-8', actif && 'bg-zinc-200 dark:bg-zinc-700 font-semibold')}
                  >
                    {contenu}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {bulkNotice && (
          <div role="status" className={cn('px-4 py-2 text-xs font-medium border-b border-[var(--tblr-border)]', bulkNotice.error ? 'text-red-700 bg-red-50 dark:bg-red-950/20' : 'text-[var(--tblr-text)] bg-[var(--tblr-surface-2)]')}>
            {bulkNotice.text}
          </div>
        )}

        {planMode && planViewId ? (
          <ReservePlanView
            plans={plans}
            planId={planViewId}
            onPlanChange={id => { setSelectedPlanId(id); setAnnotationCoords(null); setPlanFocusId(null); }}
            rows={planRows}
            markers={planMarkers}
            countsByPlan={countsByPlan}
            unplacedCount={unplacedCount}
            couleurs={couleurs}
            numeros={numeros}
            selectedId={planFocusId}
            onActivate={activateOnPlan}
            onOpen={setOpenReserveId}
            pendingCoords={annotationCoords}
            onPlaceMarker={(x, y) => setAnnotationCoords({ x, y })}
            onCreateHere={openForCreation}
            onCancelPending={() => setAnnotationCoords(null)}
            onStatusChange={changeStatus}
            renderThumb={renderThumb}
          />
        ) : (<>
        {/* Mobile : une carte par réserve */}
        {!isDesktop && (
        <div className="divide-y divide-[var(--tblr-border)]">
          {(flatPage?.items ?? []).map(res => {
            const retard = reserveOverdueDays(res);
            const entreprises = parseJsonList(res.entreprises);
            const lots = parseJsonList(res.lots);
            return (
              // Le statut est un <select> : il ne peut pas vivre dans le <button> qui ouvre la fiche
              // (contrôles imbriqués) et sa pastille, large comme la plus longue option, débordait de la carte.
              <div
                key={res.id}
                className={cn('px-3 py-3 border-l-4', retard > 0 && 'bg-red-50/40 dark:bg-red-950/10')}
                style={{ borderLeftColor: couleurDe(res, couleurs) }}
              >
              <button
                type="button"
                onClick={() => setOpenReserveId(res.id)}
                aria-label={`Ouvrir la réserve n° ${res.number ?? "—"} : ${res.title}`}
                className="w-full text-left flex gap-3 active:bg-[var(--tblr-surface-2)]"
              >
                {renderThumb(res, 'w-16 h-16 shrink-0')}
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-start gap-2">
                    <span className="font-mono text-xs font-bold text-[var(--tblr-muted)] pt-0.5">#{res.number ?? '-'}</span>
                    {hasPlanMarker(res) && <IconMapPin size={14} className="mt-0.5 shrink-0 text-red-600" aria-label="Repérée sur le plan" />}
                    <span className="font-semibold text-sm text-[var(--tblr-text)] leading-snug line-clamp-2">{res.title}</span>
                    {res.pendingSync && (
                      <span className="px-1.5 py-0.5 rounded text-[0.6875rem] font-bold flex-shrink-0 bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">en attente</span>
                    )}
                  </div>
                  <div className="text-xs text-[var(--tblr-muted)] truncate">
                    {[entreprises.join(', ') || lots.join(', '), [res.batiment, res.local].filter(Boolean).join(' / ')].filter(Boolean).join(' · ') || '—'}
                  </div>
                  {res.reponse && (
                    <div className="flex items-start gap-1 text-xs text-[var(--tblr-text)]">
                      <IconMessage size={12} className="mt-0.5 shrink-0 text-[var(--tblr-primary)]" aria-label="Suivi" />
                      <span className="line-clamp-2">{res.reponse}</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2">
                    <span className={cn('text-xs font-medium', retard > 0 ? 'text-red-600' : 'text-[var(--tblr-muted)]')}>
                      {res.due_date ? new Date(res.due_date).toLocaleDateString('fr-FR') : 'Sans échéance'}
                      {retard > 0 && <span className="ml-1 px-1 py-0.5 rounded bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400 text-[0.6875rem] font-bold">+{retard}j</span>}
                    </span>
                  </div>
                </div>
              </button>
              {/* Aligné sur la colonne de texte : vignette de 4 rem + espacement de 0,75 rem. */}
              <div className="mt-2 flex items-center gap-2">
                <label className="flex h-11 w-11 shrink-0 items-center justify-center">{selectCell(res)}</label>
                <StatusSelect value={res.status} onChange={s => changeStatus(res, s)} label={`Statut de la réserve n° ${res.number ?? "—"}`} className="max-w-full min-h-11 px-3 text-xs" />
              </div>
              </div>
            );
          })}
          {mobileList.length === 0 && (
            <div className="px-6 py-8 text-center text-[var(--tblr-muted)] italic text-sm">Aucune réserve.</div>
          )}
        </div>
        )}

        {/* Bureau : tableau groupé par lot / entreprise */}
        {isDesktop && (
        <div role="region" aria-label={`Tableau : ${title}`} tabIndex={0} className="relative min-w-0 overflow-x-auto focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[var(--tblr-primary)]">
          <table className="min-w-full text-sm">
            <thead className="bg-[var(--tblr-surface-2)] text-[var(--tblr-muted)] font-bold uppercase text-[0.6875rem] tracking-wider">
              <tr>
                <th className="pl-4 pr-1 py-3 w-8">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    ref={el => { if (el) el.indeterminate = someSelected; }}
                    onChange={() => selectMany(visible.map(r => r.id), !allSelected)}
                    aria-label={t('pro_select_all')}
                    className="w-4 h-4 align-middle accent-[var(--tblr-primary)]"
                  />
                </th>
                <th className="px-4 py-3 text-left w-12">N°</th>
                <th className="px-4 py-3 text-left w-16">Photo</th>
                <th className="px-4 py-3 text-left min-w-[12rem]">Intitulé</th>
                <th className="px-4 py-3 text-left hidden xl:table-cell">Bâtiment / Local</th>
                <th className="px-2 py-3 text-center w-12" title="Repérage sur plan"><IconMapPin size={14} className="inline" aria-label="Repérage sur plan" /></th>
                <th className="px-4 py-3 text-left">Statut</th>
                <th className="px-4 py-3 text-left hidden lg:table-cell">Créé le</th>
                <th className="px-4 py-3 text-left">Echéance / Retard</th>
                <th className="px-4 py-3 text-right w-10"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--tblr-border)]">
              {(groupsPage?.groups ?? []).map(({ key: groupKey, rows: groupRows, total: groupTotal, expanded }) => {
                return (
                  <React.Fragment key={groupKey}>
                    <tr
                      className="bg-zinc-50/50 dark:bg-zinc-800/20 cursor-pointer hover:bg-zinc-100 dark:hover:bg-zinc-800/40 transition-colors"
                      onClick={() => setExpandedGroups(prev => ({ ...prev, [groupKey]: !expanded }))}
                    >
                      <td colSpan={10} className="px-4 py-3">
                        <button type="button" aria-expanded={expanded} onClick={e => { e.stopPropagation(); setExpandedGroups(prev => ({ ...prev, [groupKey]: !expanded })); }} className="flex min-h-8 pointer-coarse:min-h-11 items-center gap-2 text-left focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)] rounded-md">
                          {expanded ? <IconChevronDown size={14} className="text-[var(--tblr-muted)]" /> : <IconChevronRight size={14} className="text-[var(--tblr-muted)]" />}
                          {groupInfo.get(groupKey)?.first && (
                            <span aria-hidden className="inline-block h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: couleurDe(groupInfo.get(groupKey)!.first, couleurs) }} />
                          )}
                          <span className="font-bold text-[var(--tblr-text)] uppercase tracking-wider text-[0.6875rem]">{groupInfo.get(groupKey)?.label ?? groupKey}</span>
                          <span className="text-[0.6875rem] text-[var(--tblr-muted)] font-normal">({groupTotal} réserve{groupTotal > 1 ? 's' : ''})</span>
                        </button>
                      </td>
                    </tr>
                    {expanded && groupRows.map(res => {
                      const retard = reserveOverdueDays(res);
                      return (
                        <tr
                          key={res.id}
                          onClick={() => setOpenReserveId(res.id)}
                          className={cn('transition-colors group cursor-pointer', retard > 0 ? 'bg-red-50/30 dark:bg-red-950/10 hover:bg-red-50/50' : 'hover:bg-[var(--tblr-surface-2)]')}
                        >
                          <td
                            className="pl-4 pr-1 py-3 w-8"
                            style={{ boxShadow: `inset 4px 0 0 ${couleurDe(res, couleurs)}` }}
                            onClick={e => e.stopPropagation()}
                          >{selectCell(res)}</td>
                          <td className="px-4 py-3 font-mono text-[0.6875rem] text-[var(--tblr-muted)]">#{res.number || '-'}</td>
                          <td className="px-4 py-2">{renderThumb(res, 'w-12 h-12')}</td>
                          <td className="px-4 py-3 min-w-[12rem]">
                            <button type="button" onClick={e => { e.stopPropagation(); setOpenReserveId(res.id); }} aria-label={`Ouvrir la réserve n° ${res.number ?? "—"} : ${res.title}`} className="font-medium text-[var(--tblr-text)] flex items-center gap-1.5 text-left hover:underline focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)] rounded-md pointer-coarse:min-h-11">
                              {res.title}
                              {res.pendingSync && (
                                <span className="px-1.5 py-0.5 rounded text-[0.6875rem] font-bold flex-shrink-0 bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">en attente</span>
                              )}
                            </button>
                            {/* La colonne Bâtiment / Local est masquée sous 1280 px : elle passe sous le titre. */}
                            {(res.batiment || res.local) && (
                              <div className="xl:hidden text-[0.6875rem] text-[var(--tblr-muted)] truncate">{[res.batiment, res.local].filter(Boolean).join(' / ')}</div>
                            )}
                            {res.description && <div className="text-[0.6875rem] text-[var(--tblr-muted)] line-clamp-1">{res.description}</div>}
                            {res.reponse && (
                              <div className="flex items-start gap-1 text-[0.6875rem] text-[var(--tblr-text)] line-clamp-2" title={res.reponse}>
                                <IconMessage size={12} className="mt-0.5 shrink-0 text-[var(--tblr-primary)]" aria-label="Suivi" />
                                <span className="line-clamp-2">{res.reponse}</span>
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-zinc-600 dark:text-zinc-300 hidden xl:table-cell">{[res.batiment, res.local].filter(Boolean).join(' / ') || '—'}</td>
                          <td className="px-2 py-3 text-center" onClick={e => e.stopPropagation()}>
                            {hasPlanMarker(res) && (
                              <button
                                type="button"
                                onClick={() => showOnPlan(res)}
                                className="p-1.5 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
                                title="Repérée sur le plan : afficher le plan"
                                aria-label="Repérée sur le plan : afficher le plan"
                              >
                                <IconMapPin size={16} />
                              </button>
                            )}
                          </td>
                          {/* Statut plafonné sous 1280 px : la pastille est large comme la plus longue option et écrasait le titre. */}
                          <td className="px-2 xl:px-4 py-3"><StatusSelect value={res.status} onChange={s => changeStatus(res, s)} label={`Statut de la réserve n° ${res.number ?? "—"}`} className="max-w-[7.5rem] xl:max-w-none pointer-coarse:min-h-11" /></td>
                          <td className="px-4 py-3 text-[0.6875rem] text-[var(--tblr-muted)] hidden lg:table-cell">{res.created_at ? new Date(res.created_at).toLocaleDateString('fr-FR') : ''}</td>
                          <td className="px-4 py-3">
                            <div className="space-y-0.5">
                              <div className={cn('text-xs font-medium', retard > 0 ? 'text-red-500' : 'text-zinc-600 dark:text-zinc-300')}>
                                {res.due_date ? new Date(res.due_date).toLocaleDateString('fr-FR') : '—'}
                              </div>
                              {retard > 0 && (
                                <span className="inline-block px-1.5 py-0.5 bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400 rounded text-[0.6875rem] font-bold">+{retard}j</span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              onClick={e => { e.stopPropagation(); deleteReserve(res); }}
                              className="p-1.5 text-[var(--tblr-muted)] hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20 rounded opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 transition-opacity"
                              title="Supprimer" aria-label={`Supprimer la réserve n° ${res.number ?? "—"}`}
                            >
                              <IconTrash size={14} />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </React.Fragment>
                );
              })}
              {visible.length === 0 && (
                <tr>
                  <td colSpan={10} className="px-6 py-8 text-left sm:text-center text-[var(--tblr-muted)] italic"><span className="table-empty-message">Aucune réserve.</span></td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        )}

        <ListFooter shown={shownCount} total={totalCount} onMore={showMore} />
        </>)}
      </div>

      {diffusionOpen && project && settings && (
        <ReserveDiffusionDialog
          kind={apiBase === '/api/gpa-reserves' ? 'gpa' : 'opr'}
          title={title}
          projectId={projectId}
          reserves={reserves}
          couleurs={couleurs}
          plans={plans}
          project={project}
          settings={settings}
          lots={(lotsList ?? []).map(l => ({ id: l.id, lot_number: l.lot_number, lot_title: l.lot_title, contact_id: l.contact_id, contact_name: l.contact_name }))}
          onClose={() => setDiffusionOpen(false)}
        />
      )}

      <AnimatePresence>
      {(creating || openReserve) && (
        <ReserveDetail
          // Clé stable : passer à la réserve voisine ne referme ni ne rouvre la fenêtre (la fiche se réinitialise seule).
          key={creating ? 'new' : 'detail'}
          apiBase={apiBase}
          projectId={projectId}
          reserve={creating ? null : openReserve}
          plans={plans}
          lotsList={lotsList}
          couleurs={couleurs}
          existingMarkers={allMarkers}
          pendingPlan={creating ? { planId: planMode ? planViewId : selectedPlanId, x: annotationCoords?.x, y: annotationCoords?.y } : null}
          nav={!creating && navIndex >= 0 ? {
            index: navIndex,
            total: navList.length,
            onPrev: previous ? () => goTo(previous.id) : undefined,
            onNext: following ? () => goTo(following.id) : undefined,
          } : null}
          onClose={() => { setCreating(false); setOpenReserveId(null); }}
          onSaved={saved => {
            // Une réserve créée est montrée même au-delà de la fenêtre affichée (voir revealId).
            if (!serverReserves.some(r => r.id === saved.id)) setRevealId(saved.id);
            setReserves(prev => prev.some(r => r.id === saved.id) ? prev.map(r => r.id === saved.id ? saved : r) : [...prev, saved]);
            setAnnotationCoords(null);
          }}
          onDeleted={id => setReserves(prev => prev.filter(r => r.id !== id))}
          onConvertedToGpa={onConvertedToGpa}
        />
      )}
      </AnimatePresence>
    </>
  );
}

/**
 * Pied de la liste : « 50 sur 312 affichées » et la suite. La suite se charge toute seule quand le pied
 * approche de l'écran (défilement au doigt) ; le bouton reste pour le clavier et pour un navigateur sans
 * IntersectionObserver. Ne s'affiche pas pour une liste vide.
 */
function ListFooter({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  const { t } = useTranslation();
  const sentinel = useRef<HTMLDivElement>(null);
  const remaining = total - shown;

  // Recréé à chaque page : si le pied est encore à l'écran après l'ajout (grand écran), l'observateur
  // le signale de nouveau et la page suivante vient, jusqu'à ce que le pied sorte du champ.
  useEffect(() => {
    const el = sentinel.current;
    if (remaining <= 0 || !el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) onMore();
    }, { rootMargin: '600px 0px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [remaining, shown, onMore]);

  if (total === 0) return null;
  return (
    <div ref={sentinel} className="px-3 sm:px-4 py-3 border-t border-[var(--tblr-border)] flex items-center justify-between gap-3 flex-wrap">
      <span className="text-xs text-[var(--tblr-muted)] font-medium" aria-live="polite">{t('reserve_tracker_shown_of', { shown, total })}</span>
      {remaining > 0 && (
        <button
          type="button"
          onClick={onMore}
          className="px-4 py-2 pointer-coarse:min-h-11 rounded-lg text-sm font-bold bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-700 text-[var(--tblr-text)]"
        >
          {t('reserve_tracker_show_more', { count: nextChunk(shown, total) })}
        </button>
      )}
    </div>
  );
}

export default ReserveTracker;
