// Tags d'une page de la « Base de données » : étiquettes sous le titre, ajout au clavier avec les tags déjà
// utilisés dans le cabinet en suggestion. Une virgule sépare plusieurs tags. Toucher un tag le cherche.
import { useId, useState } from 'react';
import { IconTag, IconX } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { MAX_TAGS, cleanTags, parseTags, tagKey } from '../../lib/inspirationTags';

interface KbPageTagsProps {
  tags: string[];
  /** Tags du cabinet, les plus utilisés d'abord. */
  known: string[];
  onChange: (tags: string[]) => void;
  onSearch: (tag: string) => void;
}

export function KbPageTags({ tags, known, onChange, onSearch }: KbPageTagsProps) {
  const { t } = useTranslation();
  const listId = useId();
  const [draft, setDraft] = useState('');

  const add = () => {
    const next = cleanTags([...tags, ...parseTags(draft)]);
    setDraft('');
    if (next.length !== tags.length) onChange(next);
  };
  const used = new Set(tags.map(tagKey));

  return (
    <section aria-label={t('kb_page_tags') as string} className="flex flex-wrap items-center gap-1.5 mb-6 px-1">
      <IconTag size={16} aria-hidden style={{ color: 'var(--tblr-muted)' }} />
      {tags.map(tag => (
        <span key={tagKey(tag)} className="kb-tag" data-color="gris">
          <button type="button" onClick={() => onSearch(tag)} aria-label={t('kb_page_tag_search', { tag }) as string} className="truncate hover:underline">{tag}</button>
          <button type="button" onClick={() => onChange(tags.filter(other => other !== tag))} aria-label={t('kb_page_tag_remove', { tag }) as string} className="ml-1 p-1 -mr-1 rounded">
            <IconX size={12} aria-hidden />
          </button>
        </span>
      ))}
      {tags.length < MAX_TAGS && (
        <input
          value={draft}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); add(); } }}
          onBlur={add}
          list={listId}
          enterKeyHint="done"
          placeholder={t('kb_page_tag_add') as string}
          aria-label={t('kb_page_tag_add') as string}
          className="w-36 min-h-8 rounded bg-transparent px-1.5 text-[0.8125rem] outline-none focus:bg-[var(--kb-wash)] placeholder:text-[var(--tblr-muted)]"
          style={{ color: 'var(--tblr-text)' }}
        />
      )}
      <datalist id={listId}>{known.filter(tag => !used.has(tagKey(tag))).map(tag => <option key={tag} value={tag} />)}</datalist>
    </section>
  );
}
