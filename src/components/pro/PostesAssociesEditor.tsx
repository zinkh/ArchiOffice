// Saisie des postes associés d'un article de la bibliothèque (fiche de la page Bibliothèque d'ouvrages).
// Appelé par `pages/Specifications.tsx`. Les associés sont proposés à l'insertion (`PriceLibraryPanel`).
import React, { useEffect, useState, useRef, useId } from 'react';
import { useTranslation } from 'react-i18next';
import { IconX } from '@tabler/icons-react';
import { apiFetch } from '../../lib/api';
import { MAX_ASSOCIES, type PosteAssocie } from '../../lib/postesAssocies';
import type { ArticleBibliotheque } from '../../types/library';

interface Props {
  /** L'article édité : il ne peut pas être son propre associé. */
  articleId?: string;
  value: PosteAssocie[];
  onChange: (valeur: PosteAssocie[]) => void;
}

export const PostesAssociesEditor: React.FC<Props> = ({ articleId, value, onChange }) => {
  const { t } = useTranslation();
  const headingId = useId();
  const hintId = useId();
  const searchId = useId();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const restoreFocus = useRef(false);
  const [noms, setNoms] = useState<Record<string, string>>({});
  const [q, setQ] = useState('');
  const [resultats, setResultats] = useState<ArticleBibliotheque[]>([]);
  const [status, setStatus] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  useEffect(() => {
    if (restoreFocus.current) {
      restoreFocus.current = false;
      (inputRef.current ?? headingRef.current)?.focus();
    }
  }, [value]);

  const cle = value.map(v => v.articleId).join(',');
  useEffect(() => {
    if (!cle) return;
    let actif = true;
    apiFetch<ArticleBibliotheque[]>(`/api/price-library?ids=${cle}&limit=200`)
      .then(l => { if (actif) setNoms(Object.fromEntries(l.map(a => [a.id, a.designation]))); })
      .catch(() => {});
    return () => { actif = false; };
  }, [cle]);

  useEffect(() => {
    if (q.trim().length < 2) { setResultats([]); setStatus('idle'); return; }
    setStatus('loading');
    let actif = true;
    const t = setTimeout(() => {
      apiFetch<ArticleBibliotheque[]>(`/api/price-library?dossier=ouvrages&limit=8&q=${encodeURIComponent(q.trim())}`)
        .then(l => { if (actif) { setResultats(l.filter(a => a.id !== articleId && !value.some(v => v.articleId === a.id))); setStatus('ready'); } })
        .catch(() => { if (actif) { setResultats([]); setStatus('error'); } });
    }, 250);
    return () => { actif = false; clearTimeout(t); };
  }, [q, articleId, value]);

  const ajouter = (a: ArticleBibliotheque) => {
    if (value.length >= MAX_ASSOCIES || a.id === articleId || value.some(v => v.articleId === a.id)) return;
    restoreFocus.current = true;
    setNoms(n => ({ ...n, [a.id]: a.designation }));
    onChange([...value, { articleId: a.id }]);
    setQ('');
    setResultats([]);
  };

  const enlever = (id: string) => {
    restoreFocus.current = true;
    onChange(value.filter(x => x.articleId !== id));
  };

  return (
    <section aria-labelledby={headingId} className="text-sm min-w-0">
      <h4 id={headingId} ref={headingRef} tabIndex={-1} className="block mb-1 font-medium text-[var(--tblr-text)]">{t('library_associated_title')}</h4>
      <p id={hintId} className="mb-2 text-xs text-[var(--tblr-muted)]">{t('library_associated_hint')}</p>
      <ul aria-label={t('library_associated_selected')} className="mb-2 flex flex-wrap gap-1.5">
        {value.map(v => (
          <li key={v.articleId} className="inline-flex max-w-full items-center gap-1 rounded border border-[var(--tblr-border)] bg-[var(--tblr-surface-2)] px-2 text-xs">
            <span className="min-w-0 break-words text-[var(--tblr-text)]">{noms[v.articleId] ?? t('library_associated_missing')}</span>
            <button type="button" aria-label={t('library_associated_remove', { name: noms[v.articleId] ?? t('library_associated_missing') })}
                    onClick={() => enlever(v.articleId)}
                    className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded text-[var(--tblr-muted)] focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)]"><IconX size={16} aria-hidden="true" /></button>
          </li>
        ))}
      </ul>
      {value.length < MAX_ASSOCIES ? (
        <>
          <label htmlFor={searchId} className="block mb-1 text-xs text-[var(--tblr-text)]">{t('library_associated_search')}</label>
          <input id={searchId} ref={inputRef} value={q} aria-describedby={hintId}
                 onChange={e => { setResultats([]); setQ(e.target.value); setStatus(e.target.value.trim().length >= 2 ? 'loading' : 'idle'); }}
                 placeholder={t('library_associated_search')}
                 className="w-full min-h-11 px-3 py-2 rounded-lg text-sm outline-none border border-[var(--tblr-border)] bg-[var(--tblr-surface)] text-[var(--tblr-text)] focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)]" />
          <p role="status" className="text-xs text-[var(--tblr-muted)] mt-1">
            {status === 'loading' ? t('library_associated_loading') : status === 'error' ? t('library_error_load') : status === 'ready' ? t('library_associated_results', { count: resultats.length }) : t('library_associated_minimum')}
          </p>
          {resultats.length > 0 && (
            <ul aria-label={t('library_associated_candidates')} className="mt-1 max-h-60 overflow-y-auto rounded border border-[var(--tblr-border)] bg-[var(--tblr-surface)]">
              {resultats.map(a => (
                <li key={a.id}>
                  <button type="button" onClick={() => ajouter(a)}
                          className="w-full min-h-11 px-3 py-2 text-left text-xs break-words text-[var(--tblr-text)] hover:bg-[var(--tblr-surface-2)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--tblr-primary)]">{a.designation}</button>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : <p role="status" className="text-xs text-[var(--tblr-muted)]">{t('library_associated_limit', { count: MAX_ASSOCIES })}</p>}
    </section>
  );
};
