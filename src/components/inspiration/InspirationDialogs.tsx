import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { IconChevronDown, IconLink, IconPlus, IconUpload } from '@tabler/icons-react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { safeHttpUrl } from '../../lib/inspirationMasonry';
import { ModalShell } from '../ui/ModalShell';
import type { InspirationPhase } from '../../types';
import { INSPIRATION_PHASES } from './InspirationDetail';

/** Largeur du menu « Ajouter » (`w-56`) et sa marge, en pixels. */
const MENU_WIDTH = 240;

/** « Ajouter » : des images de l'appareil, ou l'adresse d'une image ou d'une page. */
export function AddMenu({ busy, onFiles, onLink }: { busy: boolean; onFiles: (files: File[]) => void; onLink: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [alignLeft, setAlignLeft] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useEscapeKey(open, () => setOpen(false));
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);
  const toggle = () => {
    // Bouton trop près du bord gauche (téléphone) : le menu s'ouvre vers la droite.
    setAlignLeft((rootRef.current?.getBoundingClientRect().right ?? MENU_WIDTH) < MENU_WIDTH);
    setOpen(v => !v);
  };
  const row = 'press flex min-h-11 w-full items-center gap-2.5 rounded px-2.5 text-left text-sm font-medium text-[var(--tblr-text)] hover:bg-[var(--tblr-surface-2)]';

  return (
    <div ref={rootRef} className="relative">
      <input
        ref={fileRef} type="file" accept="image/*" multiple className="hidden" aria-hidden tabIndex={-1}
        onChange={e => { onFiles(Array.from(e.target.files ?? [])); e.target.value = ''; }}
      />
      <button type="button" disabled={busy} aria-expanded={open} onClick={toggle} className="btn btn-primary min-h-9">
        <IconPlus size={16} aria-hidden /> {t('inspiration_add')} <IconChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div className={`absolute top-full z-30 mt-1 w-56 rounded-lg p-1.5 ${alignLeft ? 'left-0' : 'right-0'}`} style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: '0 4px 16px rgba(0,0,0,.12)' }}>
          <button type="button" className={row} onClick={() => { setOpen(false); fileRef.current?.click(); }}><IconUpload size={16} aria-hidden /> {t('inspiration_add_photos')}</button>
          <button type="button" className={row} onClick={() => { setOpen(false); onLink(); }}><IconLink size={16} aria-hidden /> {t('inspiration_add_url')}</button>
        </div>
      )}
    </div>
  );
}

interface DialogProps<T extends unknown[]> {
  busy: boolean;
  /** Message d'échec à montrer dans la fenêtre : derrière son voile, il passerait inaperçu. */
  error: string | null;
  onClose: () => void;
  onSubmit: (...args: T) => void;
}

function DialogFooter({ formId, busy, disabled, label, onClose }: { formId: string; busy: boolean; disabled: boolean; label: string; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex justify-end gap-2">
      <button type="button" onClick={onClose} disabled={busy} className="btn btn-secondary">{t('projectdetail_dialog_cancel')}</button>
      <button type="submit" form={formId} disabled={busy || disabled} className="btn btn-primary">{label}</button>
    </div>
  );
}

const FIELD_LABEL = 'text-xs font-semibold text-[var(--tblr-muted)]';

export function LinkDialog({ busy, error, onClose, onSubmit }: DialogProps<[url: string]>) {
  const { t } = useTranslation();
  const formId = useId();
  const [url, setUrl] = useState('');
  const [invalid, setInvalid] = useState(false);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (safeHttpUrl(url)) onSubmit(url);
    else setInvalid(true);
  };
  const message = invalid ? t('inspiration_url_invalid') : error;
  return (
    <ModalShell size="md" title={t('inspiration_add_url')} onClose={onClose} busy={busy}
      footer={<DialogFooter formId={formId} busy={busy} disabled={!url.trim()} label={t('inspiration_add')} onClose={onClose} />}>
      <form id={formId} onSubmit={submit} noValidate className="flex flex-col gap-1.5 p-4">
        <label htmlFor={formId + '-url'} className={FIELD_LABEL}>{t('inspiration_url_label')}</label>
        <input id={formId + '-url'} type="url" autoFocus value={url} placeholder="https://" aria-invalid={invalid}
          onChange={e => { setUrl(e.target.value); setInvalid(false); }} className="tblr-input" />
        {message && <p role="alert" className="text-xs text-[var(--tblr-danger)]">{message}</p>}
      </form>
    </ModalShell>
  );
}

export function BoardDialog({ busy, error, onClose, onSubmit }: DialogProps<[title: string, phase: InspirationPhase]>) {
  const { t } = useTranslation();
  const formId = useId();
  const [title, setTitle] = useState('');
  const [phase, setPhase] = useState<InspirationPhase>('ESQ');
  return (
    <ModalShell size="md" title={t('inspiration_new_board')} onClose={onClose} busy={busy}
      footer={<DialogFooter formId={formId} busy={busy} disabled={!title.trim()} label={t('inspiration_create')} onClose={onClose} />}>
      <form id={formId} onSubmit={e => { e.preventDefault(); if (title.trim()) onSubmit(title.trim(), phase); }} className="flex flex-col gap-3 p-4">
        <label className="flex flex-col gap-1.5"><span className={FIELD_LABEL}>{t('inspiration_board_name')}</span>
          <input autoFocus value={title} maxLength={200} onChange={e => setTitle(e.target.value)} placeholder={t('inspiration_board_name_placeholder')} className="tblr-input" />
        </label>
        <label className="flex flex-col gap-1.5"><span className={FIELD_LABEL}>{t('inspiration_phase')}</span>
          <select value={phase} onChange={e => setPhase(e.target.value as InspirationPhase)} className="tblr-input">
            {INSPIRATION_PHASES.map(p => <option key={p} value={p}>{p}</option>)}
          </select>
        </label>
        {error && <p role="alert" className="text-xs text-[var(--tblr-danger)]">{error}</p>}
      </form>
    </ModalShell>
  );
}
