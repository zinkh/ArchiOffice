import { ProReadOnlyPanel } from './ProReadOnlyPanel';
import { appliquerTitresLots, titresModifies } from '../../lib/lotTitles';
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { CCTPEditor } from './CCTPEditor';
import { DPGFWorkspace } from './DPGFWorkspace';
import { MetresWorkspace } from '../metres/MetresWorkspace';
import { BandeauMesures, MesuresContext, useMesuresPlans } from '../metres/mesuresPlans';
import { articlesParPoste } from '../../lib/metreLiaison';
import { EstimationEditor } from './EstimationEditor';
import { ProExportDialog } from './ProExportDialog';
import { BPUWorkspace } from './BPUWorkspace';
import { LotsManager } from './LotsManager';
import { appliquerOrdreLots, comparerNumerosDeLot, lotsDivergent, planImportLots, type LotProjet } from '../../lib/lotsOrder';
import { PrintPageDecorations } from '../PrintPageDecorations';
import { DPGF, Lot, Chapitre, Ligne } from '../../types/dpgf';
import type { BPU, BPURow } from '../../types/bpu';
import { EMPTY_BPU } from '../../types/bpu';
import { dpgfToBpu, bpuToDpgf, assignerReferences } from '../../lib/bpuConvert';
import { exportBPUtoExcel, exportBPUtoPDF } from '../../lib/bpuExport';
import { OffreImportDialog } from './OffreImportDialog';
import { ajouterLignesAuDocument } from '../../lib/postesAjoutes';
import type { LigneImportee } from '../../lib/bpuImport';
import { useSettings } from '../../hooks/useSettings';
import {
  IconLayoutColumns, IconX, IconChevronDown, IconLayoutSidebar, IconPrinter,
  IconChecklist, IconFileImport, IconCamera, IconHistory, IconArrowBackUp, IconArrowForwardUp,
} from '@tabler/icons-react';
import { PillTabs, PillTabItem } from '../ui/PillTabs';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { AutosaveIndicator } from '../projectDetail/AutosaveIndicator';
import { ProConflictBanner } from './ProConflictBanner';
import { loadDPGF, saveDPGF, figerVersion, instantaneAutomatique, signalEnregistrement } from '../../lib/dpgfDocument';
import { ProDraftBanner, ProSaveFailingBanner, ProLoadErrorPanel, ProEmptyRefusedBanner } from './ProSaveBanners';
import { estamperModifications } from '../../lib/modifications';
import type { AutosaveStatus } from '../../hooks/useProjectAutosave';
import { ProToolbar } from './toolbar/ProToolbar';
import { ProSearch } from './toolbar/ProSearch';
import { trouvaillePourPosition, trouvaillePourId, type CibleRecherche, type Trouvaille } from '../../lib/proRecherche';
import { ProControlPanel } from './ProControlPanel';
import { appliquerCorrections } from '../../lib/proCorrections';
import { ProToolbarContext, type ToolbarMenuEntry, type ToolbarRegistration, type ToolbarRegistry } from './toolbar/toolbarState';
import type { ProNotify } from './DPGFWorkspace';
import { useAutosavedDoc, loadProDoc } from '../../hooks/useAutosavedDoc';
import { useDocHistory } from '../../hooks/useDocHistory';
import { apiFetch } from '../../lib/api';
import { useUser } from '../../UserContext';
import { validateProDocument } from '../../lib/proValidation';
import { controlerNormes, type DtuOfficiel } from '../../lib/normesCctp';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { useToastWithUndo } from '../../hooks/useToastWithUndo';
import { Toast } from '../ui/Toast';
import { collectLigneIds, collectNouvellesLignes, lignesPourBibliotheque } from './treeOps';
import { VersionsDialog } from './VersionsDialog';

// ── types ─────────────────────────────────────────────────────────────────────

/** Sous-onglets sans document DPGF ou BPU : ni enregistrement, ni barre d'outils de document. */
const sansDocument = (tab: string) => tab === 'LOTS' || tab === 'METRES';

type SubTab = 'LOTS' | 'CCTP' | 'DPGF' | 'ESTIMATION' | 'METRES' | 'BPU' | 'DQE';
interface DpgfVersion { id: string; label: string; phase?: string; version?: string; created_at: string }

interface ProTabProps {
  /** Données de l'opération pour les textes automatiques du CCTP. */
  contexte?: import('../../lib/cctpVariables').ContexteCctp;
  projectId: string;
  projectName?: string;
  /** Photo du projet, pour la page de garde des exports. */
  projectImageUrl?: string;
  /** Rappelé après création/suppression d'un lot, pour que la fiche projet (qui en garde une copie dans `lots_list`) se resynchronise. */
  onLotsChanged?: () => void;
  /** Article à ouvrir dans le CCTP, demandé depuis un autre écran. */
  articleAOuvrir?: string | null;
  /** Rappelé une fois l'article traité, pour ne pas le rouvrir au prochain affichage. */
  onArticleOuvert?: () => void;
}

const EMPTY_DPGF = (projectId: string): DPGF => ({
  id: 'new',
  projectId,
  titre: 'DPGF',
  version: '1.0',
  dateCreation: new Date().toISOString(),
  statut: 'draft',
  lots: [],
  totalHT: 0,
  TVA: 20,
  totalTTC: 0,
});

// ── Accès au document DPGF ────────────────────────────────────────────────────
// Références stables au niveau du module : passées telles quelles au hook, qui
// les a dans les dépendances de ses effets.

const dpgfLsKey = (projectId: string) => `archioffice_dpgf_${projectId}`;

// Lecture et enregistrement du document avec sa révision : src/lib/dpgfDocument.ts.

// ── Accès au document BPU ─────────────────────────────────────────────────────
// La route rend la ligne entière (document + offres reçues), pas seulement le
// document : les offres vivent dans une colonne séparée pour que
// l'autosauvegarde du document ne les efface pas après un import.

const bpuLsKey = (projectId: string) => `archioffice_bpu_${projectId}`;

// Empreinte du document BPU lu (`_rev`), tenue par affaire : l'enregistrement la renvoie en `?baseRev=`. Si le
// document stocké a changé entre-temps (agent IA, autre onglet), le serveur répond 409 DOC_STALE et n'écrit rien.
const bpuRevisions = new Map<string, string>();

const loadBpuRow = async (projectId: string) => {
  const row = await loadProDoc<BPURow & { _rev?: string }>(`/api/projects/${projectId}/bpu`);
  if (row && typeof row._rev === 'string') bpuRevisions.set(projectId, row._rev); else bpuRevisions.delete(projectId);
  return row;
};

const saveBpu = async (projectId: string, document: BPU, opts?: { confirmEmpty?: boolean }): Promise<void> => {
  const rev = bpuRevisions.get(projectId);
  const params = [rev === undefined ? '' : `baseRev=${encodeURIComponent(rev)}`, opts?.confirmEmpty ? 'confirmEmpty=1' : ''].filter(Boolean).join('&');
  const saved = await apiFetch<{ _rev?: string }>(`/api/projects/${projectId}/bpu${params ? `?${params}` : ''}`, {
    method: 'PUT', body: JSON.stringify({ document }), signal: signalEnregistrement(),
  });
  if (typeof saved?._rev === 'string') bpuRevisions.set(projectId, saved._rev);
};

// Conflit d'enregistrement du BPU : la version qui perd est mise de côté (`block_snapshots`) avant tout remplacement.
const bpuBackupLocal = (projectId: string, mine: BPU) =>
  apiFetch(`/api/projects/${projectId}/snapshots`, { method: 'POST', body: JSON.stringify({ block: 'bpu_data', reason: 'conflit_version_locale', content: { document: mine } }) }).then(() => undefined);
const bpuBackupRemote = (projectId: string) =>
  apiFetch(`/api/projects/${projectId}/snapshots`, { method: 'POST', body: JSON.stringify({ block: 'bpu_data', reason: 'conflit_version_stockee' }) }).then(() => undefined);

// ── component ─────────────────────────────────────────────────────────────────

export const ProTab: React.FC<ProTabProps> = ({ projectId, projectName, projectImageUrl, contexte, onLotsChanged, articleAOuvrir, onArticleOuvert }) => {
  const { t } = useTranslation();
  const { currentUser } = useUser();
  const [activeSubTab, setActiveSubTab] = useState<SubTab>('CCTP');
  const [versions, setVersions] = useState<DpgfVersion[] | null>(null);
  const { confirm: confirmAction, dialog: confirmDialog } = useConfirmDialog();
  const { toast, showToast } = useToastWithUndo();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const compactCctp = useMediaQuery('(max-width: 1023px)');

  // Les actions du document affiché, déclarées par l'atelier (useProToolbar).
  const [toolbar, setToolbar] = useState<ToolbarRegistration | null>(null);
  const toolbarRegistry = useMemo<ToolbarRegistry>(() => ({ register: setToolbar }), []);
  const notify = useCallback<ProNotify>((message, opts) => {
    showToast(message, opts?.type ?? 'success', opts?.action ? { action: opts.action, duration: 6000 } : undefined);
  // showToast change d'identité à chaque rendu mais ne lit que des refs et setState.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── État du formulaire de création d'instantané (remplace window.prompt) ──
  const [snapForm, setSnapForm] = useState<{ label: string; phase: string } | null>(null);

  // Document DPGF partagé par les onglets CCTP, DPGF et ESTIMATION.
  // Conflit d'enregistrement : la version qui perd est mise de côté dans l'historique avant tout remplacement.
  const backupLocal = useCallback((key: string, mine: DPGF) => figerVersion(key, t('pro_conflict_backup_mine'), mine), [t]);
  const backupRemote = useCallback((key: string) => figerVersion(key, t('pro_conflict_backup_stored')), [t]);
  const dpgfDoc = useAutosavedDoc<DPGF>({
    key: projectId, load: loadDPGF, save: saveDPGF, empty: EMPTY_DPGF, lsKey: dpgfLsKey, backupLocal, backupRemote,
    // Une copie du document affiché dans l'historique toutes les 10 minutes, enregistrée ou non.
    snapshot: instantaneAutomatique,
  });
  const { doc: dpgf, setDoc: setDpgf, loading: dpgfLoading, saveStatus, saveNow: handleSave } = dpgfDoc;

  // Mesures des plans, reprises dans le métré des articles (CCTP, DPGF, Estimation).
  const documentDpgf = activeSubTab === 'CCTP' || activeSubTab === 'DPGF' || activeSubTab === 'ESTIMATION';
  const mesuresPlans = useMesuresPlans(projectId, documentDpgf);

  // ── État du rapport de contrôle (remplace window.alert) ──────────────────
  // Volet latéral : les anomalies sont recalculées par le volet à chaque modification du document.
  const [controleOuvert, setControleOuvert] = useState(false);

  const [dtu, setDtu] = useState<DtuOfficiel[] | null>(null);

  const controlerDossier = useCallback(async () => {
    if (!dpgf) return;
    // La liste officielle des DTU ne se charge qu'au contrôle. Sans elle, le volet dit que les normes ne sont pas contrôlées.
    const liste = dtu ?? await apiFetch<{ dtu: DtuOfficiel[] }>('/api/referentiels').then(r => r.dtu ?? [], () => null);
    setDtu(liste);
    const normes = controlerNormes(dpgf, liste ?? []);
    if (liste?.length && !validateProDocument(dpgf).length && !normes.issues.length && !normes.dtu.length && !normes.autres.length) {
      showToast(t('pro_control_toast_ok'), 'success');
      return;
    }
    setControleOuvert(true);
  }, [dpgf, dtu, showToast, t]);

  const creerInstantane = useCallback(async () => {
    if (!dpgf) return;
    // Ouvre le formulaire inline (remplace les deux window.prompt)
    setSnapForm({ label: `${dpgf.version || '1.0'} — ${dpgf.titre}`, phase: '' });
  }, [dpgf]);

  const validerInstantane = useCallback(async (label: string, phase: string) => {
    if (!label.trim() || !dpgf) return;
    setSnapForm(null);
    try {
      // Flush avant de figer : si la sauvegarde échoue, on abandonne.
      await handleSave();
      if (saveStatus === 'error') {
        showToast(t('pro_snap_toast_saved_error'), 'error');
        return;
      }
      await apiFetch(`/api/projects/${projectId}/dpgf/versions`, {
        method: 'POST',
        body: JSON.stringify({ label: label.trim(), phase: phase.trim() || null, version: dpgf.version }),
      });
      showToast(t('pro_snap_toast_frozen', { label: label.trim() }), 'success');
    } catch (e: any) {
      showToast(t('pro_snap_toast_error', { message: e?.message ?? t('pro_snap_toast_network_error') }), 'error');
    }
  }, [dpgf, handleSave, saveStatus, projectId, showToast]);

  const ouvrirVersions = useCallback(async () => {
    setVersions(await apiFetch<DpgfVersion[]>(`/api/projects/${projectId}/dpgf/versions`));
  }, [projectId]);

  // Les offres des entreprises ne se saisissent plus ici : elles sont importées,
  // saisies et comparées dans l'onglet ACT (phase « Collecte des offres »).

  // Vue divisée (DPGF / ESTIMATION)
  const [splitView, setSplitView] = useState(false);
  const [rightProjectId, setRightProjectId] = useState<string>(projectId);

  // Le panneau droit passe par le même hook : il gagne au passage
  // l'autosauvegarde qu'il n'avait pas, seul un bouton manuel le sauvegardait.
  const [rightDpgf, setRightDpgf] = useState<DPGF | null>(null);
  const [rightLoading, setRightLoading] = useState(false);
  useEffect(() => {
    if (!splitView || rightProjectId === projectId) return;
    let cancelled = false;
    setRightLoading(true); setRightDpgf(null);
    loadDPGF(rightProjectId).then(doc => { if (!cancelled) setRightDpgf(doc ?? EMPTY_DPGF(rightProjectId)); })
      .catch(() => { if (!cancelled) setRightDpgf(null); })
      .finally(() => { if (!cancelled) setRightLoading(false); });
    return () => { cancelled = true; };
  }, [splitView, rightProjectId, projectId]);

  // ── Document BPU ────────────────────────────────────────────────────────────
  // Chargé seulement une fois l'un des onglets BPU ou DQE ouvert, et gardé
  // actif ensuite : sans ce verrou, tout projet forfaitaire paierait un appel
  // réseau inutile à chaque ouverture de l'espace PRO.
  const [bpuTouched, setBpuTouched] = useState(false);

  const bpuDoc = useAutosavedDoc<BPU>({
    key: projectId,
    load: useCallback(async (id: string) => {
      const row = await loadBpuRow(id);
      // Les offres voyagent avec la ligne mais ne font pas partie du document
      // que l'éditeur réécrit : elles se lisent dans l'onglet ACT.
      return row?.document && Object.keys(row.document).length ? row.document : null;
    }, []),
    save: saveBpu, empty: EMPTY_BPU, lsKey: bpuLsKey,
    backupLocal: bpuBackupLocal, backupRemote: bpuBackupRemote,
    enabled: bpuTouched,
  });
  const { doc: bpu, setDoc: setBpu, loading: bpuLoading, saveStatus: bpuSaveStatus, saveNow: handleBpuSave } = bpuDoc;

  const isBpuTab = activeSubTab === 'BPU' || activeSubTab === 'DQE';

  // La liste des lots du projet fait foi : son ordre et ses numéros sont
  // reportés sur le DPGF (donc le CCTP, même document) et sur le bordereau.
  // Lots du projet : source de vérité, lus avant tout alignement.
  const [projectLots, setProjectLots] = useState<LotProjet[]>([]);
  const [projectLotsLoaded, setProjectLotsLoaded] = useState(false);
  useEffect(() => {
    let annule = false;
    setProjectLotsLoaded(false);
    apiFetch<any[]>(`/api/projects/${projectId}/lots`)
      .then(rows => {
        if (annule) return;
        setProjectLots((rows ?? [])
          .map(r => ({ id: r.id, lot_number: r.lot_number, lot_title: r.lot_title }))
          .sort((a, b) => comparerNumerosDeLot(a.lot_number, b.lot_number)));
        setProjectLotsLoaded(true);
      })
      .catch(() => { if (!annule) setProjectLotsLoaded(true); });
    return () => { annule = true; };
  }, [projectId]);

  // Le document et la liste des lots divergent (CCTP rédigé avant la liste, par
  // exemple) : rien n'est modifié en silence, l'architecte choisit le sens.
  const divergence = projectLotsLoaded && !dpgfLoading && lotsDivergent(dpgf, projectLots);
  const [lotsVersion, setLotsVersion] = useState(0);

  const [titleError, setTitleError] = useState('');
  const [renaming, setRenaming] = useState(0);
  const currentTitles = useRef({ dpgf, bpu, projectLots, projectId });
  currentTitles.current = { dpgf, bpu, projectLots, projectId };
  const titleQueue = useRef(Promise.resolve());
  const renameLot = (id: string, title: string): Promise<void> => {
    const titre = title.trim();
    if (!titre) { setTitleError('Le titre du lot ne peut pas être vide.'); return Promise.reject(new Error('Le titre du lot ne peut pas être vide.')); }
    setRenaming(n => n + 1); setTitleError('');
    const operation = titleQueue.current.catch(() => {}).then(async () => {
      await apiFetch(`/api/lots/${id}`, { method: 'PUT', body: JSON.stringify({ lot_title: titre }) });
      const current = currentTitles.current;
      if (current.projectId !== projectId) return;
      const lots = current.projectLots.map(l => l.id === id ? { ...l, lot_title: titre } : l);
      setProjectLots(lots);
      const nextDpgf = current.dpgf && appliquerTitresLots(current.dpgf, lots);
      const nextBpu = current.bpu && appliquerTitresLots(current.bpu, lots);
      if (nextDpgf) setDpgf(nextDpgf);
      if (nextBpu) setBpu(nextBpu);
      currentTitles.current = { ...current, projectLots: lots, dpgf: nextDpgf, bpu: nextBpu };
      setLotsVersion(v => v + 1); onLotsChanged?.();
    }).catch(e => {
      if (currentTitles.current.projectId === projectId) setTitleError(e instanceof Error ? e.message : 'Échec de la synchronisation des titres.');
      throw e;
    }).finally(() => setRenaming(n => Math.max(0, n - 1)));
    titleQueue.current = operation;
    return operation;
  };
  // Annuler / rétablir (Ctrl+Z) : le document du CCTP, du DPGF et de l'estimation est UN seul arbre, donc UN seul
  // historique, alimenté par `editDpgf` (les modifications faites par l'utilisateur). Les synchronisations
  // automatiques avec la liste des lots (`setDpgf` direct) n'y entrent pas : les annuler serait aussitôt défait.
  const historiqueDpgf = useDocHistory<DPGF>(projectId);
  const dpgfCourant = useRef<DPGF | null>(null);
  dpgfCourant.current = dpgf;
  /** Pose le document et répercute un titre de lot modifié sur la liste des lots du projet. */
  const appliquerDpgf = (next: DPGF) => {
    const changes = dpgf ? titresModifies(dpgf, next) : [];
    setDpgf(next);
    for (const change of changes) void renameLot(change.id, change.titre).catch(() => {});
  };
  const editDpgf = (editee: DPGF) => {
    // Date et auteur de la dernière modification de chaque élément, affichés tout de suite ; le serveur les
    // pose pour de bon à l'enregistrement (sa date, la personne authentifiée) et les relit au chargement.
    const next = estamperModifications(dpgf, editee, currentUser?.name?.trim() || 'Équipe', new Date().toISOString());
    const beforeIds = new Set<string>();
    collectLigneIds(dpgf, beforeIds);
    const added = lignesPourBibliotheque(collectNouvellesLignes(next, beforeIds));
    if (added.length) void apiFetch('/api/price-library/bulk', {
      method: 'POST',
      body: JSON.stringify({ items: added.map(x => ({ code: x.numero, designation: x.designation, unite: x.unite, prix_unitaire: x.prixUnitaire, source: `projet:${projectId}` })) }),
    }).catch(() => {});
    historiqueDpgf.enregistrer(dpgf, next);
    appliquerDpgf(next);
  };
  // Une annulation ne renvoie rien à la bibliothèque d'ouvrages (elle ne l'a pas enrichie par défaut) : elle
  // restaure le document et, au besoin, le titre des lots.
  const annulerDpgf = () => {
    const cible = historiqueDpgf.annuler(dpgfCourant.current);
    if (!cible) return;
    appliquerDpgf(cible);
    showToast(t('pro_undo_done'), 'success');
  };
  const retablirDpgf = () => {
    const cible = historiqueDpgf.retablir(dpgfCourant.current);
    if (!cible) return;
    appliquerDpgf(cible);
    showToast(t('pro_redo_done'), 'success');
  };
  // Même principe pour le BPU et le DQE (un seul document, `bpu_data`) : un historique alimenté par `editBpu`.
  const historiqueBpu = useDocHistory<BPU>(projectId);
  const bpuCourant = useRef<BPU | null>(null);
  bpuCourant.current = bpu;
  const appliquerBpu = (next: BPU) => {
    const changes = bpu ? titresModifies(bpu, next) : [];
    setBpu(next);
    for (const change of changes) void renameLot(change.id, change.titre).catch(() => {});
  };
  const annulerBpu = () => {
    const cible = historiqueBpu.annuler(bpuCourant.current);
    if (!cible) return;
    appliquerBpu(cible);
    showToast(t('pro_undo_done'), 'success');
  };
  const retablirBpu = () => {
    const cible = historiqueBpu.retablir(bpuCourant.current);
    if (!cible) return;
    appliquerBpu(cible);
    showToast(t('pro_redo_done'), 'success');
  };
  const editBpu = (next: BPU) => {
    const beforeIds = new Set<string>();
    collectLigneIds(bpu, beforeIds);
    const added = lignesPourBibliotheque(collectNouvellesLignes(next, beforeIds));
    if (added.length) void apiFetch('/api/price-library/bulk', {
      method: 'POST',
      body: JSON.stringify({ items: added.map(x => ({ code: x.numero, designation: x.designation, unite: x.unite, prix_unitaire: x.prixUnitaire, source: `projet:${projectId}` })) }),
    }).catch(() => {});
    historiqueBpu.enregistrer(bpu, next);
    appliquerBpu(next);
  };

  const displayedRightDpgf = rightProjectId === projectId ? dpgf : rightDpgf;
  const displayedRightLoading = rightProjectId === projectId ? dpgfLoading : rightLoading;

  // Sans lot au projet, les documents ne sont pas touchés : une liste vide
  // ne doit pas vider un CCTP déjà rédigé.
  const synchroniserLots = useCallback((lotsProjet: LotProjet[]) => {
    setProjectLots(lotsProjet);
    if (lotsProjet.length) {
      if (dpgf) setDpgf(lotsDivergent(dpgf, lotsProjet) ? appliquerTitresLots(dpgf, lotsProjet) : appliquerOrdreLots(dpgf, lotsProjet, { chapitresParDefaut: true }));
      if (bpuTouched && bpu) setBpu(lotsDivergent(bpu, lotsProjet) ? appliquerTitresLots(bpu, lotsProjet) : appliquerOrdreLots(bpu, lotsProjet));
    }
    onLotsChanged?.();
  }, [dpgf, setDpgf, bpuTouched, bpu, setBpu, onLotsChanged]);

  // À l'ouverture, un document dont les lots sont tous rattachés à la liste
  // (ou sans lot) est aligné une seule fois : numéros et intitulés identiques.
  const lotsAlignesPour = useRef<string | null>(null);
  useEffect(() => {
    if (dpgfLoading || !dpgf || !projectLotsLoaded) return;
    if (lotsAlignesPour.current === projectId) return;
    lotsAlignesPour.current = projectId;
    if (projectLots.length && !lotsDivergent(dpgf, projectLots)) setDpgf(appliquerOrdreLots(dpgf, projectLots, { chapitresParDefaut: true }));
  }, [dpgfLoading, dpgf, projectLotsLoaded, projectLots, projectId, setDpgf]);
  useEffect(() => { lotsAlignesPour.current = null; }, [projectId]);

  /** Sens document → liste : la liste des lots reprend numéros et intitulés du CCTP/DPGF. */
  const importerLotsDuDocument = useCallback(async () => {
    if (!dpgf) return;
    const plan = planImportLots(dpgf, projectLots);
    try {
      const rattachement = new Map<string, string>();
      for (const l of plan) {
        if (l.projectLotId) {
          await apiFetch(`/api/lots/${l.projectLotId}`, { method: 'PUT', body: JSON.stringify({ lot_number: l.numero, lot_title: l.titre }) });
          rattachement.set(l.lotDocId, l.projectLotId);
        } else {
          const { id } = await apiFetch<{ id: string }>(`/api/projects/${projectId}/lots`, { method: 'POST', body: JSON.stringify({ lot_number: l.numero, lot_title: l.titre }) });
          rattachement.set(l.lotDocId, id);
        }
      }
      const rows = await apiFetch<any[]>(`/api/projects/${projectId}/lots`);
      const lotsProjet = (rows ?? [])
        .map(r => ({ id: r.id, lot_number: r.lot_number, lot_title: r.lot_title }))
        .sort((a, b) => comparerNumerosDeLot(a.lot_number, b.lot_number));
      const lie = { ...dpgf, lots: dpgf.lots.map(l => ({ ...l, projectLotId: rattachement.get(l.id) ?? l.projectLotId })) };
      setProjectLots(lotsProjet);
      setDpgf(appliquerOrdreLots(lie, lotsProjet, { chapitresParDefaut: true }));
      if (bpuTouched && bpu && !lotsDivergent(bpu, lotsProjet)) setBpu(appliquerOrdreLots(bpu, lotsProjet));
      setLotsVersion(v => v + 1);
      onLotsChanged?.();
    } catch (e: any) {
      showToast(`Import des lots impossible : ${e?.message ?? String(e)}`, 'error');
    }
  }, [dpgf, projectLots, projectId, setDpgf, bpuTouched, bpu, setBpu, onLotsChanged, showToast]);

  /** Sens liste → document : le document reprend exactement la liste (lots hors liste retirés après confirmation). */
  const alignerDocumentSurListe = useCallback(async () => {
    if (!dpgf) return;
    const apres = appliquerOrdreLots(dpgf, projectLots, { rapprocher: true, retirerHorsProjet: true, chapitresParDefaut: true });
    const perdus = dpgf.lots.length - apres.lots.filter(l => dpgf.lots.some(x => x.id === l.id)).length;
    const avecContenu = dpgf.lots.filter(l => !apres.lots.some(x => x.id === l.id) && (l.chapitres ?? []).some(c => c.lignes?.length || (c.cctpDescription ?? '').trim()));
    const detail = avecContenu.length
      ? `, dont ${avecContenu.length} avec du contenu (${avecContenu.map(l => `${l.numero} ${l.titre}`).slice(0, 5).join(' ; ')}).`
      : '.';
    const confirmed = await confirmAction({
      title: 'Aligner le CCTP/DPGF sur la liste des lots ?',
      message: `${perdus} lot(s) absent(s) de la liste seront retirés${detail}`,
      confirmLabel: 'Aligner',
      cancelLabel: 'Annuler',
      tone: perdus > 0 ? 'danger' : 'primary',
    });
    if (!confirmed) return;
    setDpgf(apres);
    if (bpuTouched && bpu) setBpu(appliquerOrdreLots(bpu, projectLots, { rapprocher: true, retirerHorsProjet: true }));
  }, [dpgf, projectLots, setDpgf, bpuTouched, bpu, setBpu, confirmAction]);

  // Le bordereau, chargé plus tard, est aligné de la même façon à son ouverture.
  const bpuAligne = useRef<string | null>(null);
  useEffect(() => {
    if (!bpuTouched || bpuLoading || !bpu || !projectLotsLoaded) return;
    if (bpuAligne.current === projectId) return;
    bpuAligne.current = projectId;
    if (projectLots.length && bpu.lots.length && !lotsDivergent(bpu, projectLots)) setBpu(appliquerOrdreLots(bpu, projectLots));
  }, [bpuTouched, bpuLoading, bpu, projectLotsLoaded, projectLots, projectId, setBpu]);
  useEffect(() => { bpuAligne.current = null; }, [projectId]);
  useEffect(() => { if (isBpuTab) setBpuTouched(true); }, [isBpuTab]);

  // Initialise le bordereau depuis le DPGF, en préservant tout ce qui a déjà
  // été saisi côté BPU — l'action doit pouvoir être relancée sans dégât.
  const initBpuFromDpgf = useCallback(() => {
    if (!dpgf) return;
    setBpu(assignerReferences(dpgfToBpu(dpgf, bpu)));
  }, [dpgf, bpu, setBpu]);

  // Reverser un DQE dans le DPGF écrase des prix : on montre les écarts avant.
  const pushBpuToDpgf = useCallback(async () => {
    if (!bpu || !dpgf) return;
    const { dpgf: next, diff } = bpuToDpgf(bpu, dpgf);
    const messageLines = [
      t('pro_tab_bpu_revert_modified_count', { count: diff.modifies.length }),
      diff.nonChiffres.length ? t('pro_tab_bpu_revert_not_priced_count', { count: diff.nonChiffres.length }) : '',
      diff.absentsDuDpgf.length ? t('pro_tab_bpu_revert_absent_count', { count: diff.absentsDuDpgf.length }) : '',
      ...diff.modifies.slice(0, 12).map(m => `${m.numero} ${m.designation} : ${m.ancien} → ${m.nouveau} €`),
      diff.modifies.length > 12 ? t('pro_tab_bpu_revert_more_count', { count: diff.modifies.length - 12 }) : '',
    ].filter(Boolean);
    const confirmed = await confirmAction({
      title: t('pro_tab_bpu_revert_confirm'),
      message: (
        <ul className="mt-1 space-y-0.5 text-xs font-mono">
          {messageLines.map((l, i) => <li key={i}>{l}</li>)}
        </ul>
      ),
      confirmLabel: 'Reverser dans le DPGF',
      cancelLabel: 'Annuler',
      tone: 'danger',
    });
    if (confirmed) setDpgf(next);
  }, [bpu, dpgf, setDpgf, t, confirmAction]);

  // Les exports portent la charte du cabinet : en-tête avec logo et
  // coordonnées, pied de page adresse et SIRET, pagination « P1|2 ».
  const { settings } = useSettings();

  /**
   * Un bordereau part chez les entreprises avec sa colonne « Réf. » : ce sont
   * ces références qui permettront de rapprocher le fichier renvoyé. On les
   * attribue donc avant d'exporter, et on les persiste.
   */
  const preparerBpuPourExport = useCallback((): BPU | null => {
    if (!bpu) return null;
    const avecRefs = assignerReferences(bpu);
    if (avecRefs !== bpu) setBpu(avecRefs);
    return avecRefs;
  }, [bpu, setBpu]);

  const [showExport, setShowExport] = useState(false);

  /** Envoie les articles sélectionnés vers la bibliothèque de prix du cabinet. */
  const envoyerVersBibliotheque = useCallback(async (lignes: any[]) => {
    if (!lignes.length) return;
    try {
      const res = await apiFetch<{ created: number; updated: number; prixRemontes?: number }>('/api/price-library/bulk', {
        method: 'POST',
        body: JSON.stringify({
          items: lignes.map(l => ({
            code: l.numero, designation: l.designation, unite: l.unite,
            prix_unitaire: l.prixUnitaire, source: `projet:${projectId}`, explicite: true,
          })),
        }),
      });
      const historique = res.prixRemontes
        ? t('pro_tab_library_history_suffix', { count: res.prixRemontes })
        : '';
      showToast(t('pro_tab_library_updated', { created: res.created, updated: res.updated, historique }), 'success');
    } catch (e: any) {
      showToast(t('pro_tab_library_send_failed', { error: e?.message ?? t('pro_tab_unknown_error') }), 'error');
    }
  }, [projectId, t, showToast]);

  // ── Import d'un fichier dans un document vierge ─────────────────────────────
  // Import d'un fichier dans un document encore vierge : le CCTP et le DPGF
  // partagent le même arbre, le DQE et le BPU aussi.
  const [importDocCible, setImportDocCible] = useState<'dpgf' | 'bpu' | null>(null);
  // Fichier déposé par glisser-déposer sur le DQE/BPU : l'import s'ouvre dessus.
  const [fichierDepose, setFichierDepose] = useState<File | null>(null);
  const deposerFichierBpu = (fichier: File) => {
    if (!/\.(xlsx|xls|ods|csv)$/i.test(fichier.name)) {
      notify(fichier.name.toLowerCase().endsWith('.pdf')
        ? "L'import d'un PDF n'est pas pris en charge : déposez le bordereau au format Excel, ODS ou CSV."
        : 'Format non pris en charge : déposez un fichier Excel, ODS ou CSV.', { type: 'error' });
      return;
    }
    setFichierDepose(fichier);
    // Bordereau vierge : les lignes deviennent des articles. Sinon c'est une offre,
    // qui se rapproche et se saisit dans l'onglet ACT.
    if (!bpu || bpu.lots.length === 0) setImportDocCible('bpu');
    else notify("L'offre d'une entreprise s'importe dans l'onglet ACT, phase « Collecte des offres ».", { type: 'success' });
  };

  /**
   * Les lignes du fichier deviennent des articles du document. `setDpgf`/`setBpu`
   * directement, et non `editDpgf`/`editBpu` : ceux-ci enverraient chaque
   * nouvelle ligne à la bibliothèque d'ouvrages, or des centaines de lignes
   * reprises d'un fichier tiers n'ont pas à l'enrichir d'office.
   */
  const creerArticlesDepuisFichier = useCallback((sources: LigneImportee[]) => {
    if (importDocCible === 'bpu' && bpu) {
      const { lots, ajoutes } = ajouterLignesAuDocument(bpu.lots, sources);
      setBpu({ ...bpu, lots });
      showToast(`${ajoutes} article(s) ajouté(s) au bordereau.`, 'success');
    } else if (dpgf) {
      const { lots, ajoutes } = ajouterLignesAuDocument(dpgf.lots, sources);
      setDpgf({ ...dpgf, lots });
      showToast(`${ajoutes} article(s) ajouté(s) au document.`, 'success');
    }
  }, [importDocCible, bpu, dpgf, setBpu, setDpgf, showToast]);

  // Cross-panel DnD : la ligne draguée depuis le panneau droit est déposée dans
  // le panneau gauche (DPGFWorkspace) via onDropExternal.
  const [draggedLigne, setDraggedLigne] = useState<Ligne | null>(null);
  const handleDropExternal = useCallback((ligne: Ligne) => {
    setDraggedLigne(null);
    if (!dpgf) return;
    const lots = dpgf.lots;
    if (!lots.length) return;
    const lastLot = lots[lots.length - 1];
    const chaps = lastLot.chapitres;
    if (!chaps.length) return;
    const lastChap = chaps[chaps.length - 1];
    const newLigne = { ...ligne, id: `ext_${Date.now()}` };
    const nextChap = { ...lastChap, lignes: [...(lastChap.lignes ?? []), newLigne] };
    const nextLot = { ...lastLot, chapitres: chaps.map((c: Chapitre, i: number) => i === chaps.length - 1 ? nextChap : c) };
    editDpgf({ ...dpgf, lots: lots.map((l: Lot, i: number) => i === lots.length - 1 ? nextLot : l) });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dpgf]);

  // Cross-panel DnD pour CCTPEditor : même logique que handleDropExternal mais
  // la ligne est ajoutée au dernier chapitre du dernier lot du DPGF (CCTP).
  const handleDropExternalCctp = useCallback((ligne: Ligne) => {
    setDraggedLigne(null);
    if (!dpgf) return;
    const lots = dpgf.lots;
    if (!lots.length) return;
    const lastLot = lots[lots.length - 1];
    const chaps = lastLot.chapitres;
    if (!chaps.length) return;
    const lastChap = chaps[chaps.length - 1];
    const newLigne = { ...ligne, id: `ext_cctp_${Date.now()}` };
    const nextChap = { ...lastChap, lignes: [...(lastChap.lignes ?? []), newLigne] };
    const nextLot = { ...lastLot, chapitres: chaps.map((c: Chapitre, i: number) => i === chaps.length - 1 ? nextChap : c) };
    editDpgf({ ...dpgf, lots: lots.map((l: Lot, i: number) => i === lots.length - 1 ? nextLot : l) });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dpgf]);

  // Shared tree panel state for DPGF / ESTIMATION
  const [showTree, setShowTree] = useState(true);
  const toggleTree = () => setShowTree(v => !v);

  // ── Browser print with page isolation ───────────────────────────────────────
  const handlePrint = useCallback(() => {
    document.body.classList.add('printing-pro');
    window.print();
  }, []);

  useEffect(() => {
    const cleanup = () => document.body.classList.remove('printing-pro');
    window.addEventListener('afterprint', cleanup);
    return () => window.removeEventListener('afterprint', cleanup);
  }, []);

  // ── Tab labels ───────────────────────────────────────────────────────────────
  // Casse normale ; les sigles gardent leurs capitales et leur nom complet en infobulle.
  const TABS: PillTabItem[] = [
    { id: 'LOTS', label: t('pro_tab_lots') },
    { id: 'CCTP', label: 'CCTP', title: t('pro_tab_cctp_title') },
    { id: 'DPGF', label: 'DPGF', title: t('pro_tab_dpgf_title') },
    { id: 'ESTIMATION', label: t('pro_tab_estimation') },
    { id: 'METRES', label: t('pro_tab_metres'), title: t('pro_tab_metres_title') },
    { id: 'BPU', label: 'BPU', title: t('pro_tab_bpu_title') },
    { id: 'DQE', label: 'DQE', title: t('pro_tab_dqe_title') },
  ];

  const canSplit = activeSubTab === 'CCTP' || activeSubTab === 'DPGF' || activeSubTab === 'ESTIMATION';

  // Un seul indicateur, toujours celui du document à l'écran. Le hook revient
  // à « idle » deux secondes après un enregistrement : un document chargé et
  // sans modification en attente est enregistré, on le dit.
  const activeSaveStatus = isBpuTab ? bpuSaveStatus : saveStatus;
  const activeDoc = isBpuTab ? bpuDoc : dpgfDoc;
  const activeLoaded = isBpuTab ? !bpuLoading && !!bpu : !dpgfLoading && !!dpgf;
  // « Enregistré » ne se dit que quand rien n'attend : une saisie dans le délai avant envoi est « en attente ».
  const indicatorStatus: AutosaveStatus = sansDocument(activeSubTab) || !activeLoaded ? 'idle'
    : activeSaveStatus === 'idle' ? (activeDoc.dirty ? 'pending' : 'saved')
    : activeSaveStatus === 'conflict' || activeSaveStatus === 'empty-refused' ? 'error' : activeSaveStatus;
  const saveActive = isBpuTab ? handleBpuSave : handleSave;

  // Ctrl+S (⌘+S) enregistre tout de suite le document à l'écran.
  const saveActiveRef = useRef<(() => Promise<void>) | null>(null);
  saveActiveRef.current = sansDocument(activeSubTab) ? null : saveActive;
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 's') return;
      if (!saveActiveRef.current) return;
      e.preventDefault();
      void saveActiveRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Ctrl+Z annule, Ctrl+Maj+Z ou Ctrl+Y rétablit, sur le document à l'écran : celui du CCTP, du DPGF et de
  // l'estimation, ou celui du BPU et du DQE. Dans un champ de saisie, c'est l'annulation du champ lui-même qui
  // joue : on n'y touche pas.
  const documentAnnulable = !sansDocument(activeSubTab);
  const historiqueActif = isBpuTab ? historiqueBpu : historiqueDpgf;
  const annulerActif = isBpuTab ? annulerBpu : annulerDpgf;
  const retablirActif = isBpuTab ? retablirBpu : retablirDpgf;
  const annulationRef = useRef<{ actif: boolean; annuler: () => void; retablir: () => void }>({ actif: false, annuler: annulerActif, retablir: retablirActif });
  annulationRef.current = { actif: documentAnnulable, annuler: annulerActif, retablir: retablirActif };
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || !annulationRef.current.actif) return;
      const touche = e.key.toLowerCase();
      const refaire = touche === 'y' || (touche === 'z' && e.shiftKey);
      if (touche !== 'z' && touche !== 'y') return;
      const cible = e.target as HTMLElement | null;
      if (cible?.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"]')) return;
      e.preventDefault();
      if (refaire) annulationRef.current.retablir(); else annulationRef.current.annuler();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Menu « ⋯ » : ce qui concerne le dossier PRO plutôt que le document.
  const hasTree = !sansDocument(activeSubTab);
  // Recherche : la trouvaille choisie est relue par l'atelier ouvert, qui la
  // déplie, la sélectionne et la montre (useCibleRecherche). Elle ne survit pas
  // à un changement d'onglet.
  const [cibleRecherche, setCibleRecherche] = useState<CibleRecherche | null>(null);
  const nonceRecherche = useRef(0);
  // Une cible posée par « Ouvrir dans le CCTP » doit survivre au changement d'onglet qu'elle provoque.
  const garderCible = useRef(false);
  useEffect(() => {
    if (garderCible.current) { garderCible.current = false; return; }
    setCibleRecherche(null);
  }, [activeSubTab]);
  const ouvrirDansCctp = (pos: Pick<Trouvaille, 'kind' | 'lotIdx' | 'chapIdx' | 'lignePath'>) => {
    const t = trouvaillePourPosition(dpgf, pos);
    if (!t) return;
    garderCible.current = activeSubTab !== 'CCTP';
    setCibleRecherche({ ...t, nonce: ++nonceRecherche.current });
    setActiveSubTab('CCTP');
  };
  // Rapport de contrôle : ouvre l'article dans l'atelier affiché s'il montre le CCTP/DPGF (CCTP, DPGF, estimation), sinon dans le CCTP.
  const allerALAnomalie = (articleId: string) => {
    const t = trouvaillePourId(dpgf, articleId);
    if (!t) return;
    const atelierDocument = activeSubTab === 'CCTP' || activeSubTab === 'DPGF' || activeSubTab === 'ESTIMATION';
    garderCible.current = !atelierDocument;
    setCibleRecherche({ ...t, nonce: ++nonceRecherche.current });
    if (!atelierDocument) setActiveSubTab('CCTP');
  };
  useEffect(() => {
    if (!articleAOuvrir || dpgfLoading || !dpgf) return;
    if (trouvaillePourId(dpgf, articleAOuvrir)) allerALAnomalie(articleAOuvrir);
    else showToast(t('pro_article_absent'), 'error');
    onArticleOuvert?.();
  // Une seule ouverture par demande : les fonctions changent d'identité à chaque rendu.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [articleAOuvrir, dpgfLoading, !dpgf]);
  const docRecherche = sansDocument(activeSubTab) ? null : isBpuTab ? bpu : dpgf;
  const cibleImportFichier: 'dpgf' | 'bpu' | null = isBpuTab ? 'bpu' : (activeSubTab === 'CCTP' || activeSubTab === 'DPGF') ? 'dpgf' : null;
  const dossierEntries: ToolbarMenuEntry[] = [
    ...(cibleImportFichier ? [
      { id: 'pro-import-doc', label: t('pro_import_document'), icon: <IconFileImport size={16} />, onClick: () => setImportDocCible(cibleImportFichier), disabled: cibleImportFichier === 'bpu' ? !bpu : !dpgf },
      { id: 'pro-import-sep', separator: true as const },
    ] : []),
    ...(!isBpuTab && !sansDocument(activeSubTab) ? [
      { id: 'pro-check', label: t('pro_dossier_check'), icon: <IconChecklist size={16} />, onClick: controlerDossier, disabled: !dpgf },
      { id: 'pro-freeze', label: t('pro_dossier_freeze'), icon: <IconCamera size={16} />, onClick: () => { void creerInstantane(); }, disabled: !dpgf },
      { id: 'pro-history', label: t('pro_dossier_history'), icon: <IconHistory size={16} />, onClick: () => { void ouvrirVersions(); } },
    ] : []),
    ...(canSplit && !(activeSubTab === 'CCTP' && compactCctp) ? [{ id: 'pro-compare', label: t('pro_dossier_compare'), icon: <IconLayoutColumns size={16} />, onClick: () => setSplitView(v => !v), checked: splitView }] : []),
    ...(hasTree && !isMobile && !(activeSubTab === 'CCTP' && compactCctp) ? [{ id: 'pro-tree', label: t('pro_dossier_show_structure'), icon: <IconLayoutSidebar size={16} />, onClick: toggleTree, checked: showTree }] : []),
    { id: 'pro-print-sep', separator: true as const },
    { id: 'pro-print', label: t('pro_dossier_print'), icon: <IconPrinter size={16} />, onClick: handlePrint },
  ];
  const activeVersion = (isBpuTab ? bpu?.version : dpgf?.version) ?? '1.0';

  const PRINT_TITLES: Record<SubTab, string> = {
    LOTS:       'Lots de travaux',
    CCTP:       'CCTP — Cahier des Clauses Techniques Particulières',
    DPGF:       'DPGF — Décomposition du Prix Global et Forfaitaire',
    ESTIMATION: 'Estimation Prévisionnelle',
    METRES:     'Métrés sur plan',
    BPU:        'BPU — Bordereau de Prix Unitaires',
    DQE:        'DQE — Détail Quantitatif Estimatif',
  };

  return (
    <MesuresContext.Provider value={mesuresPlans}>
    <ProToolbarContext.Provider value={toolbarRegistry}>
    <div id="printable-pro" className="flex flex-col h-[calc(100dvh-200px)] min-h-[500px] lg:h-full lg:min-h-[28rem]">

      {/* Print decorations — invisible on screen, fixed header/footer + QR when printing */}
      {(dpgf || bpu) && (
        <PrintPageDecorations
          title={PRINT_TITLES[activeSubTab]}
          subtitle={projectName}
          reference={`v${activeVersion}`}
          projectUrl={`${window.location.origin}/projects/${projectId}`}
        />
      )}

      {/* ── Sous-onglets, état d'enregistrement, actions du document ─────────── */}
      <div
        className="no-print flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-2 shrink-0"
        style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface)' }}
      >
        <PillTabs tabs={TABS} activeId={activeSubTab} onChange={id => setActiveSubTab(id as SubTab)} ariaLabel={t('pro_tabs_label')} className="max-md:w-full" />
        <AutosaveIndicator status={indicatorStatus} onRetry={() => { void saveActive(); }} />
        {documentAnnulable && (
          <div className="inline-flex items-center gap-0.5" role="group" aria-label={t('pro_undo_group')}>
            {[
              { id: 'undo', label: t('pro_undo'), icon: <IconArrowBackUp size={16} aria-hidden />, onClick: annulerActif, disabled: !historiqueActif.peutAnnuler },
              { id: 'redo', label: t('pro_redo'), icon: <IconArrowForwardUp size={16} aria-hidden />, onClick: retablirActif, disabled: !historiqueActif.peutRetablir },
            ].map(b => (
              <button
                key={b.id} type="button" onClick={b.onClick} disabled={b.disabled}
                aria-label={b.label} title={`${b.label} (${b.id === 'undo' ? 'Ctrl+Z' : 'Ctrl+Maj+Z'})`}
                className="w-8 h-8 pointer-coarse:w-10 pointer-coarse:h-10 inline-flex items-center justify-center rounded hover:bg-[var(--tblr-surface-2)] disabled:opacity-40 disabled:pointer-events-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)]"
                style={{ color: 'var(--tblr-muted)' }}
              >
                {b.icon}
              </button>
            ))}
          </div>
        )}
        <div className="ml-auto min-w-0">
          <ProToolbar
            items={sansDocument(activeSubTab) ? [] : toolbar?.source.current ?? []}
            resolve={() => toolbar?.source.current ?? []}
            dossierEntries={dossierEntries}
            dossierLabel={t('pro_dossier_menu')}
            isMobile={isMobile}
            onExport={() => { setBpuTouched(true); setShowExport(true); }}
            search={docRecherche ? (
              <ProSearch
                key={activeSubTab}
                doc={docRecherche}
                cctp={activeSubTab === 'CCTP'}
                onPick={trouvaille => setCibleRecherche({ ...trouvaille, nonce: ++nonceRecherche.current })}
              />
            ) : undefined}
          />
        </div>
      </div>
      {!sansDocument(activeSubTab) && activeSaveStatus === 'conflict' && <ProConflictBanner onResolve={async choice => {
        await activeDoc.resolveConflict(choice);
        // « Recharger » remplace le document par la version à jour : l'historique n'a plus de sens.
        if (choice === 'reload') (isBpuTab ? historiqueBpu : historiqueDpgf).vider();
      }} />}
      {!sansDocument(activeSubTab) && activeLoaded && activeDoc.recovered && (
        <ProDraftBanner
          enregistreLe={activeDoc.recovered.enregistreLe}
          historique={!isBpuTab}
          onRestore={async () => {
            await activeDoc.restoreRecovered();
            // La saisie reprise remplace le document à l'écran : l'ancien « annuler » ne décrit plus rien.
            (isBpuTab ? historiqueBpu : historiqueDpgf).vider();
          }}
          onDiscard={activeDoc.discardRecovered}
        />
      )}
      {!sansDocument(activeSubTab) && activeLoaded && activeSaveStatus === 'error' && activeDoc.failingSince !== null && (
        <ProSaveFailingBanner failingSince={activeDoc.failingSince} lastError={activeDoc.lastError} onRetry={saveActive} />
      )}
      {!sansDocument(activeSubTab) && activeLoaded && activeDoc.emptyRefused && (
        <ProEmptyRefusedBanner onConfirm={activeDoc.confirmEmptySave} onReload={activeDoc.reload} />
      )}
      {showExport && dpgf && (
        <ProExportDialog
          dpgf={dpgf}
          bpu={bpu}
          bpuLoading={bpuLoading || !bpuTouched}
          ongletActif={activeSubTab}
          projectName={projectName}
          projectImageUrl={projectImageUrl}
          contexte={contexte}
          settings={settings ?? {}}
          prepareBpu={preparerBpuPourExport}
          notify={(message, opts) => notify(message, opts)}
          onClose={() => setShowExport(false)}
        />
      )}

      {renaming > 0 && <p role="status" className="px-3 text-sm">Synchronisation des titres de lots…</p>}
      {titleError && <p role="alert" className="px-3 text-sm text-red-600">{titleError} Le titre n’a pas été enregistré ; réessayez le renommage.</p>}
      <VersionsDialog
        versions={versions}
        onClose={() => setVersions(null)}
        confirmAction={confirmAction}
        onRestore={async (v) => {
          await apiFetch<DPGF>(`/api/projects/${projectId}/dpgf/versions/${v.id}/restore`, { method: 'POST' });
          // La restauration fait avancer la révision côté serveur : on relit (document ET révision), sinon
          // la sauvegarde suivante serait refusée comme un faux conflit.
          await dpgfDoc.reload();
          // Le document vient d'être remplacé par une version figée : annuler y ramènerait de l'ancien.
          historiqueDpgf.vider();
          setVersions(null);
          showToast(t('pro_versions_toast_restored', { label: v.label }), 'success');
        }}
      />

      {/* ── Formulaire de création d'instantané (remplace window.prompt) ─── */}
      {snapForm && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
          onMouseDown={e => { if (e.target === e.currentTarget) setSnapForm(null); }}
        >
          <div className="w-full max-w-md rounded-xl bg-white dark:bg-zinc-900 shadow-2xl p-6">
            <h3 className="font-semibold mb-4">{t('pro_snap_title')}</h3>
            <label className="block text-sm font-medium mb-1">{t('pro_snap_label')}</label>
            <input
              className="w-full border rounded-lg px-3 py-2 text-sm mb-3"
              style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface)' }}
              value={snapForm.label}
              onChange={e => setSnapForm(f => f && ({ ...f, label: e.target.value }))}
              placeholder={t('pro_snap_label_placeholder')}
              autoFocus
            />
            <label className="block text-sm font-medium mb-1">{t('pro_snap_phase')}</label>
            <input
              className="w-full border rounded-lg px-3 py-2 text-sm mb-5"
              style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface)' }}
              value={snapForm.phase}
              onChange={e => setSnapForm(f => f && ({ ...f, phase: e.target.value }))}
              placeholder={t('pro_snap_phase_placeholder')}
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setSnapForm(null)}
                className="h-9 px-4 rounded-lg text-sm border"
                style={{ borderColor: 'var(--tblr-border)' }}
              >
                {t('pro_snap_cancel')}
              </button>
              <button
                onClick={() => void validerInstantane(snapForm.label, snapForm.phase)}
                disabled={!snapForm.label.trim()}
                className="h-9 px-4 rounded-lg text-sm font-semibold text-white disabled:opacity-40"
                style={{ background: 'var(--tblr-primary)' }}
              >
                {t('pro_snap_confirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Rapport de contrôle : volet à droite, classé par lot, chaque article mène à sa correction ── */}
      {controleOuvert && dpgf && (
        <ProControlPanel
          dpgf={dpgf}
          projectId={projectId}
          dtu={dtu}
          onApplyCorrections={corrections => editDpgf(appliquerCorrections(dpgf, corrections))}
          activeId={cibleRecherche?.id ?? null}
          onGoTo={allerALAnomalie}
          onClose={() => setControleOuvert(false)}
        />
      )}

      {/* ── Toast global ────────────────────────────────────────────────── */}
      <Toast toast={toast} />
      {/* ── Confirm dialog global ───────────────────────────────────────── */}
      {confirmDialog}

      {/* ── Content ────────────────────────────────────────────────────────── */}
      {divergence && !isBpuTab && (
        <div className="px-4 py-2 flex flex-wrap items-center gap-3 text-sm border-b" style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface-2)' }}>
          <span className="flex-1 min-w-[16rem]">
            Les lots du CCTP/DPGF ne correspondent pas à la liste des lots du projet (numéros et intitulés doivent être identiques partout).
          </span>
          <button type="button" className="btn btn-sm" onClick={() => void importerLotsDuDocument()}>
            Remplir la liste des lots depuis le CCTP
          </button>
          <button type="button" className="btn btn-sm" onClick={() => void alignerDocumentSurListe()}>
            Aligner le CCTP sur la liste
          </button>
        </div>
      )}
      {documentDpgf && dpgf && !activeDoc.loadError && (
        <BandeauMesures plans={mesuresPlans} lots={dpgf.lots} onActualiser={lots => editDpgf({ ...dpgf, lots })} />
      )}
      {!sansDocument(activeSubTab) && activeDoc.loadError && (
        <ProLoadErrorPanel erreur={activeDoc.loadError} onRetry={activeDoc.retryLoad} />
      )}
      <div className={!sansDocument(activeSubTab) && activeDoc.loadError ? 'hidden' : 'flex-1 overflow-hidden flex'}>

        {/* LOTS */}
        {activeSubTab === 'LOTS' && (
          <div className="flex-1 overflow-y-auto px-4">
            <LotsManager key={lotsVersion} projectId={projectId} onChange={synchroniserLots} onRename={renameLot} />
          </div>
        )}

        {activeSubTab === 'METRES' && <MetresWorkspace projectId={projectId} projectName={projectName} notify={notify} usages={dpgf ? articlesParPoste(dpgf.lots) : undefined} />}

        {/* CCTP */}
        {activeSubTab === 'CCTP' && (
          <>
          <div className={`flex flex-col min-w-0 overflow-hidden ${splitView && !compactCctp ? 'w-1/2 border-r border-[var(--tblr-border)]' : 'flex-1'}`}>
            {dpgfLoading ? (
              <div className="flex items-center gap-2 p-8 text-[var(--tblr-muted)]">
                <div className="w-4 h-4 border-2 border-[var(--tblr-primary)] border-t-transparent rounded-full animate-spin" />
                Chargement…
              </div>
            ) : dpgf ? (
              <CCTPEditor searchTarget={cibleRecherche} onImportDocument={() => setImportDocCible('dpgf')} dpgf={dpgf} onChange={editDpgf} showTree={showTree} onToggleTree={toggleTree} onDropExternal={draggedLigne ? handleDropExternalCctp : undefined} projectName={projectName} contexte={contexte} notify={notify} auteur={currentUser?.name} />
            ) : null}
          </div>
          {splitView && !compactCctp && (
            <div className="w-1/2 flex flex-col overflow-hidden">
              <RightPanelHeader projectId={rightProjectId} currentProjectId={projectId} onChange={setRightProjectId} onClose={() => setSplitView(false)} />
              {displayedRightLoading ? <div className="flex items-center justify-center flex-1 text-[var(--tblr-muted)]">Chargement…</div> : displayedRightDpgf ? <ProReadOnlyPanel dpgf={displayedRightDpgf} cctp onDragStart={ligne => setDraggedLigne(ligne)} /> : null}
            </div>
          )}
          </>
        )}

        {/* DPGF */}
        {activeSubTab === 'DPGF' && (
          <>
            {/* Left panel */}
            <div className={`flex flex-col overflow-hidden ${splitView ? 'w-1/2 border-r border-[var(--tblr-border)]' : 'flex-1'}`}>
              {dpgfLoading ? (
                <div className="flex items-center justify-center h-full text-[var(--tblr-muted)]">Chargement du DPGF…</div>
              ) : dpgf ? (
                <DPGFWorkspace
                  searchTarget={cibleRecherche}
                  onOpenCctp={ouvrirDansCctp}
                  dpgf={dpgf}
                  onChange={editDpgf}
                  notify={notify}
                  projectName={projectName}
                  showTree={showTree}
                  onToggleTree={toggleTree}
                  onImportDocument={() => setImportDocCible('dpgf')}
                  onDragStart={ligne => setDraggedLigne(ligne)}
                  onDropExternal={draggedLigne ? handleDropExternal : undefined}
                />
              ) : null}
            </div>

            {/* Right panel (split view) */}
            {splitView && (
              <div className="w-1/2 flex flex-col overflow-hidden">
                <RightPanelHeader
                  projectId={rightProjectId}
                  currentProjectId={projectId}
                  onChange={setRightProjectId}
                  onClose={() => setSplitView(false)}
                />
                {displayedRightLoading ? (
                  <div className="flex items-center justify-center flex-1 text-[var(--tblr-muted)]">Chargement…</div>
                ) : displayedRightDpgf ? (
                  <ProReadOnlyPanel dpgf={displayedRightDpgf} onDragStart={ligne => setDraggedLigne(ligne)} />
                ) : null}
              </div>
            )}
          </>
        )}

        {/* ESTIMATION */}
        {activeSubTab === 'ESTIMATION' && (
          <>
            {/* Left panel */}
            <div className={`flex flex-col overflow-hidden ${splitView ? 'w-1/2 border-r border-[var(--tblr-border)]' : 'flex-1'}`}>
              {dpgfLoading ? (
                <div className="flex items-center justify-center h-full text-[var(--tblr-muted)]">Chargement…</div>
              ) : dpgf ? (
                <EstimationEditor
                  searchTarget={cibleRecherche}
                  dpgf={dpgf}
                  onChange={editDpgf}
                  projectName={projectName}
                  showTree={showTree}
                  onToggleTree={toggleTree}
                  onDragStart={ligne => setDraggedLigne(ligne)}
                />
              ) : null}
            </div>

            {/* Right panel (split view) */}
            {splitView && (
              <div className="w-1/2 flex flex-col overflow-hidden">
                <RightPanelHeader
                  projectId={rightProjectId}
                  currentProjectId={projectId}
                  onChange={id => {
                    setRightProjectId(id);
                  }}
                  onClose={() => setSplitView(false)}
                />
                {displayedRightLoading ? (
                  <div className="flex items-center justify-center flex-1 text-[var(--tblr-muted)]">Chargement…</div>
                ) : displayedRightDpgf ? (
                  <ProReadOnlyPanel dpgf={displayedRightDpgf} estimation onDragStart={ligne => setDraggedLigne(ligne)} />
                ) : null}
              </div>
            )}
          </>
        )}

        {/* BPU / DQE — un seul document, deux jeux de colonnes */}
        {isBpuTab && (
          <div className="flex-1 overflow-hidden">
            {bpuLoading ? (
              <div className="flex items-center justify-center h-full text-[var(--tblr-muted)]">
                Chargement du {activeSubTab}…
              </div>
            ) : bpu ? (
              <BPUWorkspace
                searchTarget={cibleRecherche}
                bpu={bpu}
                onChange={editBpu}
                notify={notify}
                mode={activeSubTab === 'BPU' ? 'bpu' : 'dqe'}
                projectName={projectName}
                showTree={showTree}
                onToggleTree={toggleTree}
                onDragStart={ligne => setDraggedLigne(ligne)}
                onInitFromDpgf={dpgf && dpgf.lots.length > 0 ? initBpuFromDpgf : undefined}
                onPushToDpgf={dpgf && bpu.lots.length > 0 ? pushBpuToDpgf : undefined}
                onImportDocument={() => setImportDocCible('bpu')}
                onDropFichier={deposerFichierBpu}
                onPushToLibrary={lignes => { void envoyerVersBibliotheque(lignes); }}
                onOpenLibrary={() => { /* le panneau vit dans l'atelier */ }}
                projectLots={projectLots}
              />
            ) : null}
          </div>
        )}
      </div>

      {importDocCible && (importDocCible === 'bpu' ? bpu : dpgf) && (
        <OffreImportDialog
          mode="document"
          doc={(importDocCible === 'bpu' ? bpu : dpgf)!}
          docLabel={importDocCible === 'bpu' ? 'bordereau' : activeSubTab === 'CCTP' ? 'CCTP' : 'DPGF'}
          fichierInitial={importDocCible === 'bpu' ? fichierDepose ?? undefined : undefined}
          onClose={() => { setImportDocCible(null); setFichierDepose(null); }}
          onCreerPostes={creerArticlesDepuisFichier}
        />
      )}
    </div>
    </ProToolbarContext.Provider>
    </MesuresContext.Provider>
  );
};

// ── Right panel header with project selector ──────────────────────────────────

const RightPanelHeader: React.FC<{
  projectId: string;
  currentProjectId: string;
  onChange: (id: string) => void;
  onClose: () => void;
}> = ({ projectId, currentProjectId, onChange, onClose }) => {
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    fetch('/api/projects?limit=50')
      .then(r => r.json())
      .then(data => {
        const list = Array.isArray(data) ? data : (data.projects ?? data.data ?? []);
        setProjects(list.map((p: any) => ({ id: p.id, name: p.name || p.project_name || p.id })));
      })
      .catch(() => {});
  }, []);

  const current = projects.find(p => p.id === projectId);

  return (
    <div className="flex items-center gap-2 px-3 py-2 border-b shrink-0" style={{ background: 'var(--tblr-surface-2)', borderColor: 'var(--tblr-border)' }}>
      <span className="text-xs font-medium shrink-0" style={{ color: 'var(--tblr-muted)' }}>Projet :</span>
      <div className="relative flex-1">
        <button
          onClick={() => setOpen(v => !v)}
          className="flex items-center gap-1 text-xs font-medium transition-colors hover:text-[var(--tblr-primary)]"
          style={{ color: 'var(--tblr-text)' }}
        >
          <span>{current?.name ?? projectId}</span>
          <IconChevronDown size={12} />
        </button>
        {open && (
          <div className="absolute top-full left-0 mt-1 z-50 rounded-lg shadow-lg min-w-[200px] max-h-64 overflow-y-auto" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
            {projects.filter(p => p.id !== currentProjectId).map(p => (
              <button
                key={p.id}
                onClick={() => { onChange(p.id); setOpen(false); }}
                className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--tblr-surface-2)] transition-colors truncate"
              >
                {p.name}
              </button>
            ))}
            {projects.length === 0 && (
              <div className="px-3 py-2 text-xs" style={{ color: 'var(--tblr-muted)' }}>Aucun autre projet</div>
            )}
          </div>
        )}
      </div>
      <button
        onClick={onClose}
        className="ml-auto hover:text-[var(--tblr-text)]"
        style={{ color: 'var(--tblr-muted)' }}
        title="Fermer vue divisée"
      >
        <IconX size={15} />
      </button>
    </div>
  );
};
