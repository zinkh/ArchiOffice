import { numeroDeChapitre } from '../../lib/chapitresParDefaut';
import { marcheDuChapitre, AC_EXPORT } from '../../lib/exportPerimetre';
import { useTranslation } from 'react-i18next';
import { canDemote, demoteHierarchy, duplicateHierarchy, canMove, moveHierarchy, promoteHierarchy, hierarchyKey } from './hierarchyOps';
import React, { useState, useCallback, useRef, useMemo, useEffect } from 'react';
import {
  IconPlus, IconTrash, IconCopy, IconClipboard,
  IconChevronRight, IconChevronDown,
  IconArrowsMaximize, IconArrowsMinimize, IconLayoutSidebarLeftCollapse,
  IconRowInsertBottom, IconFolderPlus, IconStackPush, IconX,
  IconBuildingStore, IconLink,
  IconArrowsExchange, IconAbc, IconScale, IconBuildingCommunity,
  IconPencil, IconFilter, IconArrowUp, IconArrowDown, IconArrowBarToLeft, IconArrowBarToRight, IconFileArrowRight,
} from '@tabler/icons-react';
import { useProToolbar } from './toolbar/toolbarState';
import { SelectionBar, type SelectionAction } from './toolbar/SelectionBar';
import { useConfirmerSuppression } from './useConfirmerSuppression';
import { useChoisirLiensCopie } from './useChoisirLiensCopie';
import { collectSelectedLignes, deleteSelection, parseSelection, pasteLignes, totauxDocument } from './selectionOps';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import type { ProNotify } from './DPGFWorkspace';
import { DECIMALES_QUANTITE, formatQuantite } from '../../lib/quantiteFormat';
import { arrondirQuantite } from '../../lib/quantites';
import { useCibleRecherche } from '../../hooks/useCibleRecherche';
import { clePourCible, type CibleRecherche } from '../../lib/proRecherche';
import type { BPU, BPULot, BPUChapitre, BPULigne, Tranche, NatureArticle } from '../../types/bpu';
import { natureEffective, trancheEffective } from '../../types/bpu';
import {
  evalFormula, MAX_ARTICLE_DEPTH, childNumber,
  mutateLigneAtPath, deleteLigneAtPath, addChildToLigneAtPath,
  takeLigneAtPath, insertLigneAtPath, renumeroterLignes,
  collectLigneIdsWithChildren, sumLigne, recomputeLot,
  buildFlatRows, rowKey as rowKeyOf, parseRowKey, forEachLigne,
  type FlatRow,
} from './treeOps';
import { montantEnLettres } from '../../lib/numberToFrenchWords';
import { PriceLibraryPanel } from './PriceLibraryPanel';
import { EditableCell as CelluleArticle } from './EditableCell';
import { marquerUtilise, patchDepuisArticle } from '../../lib/bibliothequeAutocompletion';
import { DecoupagePanel, SelecteursDecoupage } from './DecoupagePanel';
import type { ArticleBibliotheque } from '../../types/library';
import { formatCurrency } from '../../lib/utils';
import { coefficientDe, indexerLignes, liensDeCopie, propagerLiens, type ModeLiens } from '../../lib/quantitesLiees';
import { LienQuantiteDialog } from './LienQuantiteDialog';
import { ligneAtPath, noeudSelectionne } from './hierarchyOps';

// ── Types ─────────────────────────────────────────────────────────────────────

/**
 * Le BPU et le DQE sont le MÊME document, vu avec deux jeux de colonnes : le
 * bordereau ne montre que l'unité et le prix unitaire, le DQE y ajoute les
 * quantités estimatives et les montants. Les offres des entreprises se comparent
 * dans l'onglet ACT (phase « Collecte des offres »), pas ici.
 */
export type ColSet = 'bpu' | 'dqe';

interface BPUWorkspaceProps {
  bpu: BPU;
  onChange: (bpu: BPU) => void;
  mode: 'bpu' | 'dqe';
  notify?: ProNotify;
  projectName?: string;
  /** Lots du projet (project_lots), pour rattacher les lots du bordereau. */
  projectLots?: { id: string; lot_number: string; lot_title: string }[];
  showTree?: boolean;
  onToggleTree?: () => void;
  onDragStart?: (ligne: BPULigne) => void;
  onDropExternal?: (ligne: BPULigne) => void;
  /** « Initialiser depuis le DPGF » — absent tant qu'aucun DPGF n'existe. */
  onInitFromDpgf?: () => void;
  /** « Reverser le DQE vers le DPGF ». */
  onPushToDpgf?: () => void;
  onOpenLibrary?: () => void;
  onPushToLibrary?: (lignes: BPULigne[]) => void;
  /** Ouvre l'import d'un fichier qui remplit ce bordereau (les lignes absentes deviennent des articles). */
  onImportDocument?: () => void;
  /** Fichier (tableur) déposé par glisser-déposer sur le tableau. */
  onDropFichier?: (fichier: File) => void;
  /** Trouvaille de la recherche à ouvrir et montrer. */
  searchTarget?: CibleRecherche | null;
}

const newId = () => crypto.randomUUID();

const NATURE_LABELS: Record<NatureArticle, string> = {
  base: 'Base', pse: 'PSE', variante: 'Variante', option: 'Option',
};
const NATURE_COLORS: Record<NatureArticle, string> = {
  base: '', pse: 'bg-amber-100 text-amber-800', variante: 'bg-violet-100 text-violet-800',
  option: 'bg-sky-100 text-sky-800',
};

const TYPE_MARCHE_LABELS: Record<string, string> = {
  bons_de_commande: 'Marché à bons de commande',
  prix_unitaires: 'Marché à prix unitaires',
  mixte: 'Marché mixte (forfait + prix unitaires)',
};

// ── Totaux ────────────────────────────────────────────────────────────────────

/**
 * Recalcule les sous-totaux et le total. ATTENTION : ce total est
 * l'ESTIMATION DQE, jamais un montant de marché — le jeu de colonnes « bpu »
 * ne l'affiche pas, c'est ce qui distingue un bordereau d'un DPGF.
 */
function recomputeBPU(bpu: BPU): BPU {
  // Les quantités liées (un article qui suit un autre) sont recalculées avant les totaux.
  const lots = propagerLiens(bpu.lots.map(l => recomputeLot(l)));
  const totalHT = lots.reduce((s, l) => s + l.sousTotal, 0);
  return { ...bpu, lots, totalHT, totalTTC: totalHT * (1 + bpu.TVA / 100) };
}

/** Ventilation du montant estimatif par nature puis par tranche. */
function ventilation(bpu: BPU) {
  const parNature: Record<string, number> = {};
  const parTranche: Record<string, number> = {};
  forEachLigne(bpu.lots, (ligne: BPULigne, chap: BPUChapitre, lot: BPULot) => {
    if (ligne.children?.length) return; // le parent porte la somme de ses enfants
    const montant = ligne.prixTotal || 0;
    const nature = natureEffective(ligne);
    parNature[nature] = (parNature[nature] ?? 0) + montant;
    const tId = trancheEffective(lot, chap, ligne) ?? '__hors__';
    parTranche[tId] = (parTranche[tId] ?? 0) + montant;
  });
  return { parNature, parTranche };
}

// ── Composant ─────────────────────────────────────────────────────────────────

export const BPUWorkspace: React.FC<BPUWorkspaceProps> = ({
  bpu, onChange, mode, projectName, projectLots = [], notify,
  showTree: showTreeProp, onToggleTree, onDragStart, onDropExternal,
  onInitFromDpgf, onPushToDpgf, onOpenLibrary, onPushToLibrary,
  onImportDocument, onDropFichier, searchTarget,
}) => {
  const [fichierSurvole, setFichierSurvole] = useState(false);
  const [colSet, setColSet] = useState<ColSet>(mode);
  // Le même atelier sert les onglets BPU et DQE : changer d'onglet change de colonnes.
  useEffect(() => { setColSet(mode); }, [mode]);
  const isMobile = useMediaQuery('(max-width: 767px)');
  const { t } = useTranslation();
  const { confirmerSuppressionAvecLiens, dialog: confirmDialog } = useConfirmerSuppression();
  // Copier, coller et dupliquer des articles dont la quantité en suit une autre : que deviennent ces liens ?
  const { choisirLiens, dialog: liensDialog } = useChoisirLiensCopie();
  const [expandedLots, setExpandedLots] = useState<Set<string>>(new Set(bpu.lots.map(l => l.id)));
  const [expandedChaps, setExpandedChaps] = useState<Set<string>>(
    new Set(bpu.lots.flatMap(l => l.chapitres.map(c => c.id))),
  );
  const [expandedLignes, setExpandedLignes] = useState<Set<string>>(new Set());
  const [localShowTree, setLocalShowTree] = useState(true);
  const showTree = showTreeProp !== undefined ? showTreeProp : localShowTree;
  const toggleTree = onToggleTree ?? (() => setLocalShowTree(v => !v));
  const [selectedLotId, setSelectedLotId] = useState<string | null>(bpu.lots[0]?.id ?? null);
  // Vraie sélection multiple : l'envoi vers la bibliothèque et toute opération
  // en lot en dépendent. DPGFWorkspace n'en a jamais eu.
  const [selectedRowKeys, setSelectedRowKeys] = useState<Set<string>>(new Set());
  const [editingCell, setEditingCell] = useState<{ rowKey: string; field: string; value: string } | null>(null);
  const [clipboard, setClipboard] = useState<BPULigne[]>([]);
  // Article dont on choisit le poste dont il suit la quantité (clé de ligne), pour la fenêtre « Lier la quantité ».
  const [lienKey, setLienKey] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [dragSource, setDragSource] = useState<{ lotIdx: number; chapIdx: number; path: number[] } | null>(null);
  const [showMarche, setShowMarche] = useState(false);
  const [showTranches, setShowTranches] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);
  const [showDecoupage, setShowDecoupage] = useState(false);
  // Chapitre visé par une insertion depuis la bibliothèque.
  const [selectedChap, setSelectedChap] = useState<{ lotIdx: number; chapIdx: number } | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);
  const bpuRef = useRef(bpu);
  bpuRef.current = bpu;

  // Vue : tout le bordereau, l'accord-cadre seul, ou les marchés subséquents seuls.
  const [vueMarche, setVueMarche] = useState<'tout' | 'ac' | 'ms'>('tout');
  const flatRows = useMemo<FlatRow<BPULot, BPUChapitre, BPULigne>[]>(() => {
    const rows = buildFlatRows<BPULot, BPUChapitre, BPULigne>(bpu.lots, { expandedLots, expandedChaps, expandedLignes });
    if (vueMarche === 'tout') return rows;
    return rows.filter(r => {
      if (r.chapIdx === undefined) return true;
      const ms = marcheDuChapitre(bpu.lots[r.lotIdx]?.chapitres[r.chapIdx]) !== AC_EXPORT;
      return vueMarche === 'ms' ? ms : !ms;
    });
  }, [bpu.lots, expandedLots, expandedChaps, expandedLignes, vueMarche]);
  // Codes de marchés subséquents déjà utilisés, pour proposer le suivant (Ms1, Ms2…).
  const codesMs = useMemo(() => {
    const codes = new Set<string>();
    bpu.lots.forEach(l => l.chapitres.forEach(c => { if (c.msCode?.trim()) codes.add(c.msCode.trim()); }));
    return [...codes].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
  }, [bpu.lots]);
  const prochainCodeMs = () => {
    let n = codesMs.length + 1;
    while (codesMs.includes(`Ms${n}`)) n++;
    return `Ms${n}`;
  };
  const rowKey = rowKeyOf;

  // Trouvaille choisie dans la recherche : dépliée, sélectionnée, puis montrée.
  useCibleRecherche(searchTarget, c => {
    setEditingCell(null);
    setExpandedLots(prev => new Set([...prev, c.lotId]));
    if (c.chapId) setExpandedChaps(prev => new Set([...prev, c.chapId!]));
    if (c.ancetresIds.length) setExpandedLignes(prev => new Set([...prev, ...c.ancetresIds]));
    setSelectedLotId(c.lotId);
    if (c.chapIdx !== undefined) setSelectedChap({ lotIdx: c.lotIdx, chapIdx: c.chapIdx });
    setSelectedRowKeys(new Set([clePourCible(c)]));
  });

  const showQte = colSet === 'dqe';
  const showMontant = colSet === 'dqe';
  const showLettres = colSet === 'bpu' && bpu.prixEnLettres;
  // Un bordereau de prix unitaires n'a pas de total : c'est justement ce qui le
  // distingue d'un DPGF, et l'afficher serait l'erreur métier à ne pas commettre.
  const showTotaux = colSet !== 'bpu';

  const nbCols = 5 + (showQte ? 1 : 0) + 1 + (showMontant ? 1 : 0)
    + (showLettres ? 1 : 0) + 1;
  // Colonnes ajoutées en queue de tableau par le découpage (bâtiment, phase —
  // chacune conditionnelle — et localisation, toujours présente), en plus de
  // celles déjà comptées par nbCols. Même raisonnement que DPGFWorkspace.
  const nbColsDecoupage = (bpu.multiBatiments ? 1 : 0) + (bpu.multiPhases ? 1 : 0) + 1;

  // ── Mutations ───────────────────────────────────────────────────────────────
  const mutateLots = useCallback((fn: (lots: BPULot[]) => BPULot[]) => {
    const lots = fn(JSON.parse(JSON.stringify(bpu.lots)) as BPULot[]);
    onChange(recomputeBPU({ ...bpu, lots }));
  }, [bpu, onChange]);

  const patchBpu = (patch: Partial<BPU>) => onChange(recomputeBPU({ ...bpu, ...patch }));

  // ── Repli / dépli ───────────────────────────────────────────────────────────
  const toggleIn = (set: Set<string>, id: string) => {
    const s = new Set(set);
    s.has(id) ? s.delete(id) : s.add(id);
    return s;
  };
  const toggleLot = (id: string) => setExpandedLots(p => toggleIn(p, id));
  const toggleChap = (id: string) => setExpandedChaps(p => toggleIn(p, id));
  const toggleLigne = (id: string) => setExpandedLignes(p => toggleIn(p, id));

  const expandAll = () => {
    setExpandedLots(new Set(bpu.lots.map(l => l.id)));
    setExpandedChaps(new Set(bpu.lots.flatMap(l => l.chapitres.map(c => c.id))));
    const ids = new Set<string>();
    bpu.lots.forEach(lot => lot.chapitres.forEach(chap => collectLigneIdsWithChildren(chap.lignes, ids)));
    setExpandedLignes(ids);
  };
  const collapseAll = () => {
    setExpandedLots(new Set()); setExpandedChaps(new Set()); setExpandedLignes(new Set());
  };

  const scrollToLot = (lotId: string) => {
    setSelectedLotId(lotId);
    setExpandedLots(prev => new Set([...prev, lotId]));
    setTimeout(() => {
      tableRef.current?.querySelector(`[data-lot-id="${lotId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  // ── Ajout / suppression ─────────────────────────────────────────────────────
  const addLot = () => {
    const id = newId();
    const lot: BPULot = {
      id, numero: String(bpu.lots.length + 1).padStart(2, '0'),
      titre: 'Nouveau lot', chapitres: [], sousTotal: 0,
    };
    mutateLots(lots => [...lots, lot]);
    setExpandedLots(prev => new Set([...prev, id]));
    setSelectedLotId(id);
  };

  const addChapitre = () => {
    if (!selectedLotId) return;
    const id = newId();
    mutateLots(lots => lots.map(lot => lot.id !== selectedLotId ? lot : {
      ...lot,
      chapitres: [...lot.chapitres, {
        id, numero: numeroDeChapitre(lot.chapitres.length),
        titre: 'Nouveau chapitre', lignes: [],
      } as BPUChapitre],
    }));
    setExpandedChaps(prev => new Set([...prev, id]));
  };

  /** Nouveau chapitre rattaché à un marché subséquent (« Ms1 Tranchée »), dans le lot visé. */
  const addChapitreMs = (code?: string) => {
    if (!selectedLotId) return;
    const id = newId();
    mutateLots(lots => lots.map(lot => lot.id !== selectedLotId ? lot : {
      ...lot,
      chapitres: [...lot.chapitres, {
        id, numero: numeroDeChapitre(lot.chapitres.length),
        titre: 'Nouveau chapitre', lignes: [], msCode: code ?? prochainCodeMs(),
      } as BPUChapitre],
    }));
    setExpandedChaps(prev => new Set([...prev, id]));
    setExpandedLots(prev => new Set([...prev, selectedLotId]));
    const lotIdx = bpu.lots.findIndex(l => l.id === selectedLotId);
    const chapIdx = bpu.lots[lotIdx]?.chapitres.length ?? 0;
    setEditingCell({ rowKey: `chap-${lotIdx}-${chapIdx}`, field: 'titre', value: 'Nouveau chapitre' });
  };

  /** Rattache les chapitres sélectionnés à un marché subséquent, ou les remet dans l'accord-cadre. */
  const setMsSelection = (code: string | undefined) => {
    const idx = parseSelection(selectedRowKeys).filter(k => k.kind === 'chapitre');
    if (!idx.length) return;
    mutateLots(lots => lots.map((lot, li) => ({
      ...lot,
      chapitres: lot.chapitres.map((c, ci) =>
        idx.some(k => k.lotIdx === li && k.chapIdx === ci) ? { ...c, msCode: code } : c),
    })));
  };

  const makeLigne = (numero: string): BPULigne => ({
    id: newId(), numero, designation: 'Nouvel article', unite: 'u',
    quantite: 0, prixUnitaire: 0, prixTotal: 0, type: 'ouvrage',
    nature: 'base', children: [],
  });

  const addLigne = (lotIdx: number, chapIdx: number) => {
    const chap = bpu.lots[lotIdx].chapitres[chapIdx];
    const ligne = makeLigne(`${chap.numero}.${chap.lignes.length + 1}`);
    mutateLots(lots => {
      const next = [...lots];
      const lot = { ...next[lotIdx] };
      const c = { ...lot.chapitres[chapIdx] };
      c.lignes = [...c.lignes, ligne];
      lot.chapitres = [...lot.chapitres.slice(0, chapIdx), c, ...lot.chapitres.slice(chapIdx + 1)];
      next[lotIdx] = recomputeLot(lot);
      return next;
    });
  };

  const addSubLigne = (lotIdx: number, chapIdx: number, parentPath: number[]) => {
    if (1 + parentPath.length >= MAX_ARTICLE_DEPTH) return;
    let parent = bpu.lots[lotIdx].chapitres[chapIdx].lignes[parentPath[0]];
    for (let i = 1; i < parentPath.length; i++) parent = parent.children![parentPath[i]];
    const ligne = makeLigne(`${parent.numero}.${(parent.children ?? []).length + 1}`);
    mutateLots(lots => {
      const next = [...lots];
      const lot = { ...next[lotIdx] };
      const chap = { ...lot.chapitres[chapIdx] };
      chap.lignes = addChildToLigneAtPath([...chap.lignes], parentPath, ligne);
      lot.chapitres = [...lot.chapitres.slice(0, chapIdx), chap, ...lot.chapitres.slice(chapIdx + 1)];
      next[lotIdx] = recomputeLot(lot);
      return next;
    });
    setExpandedLignes(prev => new Set([...prev, parent.id]));
  };

  /** Supprime plusieurs éléments d'un coup (celui qu'on a demandé et les articles liés qu'on a choisi d'emporter). */
  const supprimerCles = (cles: string[]) => {
    const before = bpuRef.current;
    onChange(recomputeBPU({ ...before, lots: deleteSelection(before.lots, cles) }));
    setSelectedRowKeys(new Set());
  };

  const deleteLigne = async (lotIdx: number, chapIdx: number, path: number[]) => {
    const cles = await confirmerSuppressionAvecLiens(bpuRef.current.lots, [`ligne-${lotIdx}-${chapIdx}-${path.join('-')}`]);
    if (!cles) return;
    if (cles.length > 1) { supprimerCles(cles); return; }
    mutateLots(lots => {
      const next = [...lots];
      const lot = { ...next[lotIdx] };
      const chap = { ...lot.chapitres[chapIdx] };
      chap.lignes = deleteLigneAtPath([...chap.lignes], path);
      lot.chapitres = [...lot.chapitres.slice(0, chapIdx), chap, ...lot.chapitres.slice(chapIdx + 1)];
      next[lotIdx] = recomputeLot(lot);
      return next;
    });
  };

  const deleteChapitre = async (lotIdx: number, chapIdx: number) => {
    const cles = await confirmerSuppressionAvecLiens(bpuRef.current.lots, [`chap-${lotIdx}-${chapIdx}`]);
    if (!cles) return;
    if (cles.length > 1) { supprimerCles(cles); return; }
    mutateLots(lots => {
      const next = [...lots];
      const lot = { ...next[lotIdx] };
      lot.chapitres = lot.chapitres.filter((_, i) => i !== chapIdx);
      next[lotIdx] = recomputeLot(lot);
      return next;
    });
  };

  const deleteLot = async (lotIdx: number) => {
    const cles = await confirmerSuppressionAvecLiens(bpuRef.current.lots, [`lot-${lotIdx}`]);
    if (!cles) return;
    if (cles.length > 1) { supprimerCles(cles); return; }
    mutateLots(lots => lots.filter((_, i) => i !== lotIdx));
  };

  // ── Édition de cellule ──────────────────────────────────────────────────────
  const startEdit = (rKey: string, field: string, value: string | number) =>
    setEditingCell({ rowKey: rKey, field, value: String(value ?? '') });
  const cancelEdit = () => setEditingCell(null);

  const commitEdit = (raw: string) => {
    if (!editingCell) return;
    const { rowKey: rKey, field } = editingCell;
    const parsed = parseRowKey(rKey);
    if (!parsed) { setEditingCell(null); return; }

    if (parsed.kind === 'ligne') {
      const { lotIdx: li, chapIdx: ci, lignePath } = parsed;
      mutateLots(lots => {
        const next = [...lots];
        const lot = { ...next[li] };
        const chap = { ...lot.chapitres[ci] };
        chap.lignes = mutateLigneAtPath([...chap.lignes], lignePath, (ligne: BPULigne) => {
          switch (field) {
            case 'numero': return { ...ligne, numero: raw };
            case 'designation': return { ...ligne, designation: raw };
            case 'unite': return { ...ligne, unite: raw };
            case 'localisation': return { ...ligne, localisation: raw };
            case 'prixUnitaireLettres': return { ...ligne, prixUnitaireLettres: raw };
            case 'quantite': {
              // Un article qui suit la quantité d'un autre poste ne se saisit pas : elle vient de ce poste.
              if (ligne.quantiteLiee) return ligne;
              const q = arrondirQuantite(evalFormula(raw));
              return { ...ligne, quantite: q, prixTotal: q * ligne.prixUnitaire };
            }
            case 'prixUnitaire': {
              const pu = evalFormula(raw);
              // Un libellé en lettres saisi à la main est conservé par le
              // spread ; sans surcharge, il reste dérivé du nombre à l'affichage.
              return { ...ligne, prixUnitaire: pu, prixTotal: ligne.quantite * pu };
            }
            case 'prixTotal': return { ...ligne, prixTotal: evalFormula(raw) };
            default: return ligne;
          }
        });
        lot.chapitres = [...lot.chapitres.slice(0, ci), chap, ...lot.chapitres.slice(ci + 1)];
        next[li] = recomputeLot(lot);
        return next;
      });
    } else if (parsed.kind === 'chapitre') {
      const { lotIdx: li, chapIdx: ci } = parsed;
      mutateLots(lots => {
        const next = [...lots];
        const lot = { ...next[li] };
        lot.chapitres = lot.chapitres.map((c, i) => i === ci ? { ...c, [field]: raw } : c);
        next[li] = lot;
        return next;
      });
    } else {
      const { lotIdx: li } = parsed;
      mutateLots(lots => lots.map((l, i) => i === li ? { ...l, [field]: raw } : l));
    }
    setEditingCell(null);
  };

  /**
   * Choisir un ouvrage de la bibliothèque dans la désignation (BPU et DQE, même document) : titre, lien avec la
   * bibliothèque, et unité / prix / description seulement s'ils sont vides sur la ligne.
   */
  const appliquerArticleBibliotheque = (rKey: string, article: ArticleBibliotheque) => {
    const parsed = parseRowKey(rKey);
    if (parsed?.kind !== 'ligne') return;
    const { lotIdx: li, chapIdx: ci, lignePath } = parsed;
    mutateLots(lots => {
      const next = [...lots];
      const lot = { ...next[li] };
      const chap = { ...lot.chapitres[ci] };
      chap.lignes = mutateLigneAtPath([...chap.lignes], lignePath, (l: BPULigne) => ({ ...l, ...patchDepuisArticle(l, article) }));
      lot.chapitres = [...lot.chapitres.slice(0, ci), chap, ...lot.chapitres.slice(ci + 1)];
      next[li] = recomputeLot(lot);
      return next;
    });
    marquerUtilise(article.id);
  };

  /** Applique un correctif à un article désigné par sa clé de ligne. */
  const patchLigneAt = (rKey: string, patch: Partial<BPULigne>) => {
    const parsed = parseRowKey(rKey);
    if (parsed?.kind !== 'ligne') return;
    const { lotIdx: li, chapIdx: ci, lignePath } = parsed;
    mutateLots(lots => {
      const next = [...lots];
      const lot = { ...next[li] };
      const chap = { ...lot.chapitres[ci] };
      chap.lignes = mutateLigneAtPath([...chap.lignes], lignePath, (l: BPULigne) => ({ ...l, ...patch }));
      lot.chapitres = [...lot.chapitres.slice(0, ci), chap, ...lot.chapitres.slice(ci + 1)];
      next[li] = recomputeLot(lot);
      return next;
    });
  };

  /**
   * Pose batimentId/phaseId sur un lot, un chapitre ou un article, identifié
   * par sa clé de ligne — même dispatch que commitEdit, mais un <select>
   * s'applique tout de suite. Jumeau de DPGFWorkspace.setDecoupageChamp.
   */
  const setDecoupageChamp = (rKey: string, champ: 'batimentId' | 'phaseId', valeur: string | undefined) => {
    const parsed = parseRowKey(rKey);
    if (!parsed) return;
    if (parsed.kind === 'ligne') {
      const { lotIdx: li, chapIdx: ci, lignePath } = parsed;
      mutateLots(lots => {
        const next = [...lots];
        const lot = { ...next[li] };
        const chap = { ...lot.chapitres[ci] };
        chap.lignes = mutateLigneAtPath([...chap.lignes], lignePath, (ligne: BPULigne) => ({ ...ligne, [champ]: valeur }));
        lot.chapitres = [...lot.chapitres.slice(0, ci), chap, ...lot.chapitres.slice(ci + 1)];
        next[li] = recomputeLot(lot);
        return next;
      });
    } else if (parsed.kind === 'chapitre') {
      const { lotIdx: li, chapIdx: ci } = parsed;
      mutateLots(lots => {
        const next = [...lots];
        const lot = { ...next[li] };
        lot.chapitres = lot.chapitres.map((c, i) => i === ci ? { ...c, [champ]: valeur } : c);
        next[li] = lot;
        return next;
      });
    } else {
      const { lotIdx: li } = parsed;
      mutateLots(lots => lots.map((l, i) => i === li ? { ...l, [champ]: valeur } : l));
    }
  };

  // ── Sélection ───────────────────────────────────────────────────────────────
  const toggleSelect = (rKey: string, additive: boolean) => {
    setSelectedRowKeys(prev => {
      if (!additive) return prev.has(rKey) && prev.size === 1 ? new Set() : new Set([rKey]);
      return toggleIn(prev, rKey);
    });
  };

  const visibleKeys = flatRows.map(rowKey);
  const allChecked = visibleKeys.length > 0 && visibleKeys.every(k => selectedRowKeys.has(k));
  const someChecked = !allChecked && visibleKeys.some(k => selectedRowKeys.has(k));
  const checkboxCell = (rKey: string, label: string) => (
    <td className="pl-3 pr-1 py-1 w-8" onClick={e => e.stopPropagation()}>
      <input
        type="checkbox"
        checked={selectedRowKeys.has(rKey)}
        onChange={() => toggleSelect(rKey, true)}
        aria-label={t('pro_select_row', { numero: label })}
        className="w-4 h-4 align-middle accent-[var(--tblr-primary)]"
      />
    </td>
  );

  const selectedLignes = (): BPULigne[] =>
    flatRows.filter(r => r.kind === 'ligne' && selectedRowKeys.has(rowKey(r)))
      .map(r => r.ligne!)
      .filter(Boolean);

  // ── Presse-papiers ──────────────────────────────────────────────────────────
  const copySelected = () => {
    const lignes = collectSelectedLignes<BPULigne>(bpu.lots, selectedRowKeys);
    if (!lignes.length) return;
    // La référence de bordereau identifie UN article chez les entreprises :
    // une copie en reçoit une nouvelle à l'export.
    const sansRef = (l: BPULigne): BPULigne => ({ ...l, refBpu: undefined, children: l.children?.map(sansRef) });
    setClipboard(lignes.map(sansRef));
    notify?.(t('pro_copied', { count: lignes.length }));
  };

  const pasteLigne = async () => {
    const target = parseSelection(selectedRowKeys).at(-1) ?? null;
    // Des articles copiés dont la quantité en suit une autre : la fenêtre demande ce que deviennent les liens.
    const liens = await choisirLiens(liensDeCopie(clipboard));
    if (liens === null) return;
    const base = bpuRef.current;
    const result = pasteLignes(base.lots, target, clipboard, newId, liens);
    if (!result) return;
    onChange(recomputeBPU({ ...base, lots: result.lots }));
    setSelectedRowKeys(new Set(result.pasted.map(hierarchyKey)));
  };

  const deleteSelected = async () => {
    const keys = [...selectedRowKeys];
    if (!keys.length) return;
    // Quand des articles suivent la quantité de ce qu'on supprime, la fenêtre propose de les supprimer avec.
    const cles = await confirmerSuppressionAvecLiens(bpuRef.current.lots, keys);
    if (!cles) return;
    const before = bpuRef.current;
    const lots = deleteSelection(before.lots, cles);
    onChange(recomputeBPU({ ...before, lots }));
    setSelectedRowKeys(new Set());
    notify?.(t('pro_deleted', { count: cles.length }), {
      action: {
        label: t('pro_undo'),
        onClick: () => {
          if (JSON.stringify(bpuRef.current.lots) !== JSON.stringify(recomputeBPU({ ...before, lots }).lots)) {
            notify?.(t('pro_undo_unavailable'), { type: 'error' });
            return;
          }
          onChange(before);
        },
      },
    });
  };

  // ── Glisser-déposer ─────────────────────────────────────────────────────────
  const handleDragStart = (e: React.DragEvent, ligne: BPULigne, row?: FlatRow<BPULot, BPUChapitre, BPULigne>) => {
    e.dataTransfer.effectAllowed = 'move';
    if (row?.chapIdx !== undefined && row.lignePath) {
      const source = { lotIdx: row.lotIdx, chapIdx: row.chapIdx, path: row.lignePath };
      e.dataTransfer.setData('application/x-archioffice-row', JSON.stringify(source));
      setDragSource(source);
    }
    e.dataTransfer.setData('application/json', JSON.stringify(ligne));
    onDragStart?.(ligne);
  };

  const handleDrop = (e: React.DragEvent, row: FlatRow<BPULot, BPUChapitre, BPULigne>) => {
    e.preventDefault();
    setDropTarget(null);
    const raw = e.dataTransfer.getData('application/json');
    if (!raw || row.chapIdx === undefined || (row.kind !== 'chapitre' && row.kind !== 'ligne')) return;
    const internal = e.dataTransfer.getData('application/x-archioffice-row');
    if (internal && dragSource) {
      const targetPath = row.kind === 'ligne' ? (row.lignePath || []) : [];
      mutateLots(lots => {
        const next = lots.map(l => ({ ...l, chapitres: l.chapitres.map(c => ({ ...c, lignes: [...c.lignes] })) }));
        const source = next[dragSource.lotIdx]?.chapitres[dragSource.chapIdx];
        const dest = next[row.lotIdx]?.chapitres[row.chapIdx!];
        if (!source || !dest) return lots;
        const taken = takeLigneAtPath(source.lignes, dragSource.path);
        if (!taken.ligne) return lots;
        source.lignes = taken.lignes;
        const index = row.kind === 'ligne' ? targetPath[targetPath.length - 1] : dest.lignes.length;
        dest.lignes = insertLigneAtPath(dest.lignes, row.kind === 'ligne' ? targetPath.slice(0, -1) : [], index, taken.ligne);
        source.lignes = renumeroterLignes(source.lignes, String(source.numero || dragSource.chapIdx + 1));
        if (source !== dest) dest.lignes = renumeroterLignes(dest.lignes, String(dest.numero || row.chapIdx! + 1));
        return next.map(l => recomputeLot(l));
      });
      setDragSource(null);
      return;
    }
    let ligne: BPULigne;
    try { ligne = JSON.parse(raw) as BPULigne; } catch { return; }
    // Une insertion par programme pendant une édition validerait dans le
    // mauvais article : les clés de ligne sont positionnelles.
    setEditingCell(null);
    mutateLots(lots => {
      const next = [...lots];
      const lot = { ...next[row.lotIdx] };
      const chap = { ...lot.chapitres[row.chapIdx!] };
      chap.lignes = [...chap.lignes, { ...ligne, id: newId(), refBpu: undefined, children: [] }];
      lot.chapitres = [...lot.chapitres.slice(0, row.chapIdx!), chap, ...lot.chapitres.slice(row.chapIdx! + 1)];
      next[row.lotIdx] = recomputeLot(lot);
      return next;
    });
    onDropExternal?.(ligne);
  };

  // ── Bibliothèque ────────────────────────────────────────────────────────────
  // La conversion article -> ligne de bordereau vit ici : un BPU n'a pas de
  // quantités (elles se constatent à l'exécution) et porte une nature au sens
  // du règlement de la consultation, deux choses qu'un DPGF ignore.
  const insererDepuisBibliotheque = (articles: ArticleBibliotheque[]) => {
    if (!selectedChap) return;
    const modeles: Omit<BPULigne, 'id'>[] = articles.map(a => ({
      numero: a.code ?? '',
      designation: a.designation,
      unite: a.unite || 'u',
      quantite: 0,
      prixUnitaire: Number(a.prix_unitaire) || 0,
      prixTotal: 0,
      type: 'ouvrage' as const,
      nature: 'base' as const,
      articleTypeId: a.id,   // provenance : c'est par ce fil que les prix remontent
      cctpDescription: a.description ?? undefined,
    }));
    const { lotIdx, chapIdx } = selectedChap;
    // Les clés de ligne sont positionnelles : une insertion par programme
    // pendant une édition validerait dans le mauvais article.
    setEditingCell(null);
    mutateLots(lots => {
      const next = [...lots];
      const lot = { ...next[lotIdx] };
      const chap = { ...lot.chapitres[chapIdx] };
      const base = chap.lignes.length;
      chap.lignes = [...chap.lignes, ...modeles.map((m, i) => ({
        ...m, id: newId(),
        numero: m.numero || `${chap.numero}.${base + i + 1}`,
      }))];
      lot.chapitres = [...lot.chapitres.slice(0, chapIdx), chap, ...lot.chapitres.slice(chapIdx + 1)];
      next[lotIdx] = recomputeLot(lot);
      return next;
    });
  };

  // ── Tranches ────────────────────────────────────────────────────────────────
  const addTranche = () => {
    const t: Tranche = {
      id: newId(), code: `T${bpu.tranches.length + 1}`,
      libelle: bpu.tranches.length === 0 ? 'Tranche ferme' : 'Tranche optionnelle',
      type: bpu.tranches.length === 0 ? 'ferme' : 'optionnelle',
      ordre: bpu.tranches.length,
    };
    patchBpu({ tranches: [...bpu.tranches, t] });
  };
  const patchTranche = (id: string, patch: Partial<Tranche>) =>
    patchBpu({ tranches: bpu.tranches.map(t => t.id === id ? { ...t, ...patch } : t) });
  const removeTranche = (id: string) =>
    patchBpu({ tranches: bpu.tranches.filter(t => t.id !== id) });

  // ── Ruban ───────────────────────────────────────────────────────────────────
  const selectionCount = selectedRowKeys.size;
  const hierarchySelection = selectedRowKeys.size === 1 ? parseRowKey([...selectedRowKeys][0]) : null;
  const changeHierarchy = async (direction?: -1 | 1 | 'duplicate' | 'demote') => {
    if (!hierarchySelection) return;
    // Dupliquer un article qui en suit un autre (ou le contient) : la fenêtre demande ce que deviennent les liens.
    // Les autres opérations n'attendent rien : elles restent synchrones.
    let liens: ModeLiens = 'tout';
    if (direction === 'duplicate') {
      const choix = await choisirLiens(liensDeCopie([noeudSelectionne(bpuRef.current.lots, hierarchySelection)]));
      if (choix === null) return;
      liens = choix;
    }
    const lotsActuels = bpuRef.current.lots;
    const result = direction === 'demote'
      ? demoteHierarchy(lotsActuels, hierarchySelection, () => crypto.randomUUID())
      : direction === 'duplicate'
      ? duplicateHierarchy(lotsActuels, hierarchySelection, () => crypto.randomUUID(), liens)
      : direction === undefined
      ? promoteHierarchy(lotsActuels, hierarchySelection, () => crypto.randomUUID())
      : moveHierarchy(lotsActuels, hierarchySelection, direction);
    mutateLots(() => result.lots);
    setSelectedRowKeys(new Set([hierarchyKey(result.selection)]));
    const selected = result.selection;
    if (selected.kind !== 'lot') {
      setSelectedLotId(result.lots[selected.lotIdx].id);
      setSelectedChap({ lotIdx: selected.lotIdx, chapIdx: selected.chapIdx });
    }
    setExpandedLots(new Set(result.lots.map(l => l.id)));
    const expanded = new Set(expandedLignes);
    result.lots.forEach(lot => lot.chapitres.forEach(chap => collectLigneIdsWithChildren(chap.lignes, expanded)));
    setExpandedLignes(expanded);
    setExpandedChaps(new Set(result.lots.flatMap(l => l.chapitres.map(c => c.id))));
  };

  // ── Barre d'outils (ligne des sous-onglets de ProTab) ───────────────────────
  const targetLotIdx = bpu.lots.findIndex(l => l.id === selectedLotId);
  const targetChapIdx = (bpu.lots[targetLotIdx]?.chapitres.length ?? 0) - 1;
  useProToolbar([
    {
      kind: 'menu', id: 'bpu-add', label: t('pro_add'), icon: <IconPlus size={16} />, accent: true, mobile: true,
      entries: [
        { id: 'bpu-add-lot', label: t('pro_add_lot'), icon: <IconFolderPlus size={16} />, onClick: addLot },
        { id: 'bpu-add-chap', label: t('pro_add_chapter'), icon: <IconStackPush size={16} />, onClick: addChapitre, disabled: !selectedLotId, hint: selectedLotId ? undefined : t('pro_add_lot_first') },
        { id: 'bpu-add-chap-ms', label: 'Chapitre de marché subséquent', icon: <IconStackPush size={16} />, onClick: () => addChapitreMs(), disabled: !selectedLotId, hint: selectedLotId ? undefined : t('pro_add_lot_first') },
        { id: 'bpu-add-art', label: t('pro_add_article'), icon: <IconRowInsertBottom size={16} />, onClick: () => addLigne(targetLotIdx, targetChapIdx), disabled: targetChapIdx < 0, hint: targetChapIdx < 0 ? t('pro_add_chapter_first') : undefined },
      ],
    },
    {
      kind: 'button', id: 'bpu-library', label: t('pro_library'), icon: <IconBuildingStore size={16} />,
      pressed: showLibrary, onClick: () => { setShowLibrary(v => !v); onOpenLibrary?.(); },
    },
    {
      kind: 'menu', id: 'bpu-market', label: t('pro_market'), icon: <IconScale size={16} />,
      entries: [
        { id: 'bpu-marche', label: t('pro_bpu_market_header'), icon: <IconAbc size={16} />, checked: showMarche, onClick: () => setShowMarche(v => !v) },
        { id: 'bpu-tranches', label: t('pro_bpu_tranches'), icon: <IconStackPush size={16} />, checked: showTranches, onClick: () => setShowTranches(v => !v) },
        { id: 'bpu-decoupage', label: t('pro_buildings_phases'), icon: <IconBuildingCommunity size={16} />, checked: showDecoupage, onClick: () => setShowDecoupage(v => !v) },
        { id: 'bpu-lettres', label: t('pro_bpu_prices_in_words'), icon: <IconAbc size={16} />, checked: !!bpu.prixEnLettres, onClick: () => patchBpu({ prixEnLettres: !bpu.prixEnLettres }) },
        { id: 'bpu-vue-heading', heading: 'Afficher' },
        { id: 'bpu-vue-tout', label: 'Tout le bordereau', icon: <IconFilter size={16} />, checked: vueMarche === 'tout', onClick: () => setVueMarche('tout') },
        { id: 'bpu-vue-ac', label: 'Accord-cadre seul', icon: <IconFilter size={16} />, checked: vueMarche === 'ac', onClick: () => setVueMarche('ac') },
        { id: 'bpu-vue-ms', label: 'Marchés subséquents seuls', icon: <IconFilter size={16} />, checked: vueMarche === 'ms', onClick: () => setVueMarche('ms') },
        { id: 'bpu-market-sep', separator: true },
        { id: 'bpu-from-dpgf', label: t('pro_bpu_init_from_dpgf'), icon: <IconArrowsExchange size={16} />, onClick: () => onInitFromDpgf?.(), disabled: !onInitFromDpgf },
        { id: 'bpu-to-dpgf', label: t('pro_bpu_push_to_dpgf'), icon: <IconArrowsExchange size={16} />, onClick: () => onPushToDpgf?.(), disabled: !onPushToDpgf },
      ],
    },
  ]);

  // ── Quantités liées : un article suit la quantité d'un autre poste (colonne Quantité du DQE) ──
  const lignesParId = indexerLignes(bpu.lots);
  const libelleLien = (l: BPULigne): string => {
    const lien = l.quantiteLiee;
    if (!lien) return '';
    const source = lignesParId.get(lien.sourceId);
    const c = coefficientDe(lien);
    return t('pro_link_badge', {
      numero: source?.numero ?? '', designation: source?.designation ?? '',
      coefficient: c !== 1 ? ` × ${String(c).replace('.', ',')}` : '',
    });
  };
  const lienCible = (() => {
    const k = lienKey ? parseRowKey(lienKey) : null;
    if (k?.kind !== 'ligne') return null;
    const l = ligneAtPath(bpu.lots[k.lotIdx]?.chapitres[k.chapIdx]?.lignes ?? [], k.lignePath);
    return l ? { key: lienKey!, ligne: l as BPULigne } : null;
  })();
  /** Applique le lien (ou son retrait) à l'article ; `recomputeBPU` recalcule ensuite tous les articles qui suivent. */
  const appliquerLien = (key: string, patch: Partial<BPULigne>) => {
    const k = parseRowKey(key);
    if (k?.kind !== 'ligne') return;
    mutateLots(lots => {
      const next = [...lots];
      const lot = { ...next[k.lotIdx] };
      const chap = { ...lot.chapitres[k.chapIdx] };
      chap.lignes = mutateLigneAtPath([...chap.lignes], k.lignePath, (l: BPULigne) => ({ ...l, ...patch }));
      lot.chapitres = [...lot.chapitres.slice(0, k.chapIdx), chap, ...lot.chapitres.slice(k.chapIdx + 1)];
      next[k.lotIdx] = recomputeLot(lot);
      return next;
    });
  };

  const selection = parseSelection(selectedRowKeys);
  const one = hierarchySelection;
  const onlyOne = selectionCount > 1 ? t('pro_selection_single_only') : undefined;
  // Seul le DQE a une colonne Quantité ; un article à sous-articles, à métré ou par bâtiment ne peut pas en suivre une.
  const ligneUnique = showQte && one?.kind === 'ligne'
    ? ligneAtPath(bpu.lots[one.lotIdx]?.chapitres[one.chapIdx]?.lignes ?? [], one.lignePath) as BPULigne | undefined
    : undefined;
  const peutLier = !!ligneUnique && !ligneUnique.children?.length
    && (!!ligneUnique.quantiteLiee || (!ligneUnique.quantiteDetails?.length && ligneUnique.quantitesBatiments === undefined));
  const hasLigneSelected = selection.some(s => s.kind === 'ligne');
  const pasteTarget = selection.at(-1) ?? null;
  const selectionActions: SelectionAction[] = [
    { id: 'up', label: t('pro_move_up'), icon: <IconArrowUp size={16} />, mobile: true, onClick: () => changeHierarchy(-1), disabled: !canMove(bpu.lots, one, -1), hint: onlyOne },
    { id: 'down', label: t('pro_move_down'), icon: <IconArrowDown size={16} />, mobile: true, onClick: () => changeHierarchy(1), disabled: !canMove(bpu.lots, one, 1), hint: onlyOne },
    { id: 'promote', label: t('pro_promote'), icon: <IconArrowBarToLeft size={16} />, iconOnly: true, onClick: () => changeHierarchy(), disabled: one?.kind !== 'ligne', hint: onlyOne },
    { id: 'demote', label: t('pro_demote'), icon: <IconArrowBarToRight size={16} />, iconOnly: true, onClick: () => changeHierarchy('demote'), disabled: !canDemote(bpu.lots, one), hint: onlyOne },
    { id: 'duplicate', label: t('pro_duplicate'), icon: <IconCopy size={16} />, mobile: true, groupStart: true, onClick: () => changeHierarchy('duplicate'), disabled: !one, hint: onlyOne },
    { id: 'copy', label: t('pro_copy'), icon: <IconCopy size={16} />, onClick: copySelected, disabled: !hasLigneSelected, hint: hasLigneSelected ? undefined : t('pro_copy_articles_only') },
    { id: 'paste', label: t('pro_paste'), icon: <IconClipboard size={16} />, iconOnly: true, onClick: pasteLigne, disabled: !clipboard.length || !pasteTarget || pasteTarget.kind === 'lot' },
    { id: 'to-library', label: t('pro_bpu_send_to_library'), icon: <IconFileArrowRight size={16} />, onClick: () => onPushToLibrary?.(selectedLignes()), disabled: !onPushToLibrary || !hasLigneSelected },
    { id: 'lien', label: t('pro_link_menu'), icon: <IconLink size={16} />, groupStart: true, onClick: () => { if (selectedRowKeys.size === 1) setLienKey([...selectedRowKeys][0]); }, disabled: !peutLier, hint: onlyOne },
    { id: 'ms-set', label: 'Marché subséquent', icon: <IconStackPush size={16} />, groupStart: true, onClick: () => setMsSelection(prochainCodeMs()), disabled: !selection.some(s => s.kind === 'chapitre'), hint: 'Sélectionnez un chapitre' },
    { id: 'ms-unset', label: 'Accord-cadre', icon: <IconArrowBarToLeft size={16} />, onClick: () => setMsSelection(undefined), disabled: !selection.some(s => s.kind === 'chapitre'), hint: 'Sélectionnez un chapitre' },
    { id: 'delete', label: t('pro_delete'), icon: <IconTrash size={16} />, danger: true, mobile: true, groupStart: true, onClick: deleteSelected, disabled: !selectionCount },
  ];

  // ── Cellules ────────────────────────────────────────────────────────────────
  const cellProps = { editingCell, onStartEdit: startEdit, onCommit: commitEdit, onCancel: cancelEdit };

  const vent = useMemo(() => ventilation(bpu), [bpu]);
  const trancheById = useMemo(
    () => new Map(bpu.tranches.map(t => [t.id, t])), [bpu.tranches],
  );

  // Recalculés depuis les articles, comme dans le DPGF.
  const totaux = totauxDocument(bpu.lots, bpu.TVA);

  // Dépassement de la fourchette d'un marché à bons de commande.
  const horsFourchette =
    colSet === 'dqe' && totaux.totalHT > 0 && (
      (bpu.marche.montantMaxiHT != null && totaux.totalHT > bpu.marche.montantMaxiHT) ||
      (bpu.marche.montantMiniHT != null && totaux.totalHT < bpu.marche.montantMiniHT)
    );

  return (
    <div className="flex flex-col h-full overflow-hidden bg-white dark:bg-zinc-900">
      {confirmDialog}
      {liensDialog}

      {/* ── Cadre du marché ──────────────────────────────────────────────── */}
      {showMarche && (
        <MarchePanel bpu={bpu} onPatch={patchBpu} onClose={() => setShowMarche(false)} />
      )}

      {/* ── Tranches ─────────────────────────────────────────────────────── */}
      {showTranches && (
        <TranchesPanel
          bpu={bpu} onAdd={addTranche} onPatch={patchTranche} onRemove={removeTranche}
          onClose={() => setShowTranches(false)}
        />
      )}

      {/* ── Bâtiments et phases ──────────────────────────────────────────── */}
      {showDecoupage && (
        <DecoupagePanel
          doc={bpu}
          onPatch={patch => patchBpu(patch)}
          onClose={() => setShowDecoupage(false)}
        />
      )}

      <div className="flex flex-1 overflow-hidden">

        {/* ── Volet arbre ────────────────────────────────────────────────── */}
        {showTree && (
          <nav aria-label={t('pro_structure')} tabIndex={0} className="w-56 shrink-0 border-r overflow-y-auto text-sm focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]" style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface-2)' }}>
            <div className="flex items-center gap-0.5 pl-3 pr-1 py-1.5 border-b" style={{ borderColor: 'var(--tblr-border)' }}>
              <span className="flex-1 text-xs font-semibold" style={{ color: 'var(--tblr-muted)' }}>{t('pro_structure')}</span>
              {[
                { label: t('pro_expand_all'), icon: <IconArrowsMaximize size={14} />, onClick: expandAll },
                { label: t('pro_collapse_all'), icon: <IconArrowsMinimize size={14} />, onClick: collapseAll },
                { label: t('pro_hide_structure'), icon: <IconLayoutSidebarLeftCollapse size={14} />, onClick: toggleTree },
              ].map(b => (
                <button key={b.label} type="button" onClick={b.onClick} aria-label={b.label} title={b.label}
                  className="w-7 h-7 inline-flex items-center justify-center rounded hover:bg-[var(--tblr-surface)] outline-none focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)]"
                  style={{ color: 'var(--tblr-muted)' }}>
                  {b.icon}
                </button>
              ))}
            </div>
            {bpu.lots.map(lot => (
              <div key={lot.id}>
                <div className={`flex items-center text-xs ${selectedLotId === lot.id ? 'bg-[var(--tblr-primary-lt)] font-semibold' : 'font-medium'}`}>
                  <button type="button" aria-expanded={expandedLots.has(lot.id)} aria-label={t('pro_toggle_lot', { numero: lot.numero })}
                    onClick={() => toggleLot(lot.id)} className="shrink-0 w-7 h-8 inline-flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]">
                    {expandedLots.has(lot.id) ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
                  </button>
                  <button type="button" onClick={() => scrollToLot(lot.id)}
                    className="min-w-0 flex-1 flex items-center justify-between gap-1 pr-2 py-1.5 text-left hover:bg-[var(--tblr-surface)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]">
                    <span className="flex items-center gap-1 min-w-0">
                      <span className="font-bold text-[var(--tblr-muted)]">{lot.numero}</span>
                      <span className="truncate">{lot.titre}</span>
                    </span>
                    {showTotaux && <span className="font-mono tabular-nums shrink-0 ml-1">{formatCurrency(totaux.sousTotaux[bpu.lots.indexOf(lot)])}</span>}
                  </button>
                </div>
                {expandedLots.has(lot.id) && lot.chapitres.map(chap => (
                  <div key={chap.id} className="pl-6 pr-2 py-0.5 text-[0.6875rem] text-zinc-500 dark:text-zinc-400 truncate">
                    {chap.numero} {chap.titre}
                  </div>
                ))}
              </div>
            ))}
            <button
              className="w-full flex items-center gap-1 px-2 py-2 text-xs text-blue-600 hover:bg-blue-50 dark:hover:bg-zinc-700 border-t border-zinc-200 dark:border-zinc-700 mt-2"
              onClick={addLot}
            >
              <IconPlus size={13} /> Nouveau lot
            </button>

            {/* TVA — sans objet sur un bordereau, qui n'a pas de montant. */}
            {showTotaux && (
              <div className="border-t border-zinc-200 dark:border-zinc-700 mt-2 p-2">
                <div className="text-[0.6875rem] text-zinc-500 mb-1">TVA (%)</div>
                <input
                  type="number" aria-label={t('pro_col_vat')} value={bpu.TVA}
                  onChange={e => patchBpu({ TVA: parseFloat(e.target.value) || 0 })}
                  className="w-16 px-2 py-1 text-xs border border-zinc-300 rounded focus:ring-1 focus:ring-blue-400 outline-none"
                />
              </div>
            )}
          </nav>
        )}

        {/* ── Table ──────────────────────────────────────────────────────── */}
        <div className="relative flex-1 min-w-0 flex flex-col">
        {selectionCount > 0 && (
          <SelectionBar
            label={t('pro_selection_count', { count: selectionCount })}
            actions={selectionActions}
            onClear={() => setSelectedRowKeys(new Set())}
            isMobile={isMobile}
          />
        )}
        <div ref={tableRef} role="region" aria-label={t(colSet === 'dqe' ? 'pro_dqe_table' : 'pro_bpu_table')} tabIndex={0}
          className={`relative flex-1 overflow-auto scroll-pt-12 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)] ${selectionCount ? 'pb-20' : ''}`}
          onDragOver={e => {
            if (!onDropFichier || !e.dataTransfer.types.includes('Files')) return;
            e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; setFichierSurvole(true);
          }}
          onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFichierSurvole(false); }}
          onDrop={e => {
            setFichierSurvole(false);
            const f = e.dataTransfer.files?.[0];
            if (!onDropFichier || !f) return;
            e.preventDefault();
            onDropFichier(f);
          }}>
          {fichierSurvole && (
            <div className="pointer-events-none sticky top-0 z-20 h-0">
              <div className="absolute inset-x-2 top-2 flex h-24 items-center justify-center rounded-lg border-2 border-dashed border-[var(--tblr-primary)] bg-[var(--tblr-primary-lt)] text-sm font-semibold text-[var(--tblr-primary)]">
                Déposez le fichier (Excel, ODS ou CSV) pour l'importer
              </div>
            </div>
          )}
          {horsFourchette && (
            <div className="px-3 py-2 text-xs bg-amber-50 border-b border-amber-200 text-amber-800">
              Le montant estimatif ({formatCurrency(bpu.totalHT)}) sort de la fourchette du marché
              {bpu.marche.montantMiniHT != null && ` — mini ${formatCurrency(bpu.marche.montantMiniHT)}`}
              {bpu.marche.montantMaxiHT != null && ` — maxi ${formatCurrency(bpu.marche.montantMaxiHT)}`}.
            </div>
          )}

          <table className="w-full border-collapse text-sm" style={{ minWidth: 720 }}>
            <thead className="sticky top-0 z-10">
              <tr className="text-xs" style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', boxShadow: 'inset 0 -1px 0 var(--tblr-border)' }}>
                <th scope="col" className="pl-3 pr-1 py-2 w-8">
                  <input
                    type="checkbox"
                    checked={allChecked}
                    ref={el => { if (el) el.indeterminate = someChecked; }}
                    onChange={() => setSelectedRowKeys(allChecked ? new Set() : new Set(visibleKeys))}
                    aria-label={t('pro_select_all')}
                    className="w-4 h-4 align-middle accent-[var(--tblr-primary)]"
                  />
                </th>
                <th scope="col" className="px-2 py-2 text-left font-semibold w-8"></th>
                <th scope="col" className="px-2 py-2 text-left font-semibold w-20">N°</th>
                <th scope="col" className="px-2 py-2 text-left font-semibold">Désignation</th>
                <th scope="col" className="px-2 py-2 text-center font-semibold w-16">Unité</th>
                {showQte && <th scope="col" className="px-2 py-2 text-right font-semibold w-24">Quantité</th>}
                <th scope="col" className="px-2 py-2 text-right font-semibold w-28">P.U. HT (€)</th>
                {showLettres && <th scope="col" className="px-2 py-2 text-left font-semibold w-64">P.U. en lettres</th>}
                {showMontant && <th scope="col" className="px-2 py-2 text-right font-semibold w-28">Montant HT (€)</th>}
                {bpu.multiBatiments && <th scope="col" className="px-1 py-2 text-center font-semibold w-14">Bât.</th>}
                {bpu.multiPhases && <th scope="col" className="px-1 py-2 text-center font-semibold w-14">Phase</th>}
                <th scope="col" className="px-2 py-2 text-left font-semibold w-28">Localisation</th>
                <th scope="col" className="px-2 py-2 w-16"><span className="sr-only">{t('pro_col_actions')}</span></th>
              </tr>
            </thead>
            <tbody>
              {flatRows.map(row => {
                const rKey = rowKey(row);
                const isDropTarget = dropTarget === rKey;

                if (row.kind === 'lot') {
                  const tranche = row.lot.trancheId ? trancheById.get(row.lot.trancheId) : undefined;
                  return (
                    <tr key={rKey} data-lot-id={row.lot.id} data-search-id={row.lot.id}
                        onClick={() => { setSelectedRowKeys(new Set([rKey])); setSelectedLotId(row.lot.id); }}
                        className={`border-b border-[#9ab0cb] ${isDropTarget ? 'bg-blue-100' : 'bg-[#c8d8ec] dark:bg-blue-900/30'} font-bold`}>
                      {checkboxCell(rKey, row.lot.numero)}
                      <td className="px-2 py-2">
                        <button type="button" aria-expanded={expandedLots.has(row.lot.id)} aria-label={t('pro_toggle_lot', { numero: row.lot.numero })} onClick={() => toggleLot(row.lot.id)} className="text-[var(--tblr-muted)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]">
                          {expandedLots.has(row.lot.id) ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                        </button>
                      </td>
                      <td className="px-2 py-2"><CelluleArticle {...cellProps} rKey={rKey} field="numero" value={row.lot.numero} /></td>
                      <td className="px-2 py-2">
                        <div className="flex items-center gap-2">
                          <CelluleArticle {...cellProps} rKey={rKey} field="titre" value={row.lot.titre} />
                          {tranche && <span className="px-1.5 py-0.5 rounded text-[0.6875rem] font-semibold bg-zinc-200 text-zinc-700">{tranche.code}</span>}
                          {projectLots.length > 0 && (
                            <select
                              value={row.lot.projectLotId ?? ''}
                              onClick={e => e.stopPropagation()}
                              onChange={e => mutateLots(lots => lots.map((l, i) =>
                                i === row.lotIdx ? { ...l, projectLotId: e.target.value || undefined } : l))}
                              title="Lot du projet correspondant — requis pour verser au comparatif ACT"
                              className={`text-[0.6875rem] font-normal px-1 py-0.5 rounded border bg-white/70
                                ${row.lot.projectLotId ? 'border-zinc-300 text-zinc-600' : 'border-amber-300 text-amber-700'}`}
                            >
                              <option value="">Lot du projet…</option>
                              {projectLots.map(pl => (
                                <option key={pl.id} value={pl.id}>{pl.lot_number} — {pl.lot_title}</option>
                              ))}
                            </select>
                          )}
                        </div>
                      </td>
                      <td />
                      {showQte && <td />}
                      <td />
                      {showLettres && <td />}
                      {showMontant && <td className="px-2 py-2 text-right font-mono tabular-nums">{formatCurrency(totaux.sousTotaux[row.lotIdx])}</td>}
                      {(bpu.multiBatiments || bpu.multiPhases) && (
                        <td className="px-1 py-2" colSpan={(bpu.multiBatiments ? 1 : 0) + (bpu.multiPhases ? 1 : 0)}>
                          <div className="flex items-center gap-1 justify-center">
                            <SelecteursDecoupage
                              doc={bpu} batimentId={row.lot.batimentId} phaseId={row.lot.phaseId}
                              onBatimentChange={v => setDecoupageChamp(rKey, 'batimentId', v)}
                              onPhaseChange={v => setDecoupageChamp(rKey, 'phaseId', v)}
                            />
                          </div>
                        </td>
                      )}
                      <td />{/* pas de localisation au niveau lot */}
                      <td className="px-1 py-2 text-right">
                        <button onClick={() => deleteLot(row.lotIdx)} className="text-red-400 hover:text-red-600 opacity-40 hover:opacity-100" title="Supprimer le lot">
                          <IconTrash size={13} />
                        </button>
                      </td>
                    </tr>
                  );
                }

                if (row.kind === 'chapitre') {
                  return (
                    <tr key={rKey} data-search-id={row.chapitre!.id}
                        onClick={() => { setSelectedChap({ lotIdx: row.lotIdx, chapIdx: row.chapIdx! }); setSelectedLotId(row.lot.id); setSelectedRowKeys(new Set([rKey])); }}
                        className={`${row.chapitre!.msCode ? 'bg-violet-50' : 'bg-[#edf1f7]'} dark:bg-zinc-800/40 border-b border-zinc-200 cursor-pointer
                          ${isDropTarget ? 'ring-1 ring-blue-400' : ''}
                          ${selectedRowKeys.has(rKey) ? 'ring-1 ring-inset ring-blue-500' : ''}
                          ${showLibrary && selectedChap?.lotIdx === row.lotIdx && selectedChap?.chapIdx === row.chapIdx ? 'ring-1 ring-blue-500' : ''}`}
                        onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = dragSource ? 'move' : 'copy'; setDropTarget(rKey); }}
                        onDragLeave={() => setDropTarget(null)}
                        onDrop={e => handleDrop(e, row)}>
                      {checkboxCell(rKey, row.chapitre!.numero)}
                      <td className="px-2 py-1 pl-6">
                        <button type="button" aria-expanded={expandedChaps.has(row.chapitre!.id)} aria-label={t('pro_toggle_chapter', { numero: row.chapitre!.numero })} onClick={() => toggleChap(row.chapitre!.id)} className="text-[var(--tblr-muted)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]">
                          {expandedChaps.has(row.chapitre!.id) ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
                        </button>
                      </td>
                      <td className="px-2 py-1 text-xs text-zinc-500"><CelluleArticle {...cellProps} rKey={rKey} field="numero" value={row.chapitre!.numero} /></td>
                      <td className="px-2 py-1 font-semibold text-xs text-zinc-700 dark:text-zinc-300" colSpan={nbCols - 4}
                          onDoubleClick={() => startEdit(rKey, 'titre', row.chapitre!.titre)}>
                        <div className="flex items-center gap-2">
                          {row.chapitre!.msCode && (
                            <span className="shrink-0 rounded px-1.5 py-0.5 text-[0.6875rem] font-bold bg-violet-100 text-violet-800" title="Marché subséquent : modifiable par double-clic">
                              <CelluleArticle {...cellProps} rKey={rKey} field="msCode" value={row.chapitre!.msCode} />
                            </span>
                          )}
                          <div className="flex-1 min-w-0"><CelluleArticle {...cellProps} rKey={rKey} field="titre" value={row.chapitre!.titre} /></div>
                        </div>
                      </td>
                      {(bpu.multiBatiments || bpu.multiPhases) && (
                        <td className="px-1 py-1" colSpan={(bpu.multiBatiments ? 1 : 0) + (bpu.multiPhases ? 1 : 0)}>
                          <div className="flex items-center gap-1 justify-center">
                            <SelecteursDecoupage
                              doc={bpu} batimentId={row.chapitre!.batimentId} phaseId={row.chapitre!.phaseId}
                              onBatimentChange={v => setDecoupageChamp(rKey, 'batimentId', v)}
                              onPhaseChange={v => setDecoupageChamp(rKey, 'phaseId', v)}
                            />
                          </div>
                        </td>
                      )}
                      <td />{/* pas de localisation au niveau chapitre */}
                      <td className="px-1 py-1 text-right">
                        <button onClick={e => { e.stopPropagation(); startEdit(rKey, 'titre', row.chapitre!.titre); }} className="text-zinc-500 hover:text-zinc-800 opacity-50 hover:opacity-100 mr-1" title="Modifier le chapitre" aria-label={`Modifier le chapitre ${row.chapitre!.numero}`}>
                          <IconPencil size={12} />
                        </button>
                        <button onClick={() => addLigne(row.lotIdx, row.chapIdx!)} className="text-blue-500 hover:text-blue-700 opacity-50 hover:opacity-100 mr-1" title="Ajouter un article">
                          <IconPlus size={12} />
                        </button>
                        <button onClick={() => deleteChapitre(row.lotIdx, row.chapIdx!)} className="text-red-400 hover:text-red-600 opacity-40 hover:opacity-100" title="Supprimer le chapitre">
                          <IconTrash size={12} />
                        </button>
                      </td>
                    </tr>
                  );
                }

                // ── Article ──────────────────────────────────────────────
                const l = row.ligne!;
                const hasChildren = !!l.children?.length;
                const canAddChild = row.depth < MAX_ARTICLE_DEPTH;
                const nature = natureEffective(l);
                const isSelected = selectedRowKeys.has(rKey);
                const lettres = l.prixUnitaireLettres ?? (l.prixUnitaire > 0 ? montantEnLettres(l.prixUnitaire) : '');

                return (
                  <tr key={rKey} data-search-id={l.id}
                      draggable={!hasChildren}
                      onDragStart={e => handleDragStart(e, l, row)}
                      onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = dragSource ? 'move' : 'copy'; setDropTarget(rKey); }}
                      onDragLeave={() => setDropTarget(null)}
                      onDrop={e => handleDrop(e, row)}
                      onClick={e => toggleSelect(rKey, e.ctrlKey || e.metaKey)}
                      className={`border-b border-zinc-100 dark:border-zinc-800 cursor-pointer
                        ${isSelected ? 'bg-[var(--tblr-primary-lt)]' : 'hover:bg-[var(--tblr-surface-2)]'}
                        ${bpu.lots[row.lotIdx]?.chapitres[row.chapIdx!]?.msCode ? 'border-l-2 border-l-violet-400' : ''}
                        ${l.type === 'titre' ? 'bg-zinc-50 italic text-zinc-500' : ''}
                        ${l.type === 'commentaire' ? 'text-zinc-400' : ''}`}>
                    {checkboxCell(rKey, l.numero)}
                    <td className="px-2 py-0.5" style={{ paddingLeft: 8 + row.depth * 12 }}>
                      {hasChildren && (
                        <button type="button" aria-expanded={expandedLignes.has(l.id)} aria-label={t('pro_toggle_article', { numero: l.numero })} onClick={e => { e.stopPropagation(); toggleLigne(l.id); }} className="text-[var(--tblr-muted)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]">
                          {expandedLignes.has(l.id) ? <IconChevronDown size={11} /> : <IconChevronRight size={11} />}
                        </button>
                      )}
                    </td>
                    <td className="px-2 py-0.5 text-xs text-zinc-400"><CelluleArticle {...cellProps} rKey={rKey} field="numero" value={l.numero} /></td>
                    <td className="px-2 py-0.5">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 min-w-0">
                          <CelluleArticle
                            rKey={rKey} field="designation" value={l.designation}
                            editingCell={editingCell} onStartEdit={startEdit} onCommit={commitEdit} onCancel={cancelEdit}
                            articles={{ onChoisir: a => appliquerArticleBibliotheque(rKey, a) }}
                          />
                        </div>
                        {nature !== 'base' && (
                          <span className={`px-1.5 py-0.5 rounded text-[0.6875rem] font-semibold shrink-0 ${NATURE_COLORS[nature]}`}>
                            {NATURE_LABELS[nature]}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-2 py-0.5 text-center text-xs"><CelluleArticle {...cellProps} rKey={rKey} field="unite" value={l.unite} className="text-center" /></td>
                    {showQte && (
                      <td className="px-1 py-0.5">
                        {hasChildren ? null : l.quantiteLiee ? (
                          // Quantité suivie : en lecture seule, un clic rouvre le lien (changer de poste, coefficient, détacher).
                          <button
                            type="button"
                            onClick={e => { e.stopPropagation(); setLienKey(rKey); }}
                            title={libelleLien(l)} aria-label={`${t('pro_link_menu')} ${l.numero} : ${libelleLien(l)}`}
                            className="w-full inline-flex items-center justify-end gap-1 px-1 font-mono tabular-nums rounded outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
                          >
                            <IconLink size={12} aria-hidden />
                            {formatQuantite(l.quantite)}
                          </button>
                        ) : <CelluleArticle {...cellProps} rKey={rKey} field="quantite" value={l.quantite} numeric maxDecimals={DECIMALES_QUANTITE} />}
                      </td>
                    )}
                    <td className="px-1 py-0.5">
                      {hasChildren ? null : <CelluleArticle {...cellProps} rKey={rKey} field="prixUnitaire" value={l.prixUnitaire} numeric />}
                    </td>
                    {showLettres && (
                      <td className="px-1 py-0.5 text-[0.6875rem] text-zinc-500 italic">
                        <CelluleArticle {...cellProps} rKey={rKey} field="prixUnitaireLettres" value={lettres} />
                      </td>
                    )}
                    {showMontant && (
                      <td className="px-1 py-0.5 text-right font-mono tabular-nums font-medium">
                        {hasChildren
                          ? <span className="px-1 text-sm text-zinc-500 italic">{formatCurrency(sumLigne(l))}</span>
                          : <CelluleArticle {...cellProps} rKey={rKey} field="prixTotal" value={l.prixTotal} numeric />}
                      </td>
                    )}
                    {(bpu.multiBatiments || bpu.multiPhases) && (
                      <td className="px-1 py-0.5" colSpan={(bpu.multiBatiments ? 1 : 0) + (bpu.multiPhases ? 1 : 0)}>
                        {hasChildren ? null : (
                          <div className="flex items-center gap-1 justify-center">
                            <SelecteursDecoupage
                              doc={bpu} batimentId={l.batimentId} phaseId={l.phaseId}
                              onBatimentChange={v => setDecoupageChamp(rKey, 'batimentId', v)}
                              onPhaseChange={v => setDecoupageChamp(rKey, 'phaseId', v)}
                            />
                          </div>
                        )}
                      </td>
                    )}
                    <td className="px-2 py-0.5 text-xs text-zinc-500">
                      {hasChildren ? null : <CelluleArticle {...cellProps} rKey={rKey} field="localisation" value={l.localisation || ''} className="text-xs" />}
                    </td>
                    <td className="px-1 py-0.5 text-right whitespace-nowrap">
                      <NatureMenu current={nature} onPick={n => patchLigneAt(rKey, { nature: n })} />
                      {canAddChild && (
                        <button onClick={e => { e.stopPropagation(); addSubLigne(row.lotIdx, row.chapIdx!, row.lignePath!); }}
                                className="text-blue-500 hover:text-blue-700 opacity-40 hover:opacity-100 ml-0.5" title="Ajouter un sous-article">
                          <IconPlus size={11} />
                        </button>
                      )}
                      <button onClick={e => { e.stopPropagation(); deleteLigne(row.lotIdx, row.chapIdx!, row.lignePath!); }}
                              className="text-red-400 hover:text-red-600 opacity-40 hover:opacity-100 ml-0.5" title="Supprimer">
                        <IconX size={12} />
                      </button>
                    </td>
                  </tr>
                );
              })}

              {/* ── Pieds de table ────────────────────────────────────────── */}
              {showTotaux && (
                <>
                  {Object.entries(vent.parNature).filter(([n]) => n !== 'base').map(([n, montant]) => (
                    <tr key={n} className="bg-zinc-50 dark:bg-zinc-800/20 text-xs">
                      <td colSpan={nbCols - 2} className="px-4 py-1 text-right text-zinc-500">
                        {NATURE_LABELS[n as NatureArticle]} (hors offre de base, non compris dans le total)
                      </td>
                      <td className="px-2 py-1 text-right font-mono text-zinc-500">{formatCurrency(montant)}</td>
                      <td colSpan={1 + nbColsDecoupage} />
                    </tr>
                  ))}
                  {bpu.tranches.map(t => (
                    <tr key={t.id} className="bg-zinc-50 dark:bg-zinc-800/20 text-xs">
                      <td colSpan={nbCols - 2} className="px-4 py-1 text-right text-zinc-500">
                        {t.code} — {t.libelle} ({t.type})
                      </td>
                      <td className="px-2 py-1 text-right font-mono text-zinc-500">{formatCurrency(vent.parTranche[t.id] ?? 0)}</td>
                      <td colSpan={1 + nbColsDecoupage} />
                    </tr>
                  ))}
                  <tr className="border-t-2" style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface-2)' }}>
                    <th scope="row" colSpan={nbCols - 2} className="px-4 py-2 text-right text-sm font-semibold">
                      {t('pro_bpu_estimated_ht')}
                    </th>
                    <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums">{formatCurrency(totaux.totalHT)}</td>
                    <td colSpan={1 + nbColsDecoupage} />
                  </tr>
                  <tr style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)' }}>
                    <th scope="row" colSpan={nbCols - 2} className="px-4 py-1.5 text-right text-sm font-normal">{t('pro_vat_rate', { rate: bpu.TVA })}</th>
                    <td className="px-2 py-1.5 text-right font-mono tabular-nums">{formatCurrency(totaux.montantTVA)}</td>
                    <td colSpan={1 + nbColsDecoupage} />
                  </tr>
                  <tr className="border-t" style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface-2)' }}>
                    <th scope="row" colSpan={nbCols - 2} className="px-4 py-2 text-right font-bold">{t('pro_bpu_estimated_ttc')}</th>
                    <td className="px-2 py-2 text-right font-mono font-bold tabular-nums">{formatCurrency(totaux.totalTTC)}</td>
                    <td colSpan={1 + nbColsDecoupage} />
                  </tr>
                </>
              )}

              {/* Le bordereau se termine sur une mention, pas sur un total. */}
              {!showTotaux && (
                <tr className="bg-[#edf1f7] dark:bg-zinc-800/30">
                  <td colSpan={nbCols + nbColsDecoupage} className="px-4 py-3 text-xs text-zinc-500 italic text-center">
                    Un bordereau de prix unitaires ne comporte pas de total : les travaux sont réglés
                    sur quantités réellement exécutées. Basculer sur le jeu de colonnes « DQE » pour
                    obtenir le montant estimatif.
                  </td>
                </tr>
              )}
            </tbody>
          </table>

          {bpu.lots.length === 0 && (
            <div className="p-10 text-center text-sm text-zinc-400">
              Ce {mode === 'bpu' ? 'bordereau' : 'DQE'} est vide.
              {onInitFromDpgf && ' Vous pouvez l’initialiser depuis le DPGF du projet (menu Marché),'}
              {onInitFromDpgf ? ' ou créer' : ' Créez'} un premier lot.
            </div>
          )}
        </div>
        </div>

        {/* ── Bibliothèque de prix du cabinet ──────────────────────────────── */}
        {showLibrary && (
          <PriceLibraryPanel
            onClose={() => setShowLibrary(false)}
            onInsert={insererDepuisBibliotheque}
            canInsert={!!selectedChap}
            hintCible="Sélectionnez d’abord un chapitre dans le bordereau"
          />
        )}
        {lienCible && (
          <LienQuantiteDialog
            key={lienCible.key}
            ligne={lienCible.ligne}
            lots={bpu.lots}
            onSave={patch => appliquerLien(lienCible.key, patch)}
            onClose={() => setLienKey(null)}
          />
        )}
      </div>
    </div>
  );
};

// ── Cadre du marché ───────────────────────────────────────────────────────────

const MarchePanel: React.FC<{ bpu: BPU; onPatch: (p: Partial<BPU>) => void; onClose: () => void }> = ({ bpu, onPatch, onClose }) => {
  const m = bpu.marche;
  const set = (patch: Partial<typeof m>) => onPatch({ marche: { ...m, ...patch } });
  const field = 'px-2 py-1 text-xs border border-zinc-300 rounded focus:ring-1 focus:ring-blue-400 outline-none w-full';
  const label = 'block text-[0.6875rem] font-semibold text-zinc-500 mb-1';

  // Durée maximale, reconductions comprises : la valeur qui plafonne le marché.
  const dureeMax = (m.dureeInitialeMois ?? 0) + (m.nbReconductions ?? 0) * (m.dureeReconductionMois ?? m.dureeInitialeMois ?? 0);

  return (
    <div className="border-b border-zinc-200 dark:border-zinc-700 bg-[#f9fafb] dark:bg-zinc-800/30 px-4 py-3">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Cadre du marché</h3>
        <button onClick={onClose} className="text-zinc-400 hover:text-zinc-700"><IconX size={14} /></button>
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="col-span-2">
          <label className={label}>Type de marché</label>
          <select className={field} value={m.typeMarche} onChange={e => set({ typeMarche: e.target.value as any })}>
            {Object.entries(TYPE_MARCHE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>
        <div className="col-span-2">
          <label className={label}>Objet</label>
          <input className={field} value={m.objet ?? ''} onChange={e => set({ objet: e.target.value })} />
        </div>
        <div>
          <label className={label}>Référence</label>
          <input className={field} value={m.referenceMarche ?? ''} onChange={e => set({ referenceMarche: e.target.value })} />
        </div>
        <div>
          <label className={label}>Pouvoir adjudicateur</label>
          <input className={field} value={m.pouvoirAdjudicateur ?? ''} onChange={e => set({ pouvoirAdjudicateur: e.target.value })} />
        </div>
        <div>
          <label className={label}>Montant minimum HT (€)</label>
          <input type="number" className={field} value={m.montantMiniHT ?? ''}
                 onChange={e => set({ montantMiniHT: e.target.value === '' ? undefined : parseFloat(e.target.value) })} />
        </div>
        <div>
          <label className={label}>Montant maximum HT (€)</label>
          <input type="number" className={field} value={m.montantMaxiHT ?? ''}
                 onChange={e => set({ montantMaxiHT: e.target.value === '' ? undefined : parseFloat(e.target.value) })} />
        </div>
        <div>
          <label className={label}>Durée initiale (mois)</label>
          <input type="number" className={field} value={m.dureeInitialeMois ?? ''}
                 onChange={e => set({ dureeInitialeMois: e.target.value === '' ? undefined : parseInt(e.target.value, 10) })} />
        </div>
        <div>
          <label className={label}>Nombre de reconductions</label>
          <input type="number" className={field} value={m.nbReconductions ?? ''}
                 onChange={e => set({ nbReconductions: e.target.value === '' ? undefined : parseInt(e.target.value, 10) })} />
        </div>
        <div>
          <label className={label}>Durée d'une reconduction (mois)</label>
          <input type="number" className={field} value={m.dureeReconductionMois ?? ''}
                 onChange={e => set({ dureeReconductionMois: e.target.value === '' ? undefined : parseInt(e.target.value, 10) })} />
        </div>
        <div>
          <label className={label}>Durée maximale totale</label>
          <div className="px-2 py-1 text-xs text-zinc-600 bg-zinc-100 rounded border border-zinc-200">
            {dureeMax > 0 ? `${dureeMax} mois` : '—'}
          </div>
        </div>
        <div>
          <label className={label}>Révision des prix</label>
          <input className={field} value={m.revisionPrix ?? ''} placeholder="Formule ou index"
                 onChange={e => set({ revisionPrix: e.target.value })} />
        </div>
        <div>
          <label className={label}>Délai de paiement (jours)</label>
          <input type="number" className={field} value={m.delaiPaiementJours ?? ''}
                 onChange={e => set({ delaiPaiementJours: e.target.value === '' ? undefined : parseInt(e.target.value, 10) })} />
        </div>
      </div>
    </div>
  );
};

// ── Tranches ──────────────────────────────────────────────────────────────────

const TranchesPanel: React.FC<{
  bpu: BPU;
  onAdd: () => void;
  onPatch: (id: string, p: Partial<Tranche>) => void;
  onRemove: (id: string) => void;
  onClose: () => void;
}> = ({ bpu, onAdd, onPatch, onRemove, onClose }) => {
  const field = 'px-2 py-1 text-xs border border-zinc-300 rounded focus:ring-1 focus:ring-blue-400 outline-none';
  return (
    <div className="border-b border-zinc-200 dark:border-zinc-700 bg-[#f9fafb] dark:bg-zinc-800/30 px-4 py-3">
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">Tranches</h3>
        <button onClick={onClose} className="text-zinc-400 hover:text-zinc-700"><IconX size={14} /></button>
      </div>
      {bpu.tranches.length === 0 && (
        <p className="text-xs text-zinc-400 mb-2">
          Aucune tranche. Un marché sans tranche est entièrement ferme.
        </p>
      )}
      <div className="space-y-1.5">
        {bpu.tranches.map(t => (
          <div key={t.id} className="flex items-center gap-2">
            <input className={`${field} w-20`} value={t.code} onChange={e => onPatch(t.id, { code: e.target.value })} />
            <input className={`${field} flex-1`} value={t.libelle} onChange={e => onPatch(t.id, { libelle: e.target.value })} />
            <select className={`${field} w-32`} value={t.type} onChange={e => onPatch(t.id, { type: e.target.value as Tranche['type'] })}>
              <option value="ferme">Ferme</option>
              <option value="optionnelle">Optionnelle</option>
            </select>
            <button onClick={() => onRemove(t.id)} className="text-red-400 hover:text-red-600"><IconTrash size={13} /></button>
          </div>
        ))}
      </div>
      <button onClick={onAdd} className="mt-2 flex items-center gap-1 text-xs text-blue-600 hover:text-blue-800">
        <IconPlus size={13} /> Ajouter une tranche
      </button>
    </div>
  );
};

// ── Nature d'un article ───────────────────────────────────────────────────────

const NatureMenu: React.FC<{ current: NatureArticle; onPick: (n: NatureArticle) => void }> = ({ current, onPick }) => {
  const [open, setOpen] = useState(false);
  return (
    <span className="relative inline-block">
      <button
        onClick={e => { e.stopPropagation(); setOpen(v => !v); }}
        className="text-zinc-400 hover:text-zinc-700 opacity-40 hover:opacity-100 text-[0.6875rem] font-bold px-1"
        title="Nature de l'article (base, PSE, variante, option)"
      >
        {current === 'base' ? '·' : NATURE_LABELS[current].charAt(0)}
      </button>
      {open && (
        <span className="absolute right-0 top-full mt-1 z-30 bg-white border border-zinc-200 rounded shadow-lg text-xs min-w-[110px]"
              onMouseLeave={() => setOpen(false)}>
          {(Object.keys(NATURE_LABELS) as NatureArticle[]).map(n => (
            <button key={n}
                    onClick={e => { e.stopPropagation(); onPick(n); setOpen(false); }}
                    className={`block w-full text-left px-2.5 py-1 hover:bg-blue-50 ${n === current ? 'font-semibold text-blue-700' : ''}`}>
              {NATURE_LABELS[n]}
            </button>
          ))}
        </span>
      )}
    </span>
  );
};
