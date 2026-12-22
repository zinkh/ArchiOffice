// ── Panneau bibliothèque d'ouvrages ──────────────────────────────────────────
// Sert les trois éditeurs — CCTP, DPGF et BPU/DQE — d'où un `onInsert` qui rend
// les ARTICLES bruts et non des lignes déjà formées : un article devient une
// ligne de DPGF (avec quantité), une ligne de BPU (sans quantité, avec nature)
// ou un article de CCTP (dont la description technique amorce le texte). Faire
// la conversion ici obligerait le panneau à connaître les trois formes.
import React, { useState, useEffect, useCallback, useMemo, useRef, useId } from 'react';
import {
  IconX, IconSearch, IconPlus, IconStar, IconStarFilled, IconLoader2,
} from '@tabler/icons-react';
import { apiFetch, fetchJson } from '../../lib/api';
import { formatCurrency } from '../../lib/utils';
import type { ArticleBibliotheque, Referentiels } from '../../types/library';
import { estClause, type DossierBibliotheque } from '../../lib/bibliothequeClauses';
import { idsAssocies } from '../../lib/postesAssocies';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { useTranslation } from 'react-i18next';
import { navigateTabList } from '../../lib/tabListNavigation';
import { useDialogFocus } from '../../hooks/useDialogFocus';

/** Conservé pour les appelants existants ; c'est la ligne d'articles_type. */
export type ArticleType = ArticleBibliotheque;

interface Props {
  onClose: () => void;
  /** Insère les articles cochés là où l'éditeur appelant sait les mettre. */
  onInsert: (articles: ArticleBibliotheque[]) => boolean | void;
  /** Faux quand aucune cible n'est sélectionnée : on ne saurait pas où insérer. */
  canInsert: boolean;
  targetSelector?: React.ReactNode;
  /** Message d'aide quand `canInsert` est faux, propre à chaque éditeur. */
  hintCible?: string;
  /** Propose le dossier « Clauses générales » (CCTP seulement : un DPGF n'a pas de texte à y insérer). */
  avecClauses?: boolean;
}

export const PriceLibraryPanel: React.FC<Props> = ({ onClose, onInsert, canInsert, hintCible, targetSelector, avecClauses }) => {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const tabId = useId();
  const contentId = useId();
  const [mobile, setMobile] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(width < 48rem)').matches);
  const [inserting, setInserting] = useState(false);
  const insertingRef = useRef(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(width < 48rem)');
    const change = () => setMobile(media.matches);
    media.addEventListener('change', change);
    return () => media.removeEventListener('change', change);
  }, []);
  const close = () => { if (!insertingRef.current) onClose(); };
  useDialogFocus({ active: mobile, panelRef, onEscape: close });
  const [dossier, setDossier] = useState<DossierBibliotheque>('ouvrages');
  const clauses = !!avecClauses && dossier === 'clauses';
  const [q, setQ] = useState('');
  const [corpsEtat, setCorpsEtat] = useState('');
  const [dtu, setDtu] = useState('');
  const [items, setItems] = useState<ArticleBibliotheque[]>([]);
  const [referentiels, setReferentiels] = useState<Referentiels | null>(null);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [coches, setCoches] = useState<Set<string>>(new Set());
  const request = useRef(0);

  useEffect(() => {
    fetchJson<Referentiels>('/api/referentiels')
      .then(setReferentiels)
      .catch(() => { /* les filtres de classement restent facultatifs */ });
  }, []);

  // La recherche est côté serveur : une bibliothèque mûre fait des milliers de
  // lignes, on ne les charge pas toutes à chaque frappe.
  const rechercher = useCallback(async (version: number) => {
    setChargement(true); setErreur(null);
    try {
      const params = new URLSearchParams();
      // Les clauses ne se mêlent jamais aux ouvrages d'un DPGF ou d'un BPU.
      params.set('dossier', clauses ? 'clauses' : 'ouvrages');
      if (q.trim()) params.set('q', q.trim());
      if (!clauses && corpsEtat) params.set('corps_etat_code', corpsEtat);
      if (!clauses && dtu) params.set('dtu_code', dtu);
      params.set('limit', '80');
      const result = await apiFetch<ArticleBibliotheque[]>(`/api/price-library?${params}`);
      if (request.current === version) setItems(result);
    } catch (e: any) {
      if (request.current === version) setErreur(e?.message || 'La bibliothèque est indisponible.');
    } finally {
      if (request.current === version) setChargement(false);
    }
  }, [q, corpsEtat, dtu, clauses]);

  // Débounce court : la frappe ne doit pas déclencher un appel par caractère.
  useEffect(() => {
    const version = ++request.current;
    setItems([]);
    setChargement(true);
    setErreur(null);
    const timer = setTimeout(() => rechercher(version), 250);
    return () => { clearTimeout(timer); request.current++; };
  }, [rechercher]);

  const selection = useMemo(() => items.filter(i => coches.has(i.id)), [items, coches]);

  // Les DTU proposés suivent le corps d'état choisi : sur « Couverture », les
  // 115 normes se réduisent aux 19 qui concernent le métier.
  const dtuDisponibles = useMemo(() => {
    if (!referentiels) return [];
    const codes = corpsEtat ? referentiels.dtuParCorpsEtat[corpsEtat] : null;
    if (!codes) return referentiels.dtu;
    const permis = new Set(codes);
    return referentiels.dtu.filter(d => permis.has(d.code));
  }, [corpsEtat, referentiels]);

  const familles = useMemo(() => {
    const out: { famille: string; metiers: Referentiels['corpsEtat'] }[] = [];
    for (const ce of referentiels?.corpsEtat ?? []) {
      const groupe = out.find(g => g.famille === ce.famille);
      if (groupe) groupe.metiers.push(ce); else out.push({ famille: ce.famille, metiers: [ce] });
    }
    return out;
  }, [referentiels]);

  const { choose, dialog: dialogAssocies } = useConfirmDialog();

  // Postes associés (fenêtre et volet roulant) : proposés avec ceux qu'on insère, jamais ajoutés d'office.
  const associesAProposer = async (choisis: ArticleBibliotheque[]): Promise<ArticleBibliotheque[]> => {
    const ids = idsAssocies(choisis);
    if (!ids.length) return [];
    try {
      const fiches = await apiFetch<ArticleBibliotheque[]>(`/api/price-library?ids=${ids.join(',')}&limit=200`);
      // Ordre des associés conservé ; une fiche disparue ou une clause est écartée.
      return ids.map(id => fiches.find(f => f.id === id)).filter((f): f is ArticleBibliotheque => !!f && !estClause(f));
    } catch {
      return []; // la suggestion est un confort : sans elle, l'insertion se fait comme avant
    }
  };

  const inserer = async () => {
    if (!canInsert || !selection.length || chargement || insertingRef.current) return;
    insertingRef.current = true;
    setInserting(true);
    try {
    let aInserer = selection;
    const associes = clauses ? [] : await associesAProposer(selection);
    if (associes.length) {
      const choix = await choose({
        title: associes.length === 1 ? 'Insérer aussi 1 poste associé ?' : `Insérer aussi ${associes.length} postes associés ?`,
        message: <p>{associes.map(a => a.designation).join(', ')}.</p>,
        confirmLabel: 'Insérer avec les associés',
        alternatives: [{ id: 'seuls', label: 'Insérer seulement la sélection' }],
        cancelLabel: 'Annuler',
        tone: 'primary',
      });
      if (choix === 'confirm') aInserer = [...selection, ...associes];
      else if (choix !== 'seuls') return;
    }
    if (onInsert(aInserer) === false) return;
    // Le compteur d'usage est ce qui fait remonter les articles réellement
    // employés : envoyé sans attendre la réponse.
    for (const a of aInserer) {
      void apiFetch(`/api/price-library/${a.id}/used`, { method: 'POST' }).catch(() => {});
    }
    setCoches(new Set());
    } finally { insertingRef.current = false; setInserting(false); }
  };

  const basculerFavori = async (a: ArticleBibliotheque) => {
    const favori = !a.favori;
    setItems(prev => prev.map(i => i.id === a.id ? { ...i, favori } : i));
    try {
      await apiFetch(`/api/price-library/${a.id}`, { method: 'PUT', body: JSON.stringify({ ...a, favori }) });
    } catch {
      setItems(prev => prev.map(i => i.id === a.id ? { ...i, favori: !favori } : i));
    }
  };

  const champ = 'min-h-11 px-2 py-1 text-xs border border-[var(--tblr-border)] bg-[var(--tblr-surface)] text-[var(--tblr-text)] rounded focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)] outline-none';
  const changerDossier = (id: DossierBibliotheque) => {
    if (id === dossier || insertingRef.current) return;
    setItems([]); setDossier(id); setCoches(new Set());
  };

  return (
    <div ref={panelRef} role={mobile ? 'dialog' : 'region'} aria-modal={mobile || undefined} aria-labelledby={titleId} tabIndex={mobile ? -1 : undefined}
      className="w-80 shrink-0 border-l border-[var(--tblr-border)] bg-[var(--tblr-surface-2)] flex flex-col min-h-0 overflow-hidden max-md:fixed max-md:inset-0 max-md:z-50 max-md:w-full max-md:border-l-0 max-md:pt-[env(safe-area-inset-top)] max-md:pb-[env(safe-area-inset-bottom)]">
      <div className="flex items-center justify-between px-3 py-2 border-b border-zinc-200 dark:border-zinc-700">
        <h3 id={titleId} className="text-sm font-semibold text-[var(--tblr-text)]">{t('specifications')}</h3>
        <button type="button" onClick={close} aria-label={t('modal_close')} aria-disabled={inserting} className="inline-flex min-h-11 min-w-11 items-center justify-center rounded text-[var(--tblr-muted)] focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)]"><IconX size={18} aria-hidden="true" /></button>
      </div>

      {avecClauses && (
        <div role="tablist" aria-label={t('library_folder')} onKeyDown={e => navigateTabList(e, ['ouvrages', 'clauses'], dossier, id => changerDossier(id as DossierBibliotheque))} className="flex border-b border-zinc-200 dark:border-zinc-700">
          {([['ouvrages', t('library_works')], ['clauses', t('library_clauses')]] as const).map(([id, libelle]) => (
            <button
              key={id} id={`${tabId}-${id}`} type="button" role="tab" aria-selected={dossier === id} aria-controls={contentId} tabIndex={dossier === id ? 0 : -1}
              onClick={() => changerDossier(id)}
              className={`flex-1 min-h-11 px-2 py-1.5 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)] ${dossier === id ? 'border-b-2 border-[var(--tblr-primary)] text-[var(--tblr-primary)]' : 'text-[var(--tblr-muted)]'}`}
            >
              {libelle}
            </button>
          ))}
        </div>
      )}
      <div id={contentId} role={avecClauses ? 'tabpanel' : undefined} aria-labelledby={avecClauses ? `${tabId}-${dossier}` : undefined} className="flex-1 min-h-0 flex flex-col">
      {targetSelector && <div className="p-2 border-b">{targetSelector}</div>}
      {!canInsert && <p role="status" className="px-2 text-xs text-[var(--tblr-warning-ink)]">{hintCible ?? "Sélectionnez une destination pour insérer."}</p>}
      <div className="p-2 space-y-2 border-b border-zinc-200 dark:border-zinc-700">
        <div className="relative">
          <IconSearch size={13} className="absolute left-2 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input className={`${champ} w-full pl-7`} aria-label={t('library_panel_search')} placeholder={t('library_panel_search')}
                 value={q} onChange={e => setQ(e.target.value)} />
        </div>
        {!clauses && <select aria-label={t('library_trade')} className={`${champ} w-full`} value={corpsEtat}
                onChange={e => { setCorpsEtat(e.target.value); setDtu(''); }}>
          <option value="">Tous corps d’état</option>
          {familles.map(({ famille, metiers }) => (
            <optgroup key={famille} label={famille}>
              {metiers.map(m => <option key={m.code} value={m.code}>{m.libelle}</option>)}
            </optgroup>
          ))}
        </select>}
        {!clauses && <select aria-label={t('library_dtu')} className={`${champ} w-full`} value={dtu} onChange={e => setDtu(e.target.value)}>
          <option value="">Tous les NF DTU</option>
          {dtuDisponibles.map(d => <option key={d.code} value={d.code}>{d.code} — {d.titre}</option>)}
        </select>}
      </div>

      <div role="region" aria-label={t('library_results_region')} tabIndex={0} aria-busy={chargement} className="flex-1 min-h-0 overflow-y-auto focus-visible:outline-2 focus-visible:outline-[var(--tblr-primary)]">
        {chargement && (
          <div role="status" className="flex items-center justify-center gap-2 p-6 text-xs text-[var(--tblr-muted)]">
            <IconLoader2 size={14} className="animate-spin" /> Recherche…
          </div>
        )}
        {erreur && <div role="alert" className="p-4 text-xs text-[var(--tblr-danger-ink)]">{erreur}</div>}
        {!chargement && !erreur && items.length === 0 && (
          <div role="status" className="p-4 text-xs text-[var(--tblr-muted)]">
            {clauses
              ? (q ? 'Aucune clause ne correspond.' : "Aucune clause générale. Exportez un lot ou un chapitre depuis le CCTP, ou créez-en depuis la page « Bibliothèque d’ouvrages ».")
              : q || corpsEtat || dtu
              ? 'Aucun article ne correspond.'
              : "La bibliothèque est vide. Créez des articles depuis la page « Bibliothèque d’ouvrages », ou sélectionnez des lignes ici puis « Envoyer » depuis le ruban."}
          </div>
        )}

        {items.map(a => (
          <div key={a.id}
               className={`px-2 py-1.5 border-b border-zinc-100 dark:border-zinc-800 text-xs
                 ${coches.has(a.id) ? 'bg-[var(--tblr-primary-lt)]' : 'hover:bg-[var(--tblr-surface)]'}`}>
            <div className="flex items-start gap-1.5">
              <label className="flex flex-1 min-w-0 min-h-11 items-start gap-2 cursor-pointer rounded focus-within:ring-2 focus-within:ring-[var(--tblr-primary)]">
              <input type="checkbox" aria-label={a.designation} className="mt-1 shrink-0" checked={coches.has(a.id)} onChange={() => setCoches(prev => {
                const next = new Set(prev); next.has(a.id) ? next.delete(a.id) : next.add(a.id); return next;
              })} />
              <span className="flex-1 min-w-0">
                <span className="block break-words font-medium text-[var(--tblr-text)]">{a.designation}</span>
                {estClause(a) && a.description && (
                  <span className="block text-[0.6875rem] text-[var(--tblr-muted)] line-clamp-2">{a.description}</span>
                )}
                <span className="flex flex-wrap items-center gap-2 text-[0.6875rem] text-[var(--tblr-muted)]">
                  {!estClause(a) && <span>{a.unite}</span>}
                  {!estClause(a) && <span className="font-mono text-[var(--tblr-text)]">{formatCurrency(Number(a.prix_unitaire) || 0)}</span>}
                  {a.dtu_code && <span className="truncate">{a.dtu_code}</span>}
                  {/* Sans date, impossible de juger la fraîcheur d'un prix. */}
                  {a.date_prix && <span>{new Date(a.date_prix).getFullYear()}</span>}
                  {!!a.usage_count && <span>· {a.usage_count}×</span>}
                </span>
              </span>
              </label>
              <button type="button" aria-label={t('library_favorite_label', { name: a.designation })} aria-pressed={a.favori} onClick={() => void basculerFavori(a)}
                      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded shrink-0 text-[var(--tblr-muted)] focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)]">
                {a.favori ? <IconStarFilled size={16} aria-hidden="true" /> : <IconStar size={16} aria-hidden="true" />}
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="p-2 border-t border-zinc-200 dark:border-zinc-700">
        <button
          onClick={inserer}
          disabled={!selection.length || !canInsert || chargement} aria-disabled={inserting || !selection.length || !canInsert || chargement}
          title={canInsert ? undefined : (hintCible ?? 'Sélectionnez d’abord une cible')}
          className="btn btn-primary min-h-11 w-full flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs rounded disabled:opacity-40"
        >
          <IconPlus size={13} />
          {inserting ? t('library_inserting') : t('library_insert_count', { count: selection.length })}
        </button>
      </div>
      </div>
      {dialogAssocies}
    </div>
  );
};
