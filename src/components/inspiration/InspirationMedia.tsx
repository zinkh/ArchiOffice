import { useState, type SyntheticEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { IconLink, IconPhotoOff } from '@tabler/icons-react';
import { SignedImage } from '../SignedImage';
import { itemTitle, sourceHost } from '../../lib/inspirationMasonry';
import { cn } from '../../lib/utils';
import type { InspirationItem } from '../../types';

interface InspirationMediaProps {
  item: InspirationItem;
  /** Vide quand un titre ou un bouton nommé accompagne déjà l'image. */
  alt?: string;
  className?: string;
  onMeasure?: (width: number, height: number) => void;
}

/**
 * Image d'une référence. Un lien vers une page (et non vers une image) ne peut pas s'afficher :
 * il devient une carte avec son titre et son site, au lieu d'une image cassée.
 */
export function InspirationMedia({ item, alt = '', className, onMeasure }: InspirationMediaProps) {
  const { t } = useTranslation();
  const source = item.local_preview_url || item.file_url || item.source_url || '';
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const onLoad = (e: SyntheticEvent<HTMLImageElement>) =>
    onMeasure?.(e.currentTarget.naturalWidth, e.currentTarget.naturalHeight);
  const onError = () => setFailedSource(source);

  if (!source || failedSource === source) {
    const isLink = !item.file_url && !item.local_preview_url && !!item.source_url;
    const Icon = isLink ? IconLink : IconPhotoOff;
    return (
      <span
        className="flex h-full w-full min-h-24 flex-col items-center justify-center gap-1.5 overflow-hidden p-3 text-center"
        style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)' }}
      >
        <Icon size={22} stroke={1.6} aria-hidden />
        <span className="line-clamp-2 max-w-full break-words text-[0.8125rem] font-semibold" style={{ color: 'var(--tblr-text)' }}>
          {isLink ? itemTitle(item, t('inspiration_untitled')) : t('inspiration_image_unavailable')}
        </span>
        {isLink && <span className="max-w-full truncate text-xs">{sourceHost(item.source_url)}</span>}
      </span>
    );
  }
  const classes = cn('block', className);
  if (item.local_preview_url) return <img src={source} alt={alt} className={classes} onLoad={onLoad} onError={onError} />;
  if (item.file_url) {
    return <SignedImage src={source} alt={alt} className={classes} onLoad={onLoad} onLoadError={onError} deferUntilVisible />;
  }
  return <img src={source} alt={alt} className={classes} onLoad={onLoad} onError={onError} loading="lazy" referrerPolicy="no-referrer" />;
}
