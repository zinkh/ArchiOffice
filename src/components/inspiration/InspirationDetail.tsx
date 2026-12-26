import { useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { IconArrowLeft, IconExternalLink, IconPencil, IconTrash } from '@tabler/icons-react';
import { itemTitle, safeHttpUrl, sourceHost } from '../../lib/inspirationMasonry';
import { parseTags } from '../../lib/inspirationTags';
import { openSignedUrl } from '../../lib/signedStorageUrl';
import { Switch } from '../ui/Switch';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import type { InspirationItem, InspirationPhase } from '../../types';
import { InspirationMedia } from './InspirationMedia';
import type { ItemPatch } from './inspirationRequests';

export const INSPIRATION_PHASES: InspirationPhase[] = ['ESQ', 'APS', 'APD', 'PRO'];

interface InspirationDetailProps {
  item: InspirationItem;
  /** Absent pour la référence publique d'un autre cabinet : son affaire n'est pas communiquée. */
  projectLabel?: string;
  backLabel: string;
  onBack: () => void;
  categories: string[];
  /** Absents pour une référence d'une autre affaire, tant qu'elle n'est pas reprise. */
  onUpdate?: (patch: ItemPatch) => Promise<boolean>;
  onDelete?: () => Promise<void>;
  busy: boolean;
  pickerTitle: string;
  picker: ReactNode;
}

const LABEL = 'text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--tblr-muted)]';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className={LABEL}>{label}</dt>
      <dd className="mt-1 break-words text-sm font-medium text-[var(--tblr-text)]">{children}</dd>
    </div>
  );
}

export function InspirationDetail({
  item, projectLabel, backLabel, onBack, categories, onUpdate, onDelete, busy, pickerTitle, picker,
}: InspirationDetailProps) {
  const { t } = useTranslation();
  const { confirm, dialog } = useConfirmDialog();
  const [editing, setEditing] = useState(false);
  const title = itemTitle(item, t('inspiration_untitled'));
  const source = safeHttpUrl(item.source_url);

  const [savingVisibility, setSavingVisibility] = useState(false);
  const setPublic = async (isPublic: boolean) => {
    setSavingVisibility(true);
    await onUpdate?.({ visibility: isPublic ? 'public' : 'private' });
    setSavingVisibility(false);
  };

  const remove = async () => {
    const accepted = await confirm({
      title: t('inspiration_delete_title'),
      message: t('inspiration_delete_message', { title }),
      confirmLabel: t('inspiration_delete'),
      cancelLabel: t('projectdetail_dialog_cancel'),
      tone: 'danger',
    });
    if (accepted) await onDelete?.();
  };

  return (
    <div>
      <button type="button" onClick={onBack} className="btn btn-ghost -ml-3 mb-3 min-h-11">
        <IconArrowLeft size={18} aria-hidden /> {backLabel}
      </button>
      <article className="inspiration-sheet mx-auto mb-8 grid max-w-[66rem] md:grid-cols-2" style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)' }}>
        <div className="flex min-h-56 items-center justify-center" style={{ background: 'var(--tblr-surface-2)' }}>
          <InspirationMedia key={item.id} item={item} alt={title} className="max-h-[38rem] w-full object-contain" />
        </div>
        <div className="flex min-w-0 flex-col gap-5 p-5 sm:p-6">
          {!editing && (
            <div className="-ml-3 flex flex-wrap gap-1">
              {onUpdate && <button type="button" onClick={() => setEditing(true)} className="btn btn-ghost"><IconPencil size={16} aria-hidden /> {t('inspiration_edit')}</button>}
              {item.file_url && (
                <button type="button" onClick={() => void openSignedUrl(item.file_url!)} className="btn btn-ghost">
                  <IconExternalLink size={16} aria-hidden /> {t('inspiration_open_original')}
                </button>
              )}
              {onDelete && <button type="button" onClick={() => void remove()} disabled={busy} className="btn btn-ghost"><IconTrash size={16} aria-hidden /> {t('inspiration_delete')}</button>}
            </div>
          )}
          {editing && onUpdate ? (
            <DetailForm item={item} categories={categories} onCancel={() => setEditing(false)} onSave={async patch => { if (await onUpdate(patch)) setEditing(false); }} />
          ) : (
            <>
              <div>
                <h2 className="break-words text-2xl font-bold leading-tight text-[var(--tblr-text)]">{title}</h2>
                {item.caption && <p className="mt-2 whitespace-pre-line break-words text-sm text-[var(--tblr-muted)]">{item.caption}</p>}
              </div>
              <dl className="flex flex-wrap gap-x-8 gap-y-3">
                <Fact label={t('inspiration_phase')}>{item.phase}</Fact>
                {item.category && <Fact label={t('inspiration_category')}><span className="first-letter:uppercase inline-block">{item.category}</span></Fact>}
                {!!item.tags?.length && <Fact label={t('inspiration_tags')}>{item.tags.join(', ')}</Fact>}
                <Fact label={t('inspiration_source')}>
                  {source
                    ? <a href={source} target="_blank" rel="noopener noreferrer" className="underline underline-offset-2">{sourceHost(source)}</a>
                    : t('inspiration_source_file')}
                </Fact>
                {projectLabel && <Fact label={t('inspiration_project')}>{projectLabel}</Fact>}
                {item.shared && <Fact label={t('inspiration_visibility')}>{t('inspiration_shared_by_other')}</Fact>}
              </dl>
              {onUpdate && item.visibility && (
                <Switch
                  checked={item.visibility === 'public'} disabled={savingVisibility} onChange={isPublic => void setPublic(isPublic)}
                  label={t('inspiration_make_public')} hint={t(item.visibility === 'public' ? 'inspiration_public_hint' : 'inspiration_private_hint')}
                />
              )}
            </>
          )}
          <section aria-label={pickerTitle}>
            <h3 className={`${LABEL} mb-1.5`}>{pickerTitle}</h3>
            <div className="-mx-2 max-h-80 overflow-y-auto px-0.5">{picker}</div>
          </section>
        </div>
      </article>
      {dialog}
    </div>
  );
}

function DetailForm({ item, categories, onSave, onCancel }: {
  item: InspirationItem; categories: string[]; onSave: (patch: ItemPatch) => Promise<void>; onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [form, setForm] = useState({
    title: item.title ?? '', caption: item.caption ?? '', phase: item.phase, category: item.category ?? '',
    source_url: item.source_url ?? '', tags: (item.tags ?? []).join(', '),
  });
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm(prev => ({ ...prev, ...patch }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const link = form.source_url.trim();
    await onSave({
      title: form.title.trim(), caption: form.caption.trim(), phase: form.phase, category: form.category.trim(),
      ...(item.tags ? { tags: parseTags(form.tags) } : {}),
      ...(link !== (item.source_url ?? '') ? { source_url: link || null } : {}),
    });
    setSaving(false);
  };
  const phases = INSPIRATION_PHASES.includes(form.phase) ? INSPIRATION_PHASES : [...INSPIRATION_PHASES, form.phase];

  return (
    <form onSubmit={e => void submit(e)} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1"><span className={LABEL}>{t('inspiration_item_title')}</span>
        <input autoFocus value={form.title} maxLength={240} onChange={e => set({ title: e.target.value })} className="tblr-input" />
      </label>
      <label className="flex flex-col gap-1"><span className={LABEL}>{t('inspiration_caption')}</span>
        <textarea rows={3} value={form.caption} maxLength={4000} onChange={e => set({ caption: e.target.value })} className="tblr-input" />
      </label>
      <label className="flex flex-col gap-1"><span className={LABEL}>{t('inspiration_link')}</span>
        <input type="url" value={form.source_url} maxLength={3000} required={!item.file_url} placeholder="https://" onChange={e => set({ source_url: e.target.value })} className="tblr-input" />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1"><span className={LABEL}>{t('inspiration_phase')}</span>
          <select value={form.phase} onChange={e => set({ phase: e.target.value as InspirationPhase })} className="tblr-input">
            {phases.map(phase => <option key={phase} value={phase}>{phase}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1"><span className={LABEL}>{t('inspiration_category')}</span>
          <input list="inspiration-categories" value={form.category} maxLength={80} onChange={e => set({ category: e.target.value })} className="tblr-input" />
          <datalist id="inspiration-categories">{categories.map(category => <option key={category} value={category} />)}</datalist>
        </label>
      </div>
      <p className="text-xs text-[var(--tblr-muted)]">{t('inspiration_category_hint')}</p>
      {item.tags && (
        <label className="flex flex-col gap-1"><span className={LABEL}>{t('inspiration_tags')}</span>
          <input value={form.tags} maxLength={900} placeholder={t('inspiration_tags_placeholder')} onChange={e => set({ tags: e.target.value })} className="tblr-input" />
        </label>
      )}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onCancel} disabled={saving} className="btn btn-secondary">{t('projectdetail_dialog_cancel')}</button>
        <button type="submit" disabled={saving} className="btn btn-primary">{t('inspiration_save')}</button>
      </div>
    </form>
  );
}
