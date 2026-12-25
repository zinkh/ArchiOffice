// Catalogue d'inspirations du cabinet : les références de toutes les affaires, celles ajoutées sans affaire, et,
// si la personne le souhaite, les références publiques des autres cabinets.
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence } from 'motion/react';
import { useImageDrop } from '../hooks/useImageDrop';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useToastWithUndo } from '../hooks/useToastWithUndo';
import { matchesSearch } from '../lib/inspirationMasonry';
import { categoryKey, originOf, sharedNotOwned, similarImages, uniqueImages } from '../lib/inspirationProposals';
import { countTags, tagKey } from '../lib/inspirationTags';
import type { InspirationItem } from '../types';
import { BottomSheet } from '../components/ui/BottomSheet';
import { Switch } from '../components/ui/Switch';
import { Toast } from '../components/ui/Toast';
import { InspirationDetail } from '../components/inspiration/InspirationDetail';
import { AddMenu, LinkDialog } from '../components/inspiration/InspirationDialogs';
import { InspirationMasonry } from '../components/inspiration/InspirationMasonry';
import {
  BusyBadge, DropHint, EmptyState, ErrorBanner, FilterChips, LoadError, LoadingState, SearchField,
} from '../components/inspiration/InspirationParts';
import { ProjectChecklist } from '../components/inspiration/InspirationPicker';
import type { PinActions } from '../components/inspiration/InspirationPin';
import { useInspirationCatalogue, type CatalogueProject } from '../components/inspiration/useInspirationCatalogue';
import { useInspirationPublic } from '../components/inspiration/useInspirationPublic';
import { useInspirationNavigation } from '../components/inspiration/useInspirationNavigation';

const ALL = 'ALL';
const NO_PROJECT = 'NONE';
const MAX_CATEGORIES = 10;

export default function InspirationCatalogue() {
  const { t } = useTranslation();
  const data = useInspirationCatalogue();
  const others = useInspirationPublic();
  const { rootRef, view, previous, open, back } = useInspirationNavigation();
  const { toast, showToast } = useToastWithUndo();
  const touch = useMediaQuery('(hover: none)');
  const [category, setCategory] = useState(ALL);
  const [project, setProject] = useState(ALL);
  const [tag, setTag] = useState(ALL);
  const [query, setQuery] = useState('');
  const [linkOpen, setLinkOpen] = useState(false);
  const [pickerItem, setPickerItem] = useState<InspirationItem | null>(null);

  const { items, projects, projectById } = data;
  const own = useMemo(() => uniqueImages(items), [items]);
  const shared = useMemo(() => uniqueImages(sharedNotOwned(others.data?.items ?? [], items)), [others.data, items]);
  const images = useMemo(() => [...own, ...shared], [own, shared]);
  const ownersByOrigin = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const item of items) {
      if (item.project_id) map.set(originOf(item), new Set([...(map.get(originOf(item)) ?? []), item.project_id]));
    }
    return map;
  }, [items]);
  const ownersOf = (item: InspirationItem): ReadonlySet<string> => ownersByOrigin.get(originOf(item)) ?? new Set();

  // Les catégories les plus fournies ; « Façade » et « façades » n'en font qu'une.
  const categories = useMemo(() => {
    const byKey = new Map<string, { id: string; label: string; count: number }>();
    for (const item of images) {
      const id = categoryKey(item);
      if (id) byKey.set(id, { id, label: byKey.get(id)?.label ?? item.category.trim(), count: (byKey.get(id)?.count ?? 0) + 1 });
    }
    return [...byKey.values()].sort((a, b) => b.count - a.count).slice(0, MAX_CATEGORIES);
  }, [images]);

  const tags = useMemo(() => countTags(images), [images]);

  const projectNames = (item: InspirationItem) => {
    if (item.shared && !ownersOf(item).size) return [t('inspiration_shared_by_other')];
    const names = [...ownersOf(item)].map(id => projectById.get(id)?.name ?? t('inspiration_other_project'));
    return names.length ? names : [t('inspiration_no_project_label')];
  };

  const shown = images.filter(item =>
    (category === ALL || categoryKey(item) === category)
    && (tag === ALL || (item.tags ?? []).some(own => tagKey(own) === tag))
    && (project === ALL || (project === NO_PROJECT ? !item.shared && !ownersOf(item).size : ownersOf(item).has(project)))
    && (matchesSearch(item, query) || projectNames(item).some(name => matchesSearch({ ...item, title: name }, query))));

  const addTo = async (item: InspirationItem, chosen: CatalogueProject) => {
    if (await data.copyToProject(item, chosen)) showToast(t('inspiration_added_to_project', { project: chosen.name }));
  };
  const submitLink = async (url: string) => { if (await data.addUrl(url)) setLinkOpen(false); };
  const addFiles = (files: File[]) => void data.addFiles(files);
  const { isOver, dropProps } = useImageDrop(addFiles, data.status === 'ready' && view.kind === 'home' && !linkOpen);

  if (data.status === 'loading') return <LoadingState />;
  if (data.status === 'error') return <LoadError message={data.error} onRetry={() => void data.reload()} />;

  const picker = (item: InspirationItem) => <ProjectChecklist owners={ownersOf(item)} onPick={chosen => void addTo(item, chosen)} />;
  const actions: PinActions = {
    touch,
    openPickerId: pickerItem?.id ?? null,
    onPicker: setPickerItem,
    onOpen: item => { setPickerItem(null); open({ kind: 'item', id: item.id }); },
    metaOf: item => [projectNames(item).join(', '), categoryKey(item) && item.category, !item.shared && item.visibility === 'public' && t('inspiration_public')].filter(Boolean).join(' · '),
    isKept: item => ownersOf(item).size > 0,
    trigger: { label: t('inspiration_add_to_project'), describedAs: t('inspiration_add_to_project') },
    pickerTitle: t('inspiration_add_to_project'),
    renderPicker: picker,
    primary: null,
  };
  const opened = view.kind === 'item' ? [...items, ...(others.data?.items ?? [])].find(item => item.id === view.id) : undefined;
  const similar = opened ? similarImages(opened, images) : [];

  return (
    <div ref={rootRef} {...dropProps} className="relative min-h-[70vh] scroll-mt-4">
      <DropHint visible={isOver} />
      {!linkOpen && <ErrorBanner message={data.error} onClose={() => data.setError(null)} />}
      <ErrorBanner message={others.error} onClose={() => others.setError(null)} />
      {opened ? (
        <>
          <InspirationDetail
            key={opened.id}
            item={opened} projectLabel={opened.shared ? undefined : projectNames(opened).join(', ')} busy={data.busy}
            backLabel={t(previous.kind === 'item' ? 'inspiration_back_item' : 'inspiration_back_catalogue')} onBack={back}
            categories={categories.map(c => c.label)}
            onUpdate={opened.shared ? undefined : patch => data.updateItem(opened, patch)}
            onDelete={opened.shared ? undefined : async () => { if (await data.deleteItem(opened)) back(); }}
            pickerTitle={t('inspiration_add_to_project')} picker={picker(opened)}
          />
          {similar.length > 0 && (
            <section>
              <h2 className="mb-4 text-base font-bold text-[var(--tblr-text)]">{t('inspiration_similar_catalogue')}</h2>
              <InspirationMasonry items={similar} actions={actions} />
            </section>
          )}
        </>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-[1_1_10rem]">
              <h1 className="m-0 text-xl font-bold text-[var(--tblr-text)]">{t('inspiration_catalogue_title')}</h1>
              <p className="mt-0.5 text-sm text-[var(--tblr-muted)]">{t('inspiration_catalogue_count', { count: own.length })}</p>
            </div>
            <SearchField value={query} onChange={setQuery} />
            <AddMenu busy={data.busy} onFiles={addFiles} onLink={() => { data.setError(null); setLinkOpen(true); }} />
          </div>
          <div className="mb-5 flex flex-wrap items-center gap-x-5 gap-y-3">
            {categories.length > 0 && (
              <FilterChips label={t('inspiration_category_filter')} options={[{ id: ALL, label: t('inspiration_all') }, ...categories]} active={category} onChange={setCategory} />
            )}
            {tags.length > 0 && (
              <label className="flex min-w-0 items-center gap-2 text-[0.8125rem] text-[var(--tblr-muted)] sm:ml-auto">
                {t('inspiration_tag')}
                <select value={tag} onChange={e => setTag(e.target.value)} className="tblr-input min-h-9 min-w-0 max-w-60">
                  <option value={ALL}>{t('inspiration_all_tags')}</option>
                  {tags.map(({ tag: name, count }) => <option key={tagKey(name)} value={tagKey(name)}>{name} ({count})</option>)}
                </select>
              </label>
            )}
            <label className={`flex min-w-0 items-center gap-2 text-[0.8125rem] text-[var(--tblr-muted)] ${tags.length ? '' : 'sm:ml-auto'}`}>
              {t('inspiration_project')}
              <select value={project} onChange={e => setProject(e.target.value)} className="tblr-input min-h-9 min-w-0 max-w-60">
                <option value={ALL}>{t('inspiration_all_projects')}</option>
                {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                <option value={NO_PROJECT}>{t('inspiration_no_project_label')}</option>
              </select>
            </label>
          </div>
          {others.data && (
            <Switch
              className="mb-4" checked={others.data.enabled} disabled={others.busy} onChange={enabled => void others.setEnabled(enabled)}
              label={t('inspiration_show_public')}
              hint={!others.data.enabled ? undefined
                : others.data.truncated ? t('inspiration_public_truncated')
                : t(shared.length ? 'inspiration_public_count' : 'inspiration_public_none', { count: shared.length })}
            />
          )}
          {data.truncated && <p className="mb-4 text-xs text-[var(--tblr-muted)]">{t('inspiration_catalogue_truncated')}</p>}
          {shown.length
            ? <InspirationMasonry items={shown} actions={actions} />
            : <EmptyState title={t(images.length ? 'inspiration_no_match' : 'inspiration_catalogue_empty')} hint={images.length ? undefined : t('inspiration_catalogue_empty_hint')} />}
        </>
      )}

      <BottomSheet open={touch && !!pickerItem} onClose={() => setPickerItem(null)} title={t('inspiration_add_to_project')}>
        {pickerItem && picker(pickerItem)}
      </BottomSheet>
      <AnimatePresence>
        {linkOpen && <LinkDialog key="link" busy={data.busy} error={data.error} onClose={() => setLinkOpen(false)} onSubmit={url => void submitLink(url)} />}
      </AnimatePresence>
      <BusyBadge busy={data.busy} />
      <Toast toast={toast} />
    </div>
  );
}
