// Ouvrages exécutés relevés dans les DOE : l'IA les propose, la personne les relit un à un, puis les valide
// seuls, les lie à un article de la bibliothèque ou en crée un. Rien n'entre dans la bibliothèque sans ce geste.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconCheck, IconLink, IconPlus, IconX } from '@tabler/icons-react';
import type { DoeOuvragesApi, OuvrageVue } from '../../hooks/useDoeOuvrages';
import { CHAMP_DOE } from './DoeDialogs';
import { TOUCH_TARGET } from '../chantier/fields';
import { cn } from '../../lib/utils';

export function DoeOuvragesPanel({ api, notify }: { api: DoeOuvragesApi; notify: (message: string, type?: 'success' | 'error') => void }) {
  const { t } = useTranslation();
  const [occupe, setOccupe] = useState<string | null>(null);
  if (!api.disponible || api.ouvrages.length === 0) return null;

  const proposes = api.ouvrages.filter(o => o.statut === 'propose');
  const valides = api.ouvrages.filter(o => o.statut === 'valide');

  const agir = async (id: string, action: () => Promise<unknown>, message: string) => {
    setOccupe(id);
    try { await action(); notify(message); } catch (e: any) { notify(e?.message || t('doe_error_generic'), 'error'); } finally { setOccupe(null); }
  };

  return (
    <div className="px-4 sm:px-6 py-4 border-t border-[var(--tblr-border)] space-y-3">
      <div>
        <h3 className="text-sm font-bold uppercase tracking-wider">{t('doe_ouvrages_title')}</h3>
        <p className="text-xs text-[var(--tblr-muted)]">{t('doe_ouvrages_hint')}</p>
      </div>

      {proposes.length > 0 && (
        <ul className="space-y-2" aria-label={t('doe_ouvrages_proposed')}>
          {proposes.map(o => (
            <LigneOuvrage key={o.id} ouvrage={o} occupe={occupe === o.id}
              onModifier={maj => agir(o.id, () => api.modifier(o.id, maj), t('doe_ouvrage_saved'))}
              onValider={(mode, articleId) => agir(o.id, () => api.valider(o.id, mode, articleId), t('doe_ouvrage_validated'))}
              onRejeter={() => agir(o.id, () => api.rejeter(o.id), t('doe_ouvrage_rejected'))} />
          ))}
        </ul>
      )}

      {valides.length > 0 && (
        <details>
          <summary className="text-xs font-semibold cursor-pointer">{t('doe_ouvrages_validated', { count: valides.length })}</summary>
          <ul className="mt-2 space-y-1 text-sm">
            {valides.map(o => (
              <li key={o.id} className="flex flex-wrap gap-x-2">
                <span className="font-medium">{o.designation}</span>
                <span className="text-xs text-[var(--tblr-muted)]">
                  {[o.entreprise_nom, o.article_designation ? `${t('doe_ouvrage_linked')} : ${o.article_designation}` : null].filter(Boolean).join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

function LigneOuvrage({ ouvrage: o, occupe, onModifier, onValider, onRejeter }: {
  ouvrage: OuvrageVue;
  occupe: boolean;
  onModifier: (maj: { designation?: string; unite?: string; quantite?: number | null }) => void;
  onValider: (mode: 'seul' | 'lier' | 'creer', articleId?: string) => void;
  onRejeter: () => void;
}) {
  const { t } = useTranslation();
  const [designation, setDesignation] = useState(o.designation);
  const [unite, setUnite] = useState(o.unite ?? '');
  const [quantite, setQuantite] = useState(o.quantite != null ? String(o.quantite) : '');
  const details = [o.marque, o.reference, o.localisation, o.garantie ? `${t('doe_ouvrage_warranty')} ${o.garantie}` : null, o.source_page ? `p. ${o.source_page}` : null].filter(Boolean).join(' · ');

  return (
    <li className="rounded-lg border border-[var(--tblr-border)] p-3 space-y-2" aria-busy={occupe}>
      <div className="flex flex-wrap items-center gap-2">
        <input className={cn(CHAMP_DOE, 'flex-1 basis-64 min-w-0', TOUCH_TARGET)} value={designation} disabled={occupe} aria-label={t('doe_composition_designation')}
          onChange={e => setDesignation(e.target.value)}
          onBlur={() => { if (designation.trim() && designation.trim() !== o.designation) onModifier({ designation: designation.trim() }); }} />
        <input className={cn(CHAMP_DOE, '!w-24', TOUCH_TARGET)} value={quantite} disabled={occupe} inputMode="decimal" placeholder={t('doe_ouvrage_quantity')} aria-label={t('doe_ouvrage_quantity')}
          onChange={e => setQuantite(e.target.value)}
          onBlur={() => { const q = parseFloat(quantite.replace(',', '.')); const v = Number.isFinite(q) && q > 0 ? q : null; if (v !== o.quantite) onModifier({ quantite: v }); }} />
        <input className={cn(CHAMP_DOE, '!w-20', TOUCH_TARGET)} value={unite} disabled={occupe} placeholder={t('doe_ouvrage_unit')} aria-label={t('doe_ouvrage_unit')}
          onChange={e => setUnite(e.target.value)}
          onBlur={() => { if (unite.trim() !== (o.unite ?? '')) onModifier({ unite: unite.trim() }); }} />
      </div>
      <p className="text-xs text-[var(--tblr-muted)]">{[o.entreprise_nom, details].filter(Boolean).join(' · ')}</p>
      {o.caracteristiques && <p className="text-xs">{o.caracteristiques}</p>}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={occupe} className="btn btn-sm inline-flex items-center gap-1" onClick={() => onValider('seul')}>
          <IconCheck size={14} aria-hidden />{t('doe_ouvrage_validate')}
        </button>
        <button type="button" disabled={occupe} className="btn btn-sm inline-flex items-center gap-1" onClick={() => onValider('creer')}>
          <IconPlus size={14} aria-hidden />{t('doe_ouvrage_create_article')}
        </button>
        {o.suggestions.map(s => (
          <button key={s.id} type="button" disabled={occupe} title={t('doe_ouvrage_link_hint')} className="btn btn-sm inline-flex items-center gap-1 max-w-full"
            onClick={() => onValider('lier', s.id)}>
            <IconLink size={14} aria-hidden /><span className="truncate">{t('doe_ouvrage_link_to', { name: s.designation })}</span>
          </button>
        ))}
        <button type="button" disabled={occupe} className="btn btn-sm inline-flex items-center gap-1 ml-auto" onClick={onRejeter}>
          <IconX size={14} aria-hidden />{t('doe_ouvrage_reject')}
        </button>
      </div>
    </li>
  );
}
