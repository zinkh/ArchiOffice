import { LotTitleInput } from './LotTitleInput';
import React, { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import {
  IconChevronRight, IconChevronDown,
  IconArrowsMaximize, IconArrowsMinimize, IconLayoutSidebarLeftCollapse,
  IconRefresh, IconX, IconMapPin, IconArrowUp, IconArrowDown, IconReceiptTax, IconTag,
} from '@tabler/icons-react';
import { DPGF, NATURES_HORS_BASE } from '../../types/dpgf';
import { evalFormula, parsePrixSaisi, estHorsBase, mutateLigneAtPath, deleteLigneAtPath, takeLigneAtPath, insertLigneAtPath, renumeroterLignes, moveLigneSibling, recomputeLot } from './treeOps';
import { useConfirmerSuppression } from './useConfirmerSuppression';
import { appliquerStatutLignes, totauxDocument } from './selectionOps';
import { StatutBadges } from './StatutBadges';
import { useProToolbar, type ToolbarMenuEntry } from './toolbar/toolbarState';
import { SelectionBar, type SelectionAction } from './toolbar/SelectionBar';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { formatCurrency } from '../../lib/utils';
import { EditableCell, sansGlisserPendantSaisie } from './EditableCell';
import { formatQuantite } from '../../lib/quantiteFormat';
import { useCibleRecherche } from '../../hooks/useCibleRecherche';
import type { CibleRecherche } from '../../lib/proRecherche';
import { MetreDialog } from './MetreDialog';
import { quantitePatch, prixPatch, prixTotalPatch } from '../../lib/quantites';
import { propagerLiens } from '../../lib/quantitesLiees';
import { margePatch, vueMarge, tauxMargeDe } from '../../lib/marge';
import { ligneAtPath } from './hierarchyOps';

// ── Types ─────────────────────────────────────────────────────────────────────

type ColSet = 'synthese' | 'detail' | 'marge';

interface EstimationEditorProps {
  dpgf: DPGF;
  onChange: (dpgf: DPGF) => void;
  projectName?: string;
  externalDrop?: import('../../types/dpgf').Ligne | null;
  onDragStart?: (ligne: import('../../types/dpgf').Ligne) => void;
  /** Trouvaille de la recherche à ouvrir et montrer. */
  searchTarget?: CibleRecherche | null;
  showTree?: boolean;
  onToggleTree?: () => void;
}

// ── helpers ───────────────────────────────────────────────────────────────────
// evalFormula était dupliqué verbatim depuis DPGFWorkspace ; il vit désormais
// dans treeOps.ts, partagé par les trois ateliers.
let _uid = 0;
const uid = () => `est_${Date.now()}_${_uid++}`;

function flattenLignes(lignes: import('../../types/dpgf').Ligne[], prefix: number[] = [], depth = 0) {
  return lignes.flatMap((ligne, index) => [
    { ligne, path: [...prefix, index], depth },
    ...(ligne.children?.length ? flattenLignes(ligne.children, [...prefix, index], depth + 1) : []),
  ]);
}

function destAppend(doc: DPGF, lotIdx: number, chapIdx: number, ligne: import('../../types/dpgf').Ligne) {
  const chap = doc.lots[lotIdx].chapitres[chapIdx];
  chap.lignes = renumeroterLignes([...chap.lignes, ligne], String(chap.numero || chapIdx + 1));
}
// Les sous-articles comptent : un parent porte la somme de ses enfants
// (recomputeLot descend dans l'arbre, la somme à plat les ignorait).
function recomputeDPGF(dpgf: DPGF): DPGF {
  const newLots = propagerLiens(dpgf.lots.map(lot => recomputeLot(lot)));
  const totalHT = newLots.reduce((s, l) => s + l.sousTotal, 0);
  return { ...dpgf, lots: newLots, totalHT, totalTTC: totalHT * (1 + dpgf.TVA / 100) };
}

// ── Component ─────────────────────────────────────────────────────────────────

export const EstimationEditor: React.FC<EstimationEditorProps> = ({
  dpgf, onChange, projectName, externalDrop, onDragStart, searchTarget,
  showTree: showTreeProp, onToggleTree,
}) => {
  const { t } = useTranslation();
  const { confirmerSuppression, dialog: confirmDialog } = useConfirmerSuppression();
  const isMobile = useMediaQuery('(max-width: 767px)');
  const [expandedLots, setExpandedLots] = useState<Set<string>>(new Set(dpgf.lots.map(l => l.id)));
  const [expandedChaps, setExpandedChaps] = useState<Set<string>>(
    new Set(dpgf.lots.flatMap(l => l.chapitres.map(c => c.id)))
  );
  const [localShowTree, setLocalShowTree] = useState(true);
  const showTree = showTreeProp !== undefined ? showTreeProp : localShowTree;
  const toggleTree = onToggleTree ?? (() => setLocalShowTree(v => !v));
  const [selectedLotId, setSelectedLotId] = useState<string | null>(dpgf.lots[0]?.id ?? null);
  const [colSet, setColSet] = useState<ColSet>('detail');
  const [editCell, setEditCell] = useState<{ rowId: string; field: string; value: string } | null>(null);
  const [tvaDraft, setTvaDraft] = useState(String(dpgf.TVA));
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [dragSource, setDragSource] = useState<{ lotIdx: number; chapIdx: number; path: number[] } | null>(null);
  const [selectedRow, setSelectedRow] = useState<{ lotIdx: number; chapIdx: number; path: number[] } | null>(null);
  const [breakdown, setBreakdown] = useState<{ lotIdx: number; chapIdx: number; ligneIdx: number } | null>(null);
  const tableRef = useRef<HTMLDivElement>(null);

  // Trouvaille choisie dans la recherche : dépliée, sélectionnée, puis montrée.
  useCibleRecherche(searchTarget, c => {
    setEditCell(null);
    setExpandedLots(prev => new Set([...prev, c.lotId]));
    if (c.chapId) setExpandedChaps(prev => new Set([...prev, c.chapId!]));
    setSelectedLotId(c.lotId);
    setSelectedRow(c.kind === 'ligne' && c.chapIdx !== undefined && c.lignePath
      ? { lotIdx: c.lotIdx, chapIdx: c.chapIdx, path: c.lignePath }
      : null);
  });

  const fmt2 = (n: number) =>
    new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n);

  // Les prix enregistrés sont toujours HORS marge. « Avec marge » n'est qu'un affichage : `vue` est une copie
  // de même structure (mêmes indices) dont les prix sont majorés du taux de chaque article.
  const avecMarge = !!dpgf.estimationAvecMarge;
  const vue = vueMarge(dpgf, avecMarge);

  // ── Lot-level editing (for Estimation, we mainly edit quantite + prixUnitaire) ──
  const mutateLigne = (lotIdx: number, chapIdx: number, lignePath: number[], patch: Partial<import('../../types/dpgf').Ligne>) => {
    const newDpgf = JSON.parse(JSON.stringify(dpgf)) as DPGF;
    const current = newDpgf.lots[lotIdx].chapitres[chapIdx].lignes;
    // On part de l'article visé (et non de celui de premier niveau) : un sous-article garde ses propres valeurs.
    newDpgf.lots[lotIdx].chapitres[chapIdx].lignes = mutateLigneAtPath(current, lignePath, node => {
      const ligne = { ...node, ...patch };
      if (('quantite' in patch || 'prixUnitaire' in patch) && !('prixTotal' in patch)) {
        ligne.prixTotal = ligne.quantite * ligne.prixUnitaire;
      }
      return ligne;
    });
    onChange(recomputeDPGF(newDpgf));
  };

  const commitCell = (rawValue: string) => {
    if (!editCell) return;
    const { rowId, field } = editCell;
    const parts = rowId.split('-');
    if (parts[0] === 'ligne') {
      const li = Number(parts[1]);
      const ci = Number(parts[2]);
      const path = parts.slice(3).join('-').split('.').map(Number);
      if (field === 'prixUnitaire' || field === 'prixTotal' || field === 'tauxMarge') {
        // « PM » : l'article est décrit mais son prix n'est pas compté. Une saisie invalide ne change rien.
        // Le prix total saisi redonne le prix unitaire (total / quantité) ; le taux de marge est en % du prix de base.
        const courante = ligneAtPath(dpgf.lots[li]?.chapitres[ci]?.lignes ?? [], path);
        const patch = !courante ? null
          : field === 'prixUnitaire' ? prixPatch(courante, rawValue)
          : field === 'prixTotal' ? prixTotalPatch(courante, rawValue)
          : margePatch(courante, rawValue);
        if (patch) mutateLigne(li, ci, path, patch);
      } else if (field === 'quantite') {
        // Comme dans le DPGF : un calcul est mémorisé, une saisie invalide ou une quantité qui vient d'un
        // métré, de bâtiments ou de sous-articles ne change rien (au lieu de mettre 0 ou d'écraser le métré).
        const courante = ligneAtPath(dpgf.lots[li]?.chapitres[ci]?.lignes ?? [], path);
        const patch = courante ? quantitePatch(courante, rawValue) : null;
        if (patch) mutateLigne(li, ci, path, patch);
      } else {
        mutateLigne(li, ci, path, { [field]: evalFormula(rawValue) });
      }
    }
    setEditCell(null);
  };

  const startEdit = (rowId: string, field: string, currentVal: number | string) => {
    setEditCell({ rowId, field, value: String(currentVal) });
  };

  // ── TVA update ───────────────────────────────────────────────────────────────
  const setTVA = (tva: number) => {
    setTvaDraft(String(tva));
    onChange({ ...dpgf, TVA: tva, totalTTC: dpgf.totalHT * (1 + tva / 100) });
  };
  const applyTVA = () => {
    const tva = parseFloat(tvaDraft.replace(',', '.'));
    if (!isNaN(tva)) setTVA(tva);
  };

  // ── Expand/Collapse ───────────────────────────────────────────────────────────
  const toggleLot = (id: string) => setExpandedLots(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s; });
  const toggleChap = (id: string) => setExpandedChaps(prev => { const s = new Set(prev); s.has(id) ? s.delete(id) : s.add(id); return s; });
  const expandAll = () => { setExpandedLots(new Set(dpgf.lots.map(l => l.id))); setExpandedChaps(new Set(dpgf.lots.flatMap(l => l.chapitres.map(c => c.id)))); };
  const collapseAll = () => { setExpandedLots(new Set()); setExpandedChaps(new Set()); };

  const scrollToLot = (lotId: string) => {
    setSelectedLotId(lotId);
    setExpandedLots(prev => new Set([...prev, lotId]));
    setTimeout(() => {
      tableRef.current?.querySelector(`[data-lot-id="${lotId}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 50);
  };

  // ── Drag & drop ───────────────────────────────────────────────────────────────
  const handleDragStart = (e: React.DragEvent, ligne: import('../../types/dpgf').Ligne, lotIdx?: number, chapIdx?: number, path?: number[]) => {
    e.dataTransfer.effectAllowed = 'move';
    if (lotIdx !== undefined && chapIdx !== undefined && path) {
      const source = { lotIdx, chapIdx, path };
      e.dataTransfer.setData('application/x-archioffice-row', JSON.stringify(source));
      setDragSource(source);
    }
    e.dataTransfer.setData('application/json', JSON.stringify(ligne));
    onDragStart?.(ligne);
  };

  const handleDrop = (e: React.DragEvent, lotIdx: number, chapIdx: number, targetPath: number[] = []) => {
    e.preventDefault();
    setDropTarget(null);
    const raw = e.dataTransfer.getData('application/json');
    if (!raw) return;
    const internal = e.dataTransfer.getData('application/x-archioffice-row');
    const newDpgf = JSON.parse(JSON.stringify(dpgf)) as DPGF;
    if (internal && dragSource) {
      const source = newDpgf.lots[dragSource.lotIdx].chapitres[dragSource.chapIdx];
      const dest = newDpgf.lots[lotIdx].chapitres[chapIdx];
      const taken = takeLigneAtPath(source.lignes, dragSource.path);
      if (!taken.ligne) return;
      source.lignes = taken.lignes;
      dest.lignes = insertLigneAtPath(dest.lignes, targetPath.length ? targetPath.slice(0, -1) : [], targetPath.length ? targetPath[targetPath.length - 1] : dest.lignes.length, taken.ligne);
      source.lignes = renumeroterLignes(source.lignes, String(source.numero || dragSource.chapIdx + 1));
      if (source !== dest) dest.lignes = renumeroterLignes(dest.lignes, String(dest.numero || chapIdx + 1));
    } else {
      const ligne = { ...JSON.parse(raw) as import('../../types/dpgf').Ligne, id: uid() };
      destAppend(newDpgf, lotIdx, chapIdx, ligne);
    }
    onChange(recomputeDPGF(newDpgf));
    setDragSource(null);
  };

  const moveSelected = (direction: -1 | 1) => {
    if (!selectedRow) return;
    const next = JSON.parse(JSON.stringify(dpgf)) as DPGF;
    const chap = next.lots[selectedRow.lotIdx].chapitres[selectedRow.chapIdx];
    chap.lignes = renumeroterLignes(moveLigneSibling(chap.lignes, selectedRow.path, direction), String(chap.numero || selectedRow.chapIdx + 1));
    onChange(recomputeDPGF(next));
    // La sélection suit la ligne déplacée.
    setSelectedRow({ ...selectedRow, path: [...selectedRow.path.slice(0, -1), selectedRow.path.at(-1)! + direction] });
  };

  // ── Barre d'outils ─────────────────────────────────────────────────────────
  const fmtTaux = (n: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(n);
  useProToolbar([
    {
      kind: 'segmented', id: 'est-cols', label: t('pro_columns'), value: colSet, onChange: v => setColSet(v as ColSet),
      options: [
        { id: 'synthese', label: t('pro_columns_summary') },
        { id: 'detail', label: t('pro_columns_detail') },
        { id: 'marge', label: t('pro_columns_margin') },
      ],
    },
    {
      kind: 'segmented', id: 'est-prix', label: t('pro_prices'), value: avecMarge ? 'final' : 'base',
      onChange: v => onChange({ ...dpgf, estimationAvecMarge: v === 'final' }),
      options: [
        { id: 'base', label: t('pro_prices_base') },
        { id: 'final', label: t('pro_prices_final') },
      ],
    },
    {
      kind: 'menu', id: 'est-tva', label: t('pro_vat_rate', { rate: fmtTaux(dpgf.TVA) }), icon: <IconReceiptTax size={16} />,
      entries: [20, 10, 5.5, 2.1, 0].map(rate => ({
        id: `est-tva-${rate}`, label: `${fmtTaux(rate)} %`, checked: dpgf.TVA === rate, onClick: () => setTVA(rate),
      })),
    },
  ]);
  const selectedLigne = selectedRow ? (() => {
    let lignes = dpgf.lots[selectedRow.lotIdx]?.chapitres[selectedRow.chapIdx]?.lignes ?? [];
    let node;
    for (const i of selectedRow.path) { node = lignes[i]; lignes = node?.children ?? []; }
    return node;
  })() : undefined;
  const siblingsOfSelected = selectedRow ? (() => {
    let lignes = dpgf.lots[selectedRow.lotIdx]?.chapitres[selectedRow.chapIdx]?.lignes ?? [];
    for (const i of selectedRow.path.slice(0, -1)) lignes = lignes[i]?.children ?? [];
    return lignes;
  })() : [];
  const selIndex = selectedRow?.path.at(-1) ?? -1;
  // Statut du prix de l'article sélectionné : base, option (PSE), variante, PM.
  const statutEntries = (): ToolbarMenuEntry[] => {
    if (!selectedRow || !selectedLigne) return [];
    const key = `ligne-${selectedRow.lotIdx}-${selectedRow.chapIdx}-${selectedRow.path.join('-')}`;
    const appliquer = (patch: Parameters<typeof appliquerStatutLignes>[2]) => {
      const lots = appliquerStatutLignes(dpgf.lots, [key], patch);
      onChange(recomputeDPGF({ ...dpgf, lots }));
    };
    const l = selectedLigne;
    return [
      { id: 'st-base', label: t('pro_status_base'), checked: !estHorsBase(l.nature) && !l.pourMemoire, onClick: () => appliquer({ nature: undefined, pourMemoire: undefined }) },
      ...NATURES_HORS_BASE.map(nature => ({
        id: `st-${nature}`, label: t(`pro_status_${nature}`), checked: l.nature === nature, onClick: () => appliquer({ nature }),
      })),
      { id: 'st-sep', separator: true },
      { id: 'st-pm', label: t('pro_status_pm'), checked: !!l.pourMemoire, onClick: () => appliquer({ pourMemoire: !l.pourMemoire }) },
    ];
  };
  const selectionActions: SelectionAction[] = [
    { id: 'statut', label: t('pro_status'), icon: <IconTag size={16} />, onClick: () => {}, menu: statutEntries },
    { id: 'up', label: t('pro_move_up'), icon: <IconArrowUp size={16} />, mobile: true, onClick: () => moveSelected(-1), disabled: selIndex <= 0 },
    { id: 'down', label: t('pro_move_down'), icon: <IconArrowDown size={16} />, mobile: true, onClick: () => moveSelected(1), disabled: selIndex < 0 || selIndex >= siblingsOfSelected.length - 1 },
  ];

  // ── Column definitions ────────────────────────────────────────────────────────
  const showQtyPU = colSet === 'detail' || colSet === 'marge';
  const showMarge = colSet === 'marge';

  // ── Editable number cell ──────────────────────────────────────────────────────
  const numericCellProps = {
    editingCell: editCell ? { rowKey: editCell.rowId, field: editCell.field, value: editCell.value } : null,
    onStartEdit: startEdit, onCommit: commitCell, onCancel: () => setEditCell(null), numeric: true,
  };
  const displayNumber = (field: string, value: number, pm = false) =>
    pm ? 'PM' : !(value > 0) ? '' : field === 'quantite' ? formatQuantite(value) : field === 'tauxMarge' ? fmtTaux(value) : fmt2(value);

  // ── Grand totals ──────────────────────────────────────────────────────────────
  // Recalculés depuis les articles, comme dans le DPGF.
  const totaux = totauxDocument(vue.lots, dpgf.TVA);
  const suffixeMarge = avecMarge ? ` (${t('pro_prices_final').toLowerCase()})` : '';

  return (
    <div className="flex flex-col h-full overflow-hidden bg-white dark:bg-zinc-900">
      {confirmDialog}
      <div className="flex flex-1 overflow-hidden">

        {/* ── Left tree ──────────────────────────────────────────────────── */}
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
            {dpgf.lots.map((lot, li) => (
              <div key={lot.id}>
                <div className={`flex items-center text-xs font-medium ${selectedLotId === lot.id ? 'bg-[var(--tblr-primary-lt)] font-semibold' : ''}`}>
                  <button type="button" aria-expanded={expandedLots.has(lot.id)} aria-label={t('pro_toggle_lot', { numero: lot.numero })}
                    onClick={() => toggleLot(lot.id)} className="shrink-0 w-7 h-8 inline-flex items-center justify-center focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]">
                    {expandedLots.has(lot.id) ? <IconChevronDown size={13} /> : <IconChevronRight size={13} />}
                  </button>
                  <button type="button" onClick={() => scrollToLot(lot.id)}
                    className="min-w-0 flex-1 flex items-center justify-between gap-1 pr-2 py-1.5 text-left hover:bg-[var(--tblr-surface)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]">
                    <span className="flex items-center gap-1 min-w-0">
                      <span className="font-mono" style={{ color: 'var(--tblr-muted)' }}>{lot.numero}</span>
                      <span className="truncate">{lot.titre}</span>
                    </span>
                    <span className="font-mono tabular-nums shrink-0 ml-1">{formatCurrency(totaux.sousTotaux[li])}</span>
                  </button>
                </div>
                {expandedLots.has(lot.id) && lot.chapitres.filter(chap => !chap.cctpOnly).map(chap => (
                  <div key={chap.id} className="pl-6 pr-2 py-0.5 text-[0.6875rem] flex items-center justify-between" style={{ color: 'var(--tblr-muted)' }}>
                    <span className="truncate">{chap.numero} {chap.titre}</span>
                  </div>
                ))}
              </div>
            ))}
            {/* Taux de TVA hors des taux usuels proposés par la barre (DOM, etc.) */}
            <div className="border-t mt-2 p-2" style={{ borderColor: 'var(--tblr-border)' }}>
              <label htmlFor="est-tva-custom" className="block text-[0.6875rem] mb-1" style={{ color: 'var(--tblr-muted)' }}>{t('pro_vat_custom')}</label>
              <div className="flex gap-1">
                <input
                  id="est-tva-custom"
                  type="text"
                  inputMode="decimal"
                  value={tvaDraft}
                  onChange={e => setTvaDraft(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') applyTVA(); }}
                  className="w-16 px-2 py-1 text-xs border rounded outline-none focus:ring-1 focus:ring-[var(--tblr-primary)]"
                  style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface)' }}
                />
                <button type="button" onClick={applyTVA} aria-label={t('pro_vat_apply')} title={t('pro_vat_apply')} className="px-2 py-1 rounded text-xs border hover:bg-[var(--tblr-surface)]" style={{ borderColor: 'var(--tblr-border)' }}>
                  <IconRefresh size={12} />
                </button>
              </div>
            </div>
          </nav>
        )}

        {/* ── Right table ─────────────────────────────────────────────────── */}
        <div className="relative flex-1 min-w-0 flex flex-col">
        {selectedRow && selectedLigne && (
          <SelectionBar
            label={t('pro_article_label', { numero: selectedLigne.numero })}
            actions={selectionActions}
            onClear={() => setSelectedRow(null)}
            isMobile={isMobile}
          />
        )}
        <div ref={tableRef} role="region" aria-label={t('pro_estimation_table')} tabIndex={0}
          className={`flex-1 overflow-auto scroll-pt-12 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)] ${selectedRow ? 'pb-20' : ''}`}>
          <table className="w-full border-collapse text-sm" style={{ minWidth: showMarge ? 900 : 700 }}>
            <thead className="sticky top-0 z-10">
              <tr className="text-xs" style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', boxShadow: 'inset 0 -1px 0 var(--tblr-border)' }}>
                <th scope="col" className="px-2 py-2 text-left w-24">N°</th>
                <th scope="col" className="px-2 py-2 text-left">Désignation</th>
                <th scope="col" className="px-2 py-2 text-center w-16">Unité</th>
                {showQtyPU && <th scope="col" className="px-2 py-2 text-right w-24">Quantité</th>}
                {showQtyPU && <th scope="col" className="px-2 py-2 text-right w-28">P.U. HT (€)</th>}
                <th scope="col" className="px-2 py-2 text-right w-28">Total HT (€)</th>
                <th scope="col" className="px-2 py-2 text-right w-28">Total TTC (€)</th>
                {showMarge && <th scope="col" className="px-2 py-2 text-right w-24" title={t('pro_margin_hint')}>{t('pro_margin_col')}</th>}
                <th scope="col" className="w-8"><span className="sr-only">{t('pro_col_actions')}</span></th>
              </tr>
            </thead>
            <tbody>
              {dpgf.lots.map((lot, li) => (
                <React.Fragment key={lot.id}>
                  {/* Lot header */}
                  <tr
                    data-lot-id={lot.id}
                    data-search-id={lot.id}
                    className="border-y font-semibold"
                    style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface-2)' }}
                    onDragOver={e => { e.preventDefault(); setDropTarget(`lot-${li}`); }}
                    onDrop={e => { e.preventDefault(); setDropTarget(null); }}
                    onDragLeave={() => setDropTarget(null)}
                  >
                    <td className="px-2 py-2">
                      <button type="button" aria-expanded={expandedLots.has(lot.id)} aria-label={t('pro_toggle_lot', { numero: lot.numero })} onClick={() => toggleLot(lot.id)} className="flex items-center gap-1 text-[var(--tblr-muted)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]">
                        {expandedLots.has(lot.id) ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                        <span className="text-xs">{lot.numero}</span>
                      </button>
                    </td>
                    <td className="px-2 py-2 text-sm"><LotTitleInput value={lot.titre} onCommit={titre => onChange({ ...dpgf, lots: dpgf.lots.map(l => l.id === lot.id ? { ...l, titre } : l) })} /></td>
                    <td />
                    {showQtyPU && <td />}
                    {showQtyPU && <td />}
                    <td className="px-2 py-2 text-right font-mono tabular-nums">{formatCurrency(totaux.sousTotaux[li])}</td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums" style={{ color: 'var(--tblr-muted)' }}>{formatCurrency(totaux.sousTotaux[li] * (1 + dpgf.TVA / 100))}</td>
                    {showMarge && <td />}
                    <td />
                  </tr>

                  {expandedLots.has(lot.id) && lot.chapitres.map((chap, ci) => chap.cctpOnly ? null : (
                    <React.Fragment key={chap.id}>
                      {/* Chapitre header */}
                      <tr
                        data-search-id={chap.id}
                        className={`border-b font-semibold ${dropTarget === `chap-${li}-${ci}` ? 'bg-[var(--tblr-primary-lt)]' : ''}`}
                        style={{ borderColor: 'var(--tblr-border)' }}
                        onDragOver={e => { e.preventDefault(); setDropTarget(`chap-${li}-${ci}`); }}
                        onDrop={e => handleDrop(e, li, ci)}
                        onDragLeave={() => setDropTarget(null)}
                      >
                        <td className="px-2 py-1 pl-6 text-xs text-zinc-500">
                          <button type="button" aria-expanded={expandedChaps.has(chap.id)} aria-label={t('pro_toggle_chapter', { numero: chap.numero })} onClick={() => toggleChap(chap.id)} className="flex items-center gap-1 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]">
                            {expandedChaps.has(chap.id) ? <IconChevronDown size={12} /> : <IconChevronRight size={12} />}
                            {chap.numero}
                          </button>
                        </td>
                        <td className="px-2 py-1 font-semibold text-xs text-zinc-700 dark:text-zinc-300" colSpan={showMarge ? 6 : 5}>
                          <input {...sansGlisserPendantSaisie} aria-label="Nom du chapitre" className="w-full bg-transparent" value={chap.titre} onChange={e => {
                            onChange({ ...dpgf, lots: dpgf.lots.map((l, i) => i !== li ? l : { ...l, chapitres: l.chapitres.map((c, j) => j !== ci ? c : { ...c, titre: e.target.value }) }) });
                          }} />
                        </td>
                        <td />
                      </tr>

                      {expandedChaps.has(chap.id) && flattenLignes(chap.lignes).map(({ ligne, path, depth }) => {
                        if (ligne.cctpOnly) return null;
                        const rowId = `ligne-${li}-${ci}-${path.join('.')}`;
                        // Les montants affichés viennent de `vue` (marge comprise si demandé) ; les modifications
                        // partent toujours de `dpgf`, hors marge, aux mêmes indices.
                        const lv = avecMarge ? (ligneAtPath(vue.lots[li]?.chapitres[ci]?.lignes ?? [], path) ?? ligne) : ligne;
                        const ttc = lv.prixTotal * (1 + dpgf.TVA / 100);
                        const aSousArticles = !!ligne.children?.length;
                        return (
                          <tr
                            key={ligne.id}
                            data-search-id={ligne.id}
                            onClick={() => setSelectedRow({ lotIdx: li, chapIdx: ci, path })}
                            draggable
                            onDragStart={e => handleDragStart(e, ligne, li, ci, path)}
                            onDragOver={e => { e.preventDefault(); setDropTarget(rowId); }}
                            onDrop={e => handleDrop(e, li, ci, path)}
                            className={`border-b cursor-grab
                              ${selectedRow && selectedRow.lotIdx === li && selectedRow.chapIdx === ci && selectedRow.path.join('.') === path.join('.') ? 'bg-[var(--tblr-primary-lt)]' : 'hover:bg-[var(--tblr-surface-2)]'}
                              ${ligne.type === 'titre' ? 'italic' : ''}
                            `}
                            style={{ borderColor: 'var(--tblr-border)', ...(ligne.type !== 'ouvrage' ? { color: 'var(--tblr-muted)' } : {}) }}
                          >
                            <td className="px-2 py-0.5 text-xs text-[var(--tblr-muted)]" style={{ paddingLeft: `${2 + depth * 1.25}rem` }}>
                               <button type="button" aria-label={t('pro_select_row', { numero: ligne.numero })}
                                 aria-pressed={!!selectedRow && selectedRow.lotIdx === li && selectedRow.chapIdx === ci && selectedRow.path.join('.') === path.join('.')}
                                 onClick={e => { e.stopPropagation(); setSelectedRow({ lotIdx: li, chapIdx: ci, path }); }}
                                 className="block rounded px-1 text-left focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[var(--tblr-primary)]">{ligne.numero}</button>
                             </td>
                            <td className="px-2 py-0.5 text-sm">
                              <div className="flex items-center gap-1.5">
                                <input {...sansGlisserPendantSaisie} aria-label="Nom de l’article" className="w-full bg-transparent" value={ligne.designation} onChange={e => mutateLigne(li, ci, path, { designation: e.target.value })} />
                                <StatutBadges pourMemoire={ligne.pourMemoire} nature={ligne.nature} />
                              </div>
                            </td>
                            <td className="px-2 py-0.5 text-center text-xs text-zinc-500">{ligne.unite}</td>
                            {showQtyPU && (
                              <td className="px-1 py-0.5">
                                {ligne.quantitesBatiments !== undefined ? <span title="Modifier les quantités dans Articles et bâtiments">{formatQuantite(ligne.quantite)}</span> : (<div className="flex items-center gap-1">
                                  <div className="flex-1"><EditableCell {...numericCellProps} rKey={rowId} field="quantite" value={ligne.quantite} displayValue={displayNumber('quantite', ligne.quantite)} /></div>
                                  <button title="Détailler le métré" aria-label="Détailler le métré" className={ligne.quantiteDetails?.length ? 'text-blue-600' : 'text-zinc-300 hover:text-blue-500'} onClick={() => setBreakdown({ lotIdx: li, chapIdx: ci, ligneIdx: path[0] })}><IconMapPin size={13} /></button>
                                </div>)}
                              </td>
                            )}
                            {showQtyPU && (
                              <td className="px-1 py-0.5">
                                <EditableCell {...numericCellProps} rKey={rowId} field="prixUnitaire" value={lv.prixUnitaire} pm={!!ligne.pourMemoire} readOnly={avecMarge} titleHint={avecMarge ? t('pro_prices_final_readonly') : undefined} displayValue={displayNumber('prixUnitaire', lv.prixUnitaire, !!ligne.pourMemoire)} />
                              </td>
                            )}
                            <td className="px-1 py-0.5">
                              {ligne.quantitesBatiments !== undefined && !ligne.pourMemoire ? <span>{fmt2(lv.prixTotal)}</span> : <EditableCell {...numericCellProps} rKey={rowId} field="prixTotal" value={lv.prixTotal} pm={!!ligne.pourMemoire} readOnly={avecMarge} titleHint={avecMarge ? t('pro_prices_final_readonly') : undefined} displayValue={displayNumber('prixTotal', lv.prixTotal, !!ligne.pourMemoire)} />}
                            </td>
                            <td className="px-2 py-0.5 text-right font-mono text-xs text-zinc-500">
                              {ligne.pourMemoire ? 'PM' : ttc > 0 ? fmt2(ttc) : ''}
                            </td>
                            {showMarge && (
                              <td className="px-1 py-0.5">
                                {/* Un article à sous-articles n'a pas de taux propre : la marge se pose sur les sous-articles. */}
                                <EditableCell {...numericCellProps} rKey={rowId} field="tauxMarge" value={tauxMargeDe(ligne)} readOnly={aSousArticles || !!ligne.pourMemoire} titleHint={t('pro_margin_hint')} displayValue={displayNumber('tauxMarge', tauxMargeDe(ligne))} />
                              </td>
                            )}
                            <td className="px-1 py-0.5">
                              <button
                                aria-label={t('pro_delete')}
                                onClick={async () => {
                                  if (!(await confirmerSuppression(dpgf.lots, [`ligne-${li}-${ci}-${path.join('-')}`]))) return;
                                  const newDpgf = JSON.parse(JSON.stringify(dpgf)) as DPGF;
                                  newDpgf.lots[li].chapitres[ci].lignes = deleteLigneAtPath(chap.lignes, path);
                                  onChange(recomputeDPGF(newDpgf));
                                }}
                                className="text-red-400 hover:text-red-600 opacity-40 hover:opacity-100"
                              >
                                <IconX size={12} />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </React.Fragment>
              ))}

              {/* Totaux, recalculés depuis les articles */}
              <tr className="border-t-2" style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface-2)' }}>
                <th scope="row" colSpan={showQtyPU ? 5 : 3} className="px-4 py-2 text-left font-bold">{t('pro_total')}{suffixeMarge}</th>
                <td className="px-2 py-2 text-right font-mono font-semibold tabular-nums">{formatCurrency(totaux.totalHT)}</td>
                <td className="px-2 py-2 text-right font-mono font-bold tabular-nums">{formatCurrency(totaux.totalTTC)}</td>
                {showMarge && <td />}
                <td />
              </tr>
              {NATURES_HORS_BASE.filter(n => totaux.horsBase[n].nb > 0).map(n => (
                <tr key={n} style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)' }}>
                  <th scope="row" colSpan={showQtyPU ? 5 : 3} className="px-4 py-1.5 text-left text-sm font-normal">{t(`pro_total_${n}_ht`)}</th>
                  <td className="px-2 py-1.5 text-right font-mono text-sm tabular-nums">{formatCurrency(totaux.horsBase[n].totalHT)}</td>
                  <td className="px-2 py-1.5 text-right font-mono text-sm tabular-nums">{formatCurrency(totaux.horsBase[n].totalHT * (1 + dpgf.TVA / 100))}</td>
                  {showMarge && <td />}
                  <td />
                </tr>
              ))}
              <tr style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)' }}>
                <th scope="row" colSpan={showQtyPU ? 5 : 3} className="px-4 py-1.5 text-left text-sm font-normal">{t('pro_vat_included', { rate: dpgf.TVA })}</th>
                <td />
                <td className="px-2 py-1.5 text-right font-mono text-sm tabular-nums">{formatCurrency(totaux.montantTVA)}</td>
                {showMarge && <td />}
                <td />
              </tr>
            </tbody>
          </table>
        </div>
        </div>
      </div>
      {breakdown && (() => {
        const ligne = dpgf.lots[breakdown.lotIdx].chapitres[breakdown.chapIdx].lignes[breakdown.ligneIdx];
        return <MetreDialog key={ligne.id} ligne={ligne} onClose={() => setBreakdown(null)} onSave={patch => {
          mutateLigne(breakdown.lotIdx, breakdown.chapIdx, [breakdown.ligneIdx], patch);
          setBreakdown(null);
        }} />;
      })()}
    </div>
  );
};
