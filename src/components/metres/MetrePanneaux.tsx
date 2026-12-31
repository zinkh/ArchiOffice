// Colonnes de l'atelier de métré : les pages de plan à gauche, les postes et leurs totaux à droite.
import React from 'react';
import { useTranslation } from 'react-i18next';
import { IconAlertTriangle, IconFileTypePdf, IconPencil, IconPlus, IconTrash } from '@tabler/icons-react';
import { formatNombre } from './formatMetre';
import type { LotAffaire, PageMetre, PosteMesure } from '../../lib/metresApi';

const titre = 'text-[0.6875rem] font-semibold uppercase tracking-wide';
const ligne = 'flex items-start gap-2 border-b px-3 py-2';

function Entete({ libelle, action, onAction }: { libelle: string; action: string; onAction: () => void }) {
  return (
    <div className="flex items-center justify-between gap-2 border-b px-3 py-2" style={{ borderColor: 'var(--tblr-border)' }}>
      <h3 className={titre} style={{ color: 'var(--tblr-muted)' }}>{libelle}</h3>
      <button type="button" className="btn btn-ghost" onClick={onAction}><IconPlus size={16} aria-hidden />{action}</button>
    </div>
  );
}

export function PagesPanneau({ pages, active, onChoisir, onAjouter, onSupprimer, onReperages }: {
  pages: PageMetre[]; active: string | null; onChoisir: (id: string) => void; onAjouter: () => void; onSupprimer: (p: PageMetre) => void;
  /** Absent tant qu'aucune page ne porte de tracé. */
  onReperages?: () => void;
}) {
  const { t } = useTranslation();
  return (
    <section aria-label={t('metres_pages')}>
      <Entete libelle={t('metres_pages')} action={t('metres_ajouter')} onAction={onAjouter} />
      {pages.length === 0 && <p className="px-3 py-3 text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('metres_aucune_page')}</p>}
      <ul>
        {pages.map(p => (
          <li key={p.id} className={ligne} style={{ borderColor: 'var(--tblr-border)', background: p.id === active ? 'var(--tblr-primary-lt)' : undefined }}>
            <button type="button" className="min-w-0 flex-1 text-left" aria-current={p.id === active} onClick={() => onChoisir(p.id)}>
              <span className="block truncate text-sm font-medium">{p.nom}</span>
              <span className="block text-xs" style={{ color: p.metres_par_unite ? 'var(--tblr-muted)' : 'var(--tblr-warning)' }}>
                {t('metres_page_n', { n: p.page_number })} · {p.metres_par_unite ? t('metres_calee') : t('metres_non_calee')}
              </span>
            </button>
            <button type="button" className="btn btn-ghost p-1" aria-label={t('metres_retirer_page', { nom: p.nom })} onClick={() => onSupprimer(p)}>
              <IconTrash size={16} aria-hidden />
            </button>
          </li>
        ))}
      </ul>
      {onReperages && (
        <div className="p-3">
          <button type="button" className="btn btn-secondary w-full" onClick={onReperages}><IconFileTypePdf size={16} aria-hidden />{t('metres_reperages')}</button>
        </div>
      )}
    </section>
  );
}

export function PostesPanneau({ lots, usages, postes, pages, pageActive, actif, onChoisir, onAjouter, onModifier, onSupprimer }: {
  lots: LotAffaire[]; usages?: Record<string, string[]>; postes: PosteMesure[]; pages: PageMetre[]; pageActive: string | null; actif: string | null;
  onChoisir: (id: string) => void; onAjouter: () => void; onModifier: (p: PosteMesure) => void; onSupprimer: (p: PosteMesure) => void;
}) {
  const { t, i18n } = useTranslation();
  const nombre = (n: number) => formatNombre(n, i18n.language);
  const nomPage = (id: string) => pages.find(p => p.id === id)?.nom ?? id;
  const nomLot = (p: PosteMesure) => {
    const lot = lots.find(l => l.id === p.lot_id);
    return lot ? `${lot.lot_number} ${lot.lot_title}` : '';
  };
  // Postes rangés par lot, les postes sans lot en dernier ; aucun intertitre si aucun poste n'est rattaché.
  const tries = [...postes].sort((a, b) => Number(!nomLot(a)) - Number(!nomLot(b)) || nomLot(a).localeCompare(nomLot(b), 'fr', { numeric: true }) || a.numero - b.numero);
  const intertitres = tries.some(p => nomLot(p));
  return (
    <section aria-label={t('metres_postes')}>
      <Entete libelle={t('metres_postes')} action={t('metres_nouveau_poste')} onAction={onAjouter} />
      {postes.length === 0 && <p className="px-3 py-3 text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('metres_aucun_poste')}</p>}
      <ul>
        {tries.map((p, i) => (
          <React.Fragment key={p.id}>
          {intertitres && (i === 0 || nomLot(tries[i - 1]) !== nomLot(p)) && (
            <li className={`border-b px-3 py-1 ${titre}`} style={{ borderColor: 'var(--tblr-border)', color: 'var(--tblr-muted)' }}>{nomLot(p) || t('metres_sans_lot')}</li>
          )}
          <li className="border-b" style={{ borderColor: 'var(--tblr-border)', background: p.id === actif ? 'var(--tblr-primary-lt)' : undefined }}>
            <div className="flex items-start gap-2 px-3 py-2">
              <span aria-hidden className="mt-1 h-3 w-3 shrink-0 rounded" style={{ background: p.couleur }} />
              <button type="button" className="min-w-0 flex-1 text-left" aria-pressed={p.id === actif} onClick={() => onChoisir(p.id)}>
                <span className="block text-sm font-medium break-words">{p.repere} {p.nom}</span>
                <span className="block text-sm font-semibold tabular-nums" style={{ color: p.negatif ? 'var(--tblr-danger)' : undefined }}>
                  {nombre(p.total)} {p.unite}
                </span>
                {pageActive && p.parPage[pageActive] !== undefined && (
                  <span className="block text-xs tabular-nums" style={{ color: 'var(--tblr-muted)' }}>{t('metres_sur_cette_page')} : {nombre(p.parPage[pageActive])} {p.unite}</span>
                )}
              </button>
              <button type="button" className="btn btn-ghost p-1" aria-label={t('metres_modifier_poste', { nom: p.nom })} onClick={() => onModifier(p)}><IconPencil size={16} aria-hidden /></button>
              <button type="button" className="btn btn-ghost p-1" aria-label={t('metres_supprimer_poste', { nom: p.nom })} onClick={() => onSupprimer(p)}><IconTrash size={16} aria-hidden /></button>
            </div>
            {usages?.[p.id] && (
              <p className="px-3 pb-2 pl-8 text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('metres_poste_utilise', { articles: usages[p.id].join(', ') })}</p>
            )}
            {p.pagesSansEchelle.length > 0 && (
              <p className="flex items-start gap-1 px-3 pb-2 text-xs" style={{ color: 'var(--tblr-warning)' }}>
                <IconAlertTriangle size={14} aria-hidden />{t('metres_pages_sans_echelle', { pages: p.pagesSansEchelle.map(nomPage).join(', ') })}
              </p>
            )}
            {p.id === actif && Object.keys(p.parPage).length > 1 && (
              <ul className="px-3 pb-2 pl-8">
                {Object.entries(p.parPage).map(([id, v]) => (
                  <li key={id} className="flex justify-between gap-2 text-xs" style={{ color: 'var(--tblr-muted)' }}>
                    <span className="truncate">{nomPage(id)}</span><span className="tabular-nums">{nombre(v)}</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
          </React.Fragment>
        ))}
      </ul>
    </section>
  );
}
