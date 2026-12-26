// Choix d'une image de l'affaire (inspirations, croquis) ou import d'un fichier. Un fichier importé
// entre dans les inspirations de l'affaire : le tableau ne garde qu'une référence.
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconLoader2, IconUpload, IconX } from '@tabler/icons-react';
import { SignedImage } from '../SignedImage';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import type { StudyImageSource } from '../../lib/studyBoard';
import type { StudyImageRef } from './nodes';

export interface PickableImage extends StudyImageRef {
  source: StudyImageSource;
  refId: string;
}

interface Props {
  images: PickableImage[];
  onPick: (image: PickableImage) => void;
  onUpload: (files: File[]) => Promise<void>;
  onClose: () => void;
}

export function ImagePicker({ images, onPick, onUpload, onClose }: Props) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  useEscapeKey(true, onClose);

  const upload = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    try { await onUpload(files); } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={t('studyboard_add_image')} className="card w-full max-w-3xl max-h-[85dvh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-2 p-3" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
          <h3 className="text-sm font-bold">{t('studyboard_add_image')}</h3>
          <div className="flex gap-2">
            <button type="button" className="btn btn-secondary text-xs" disabled={busy} onClick={() => input.current?.click()}>
              {busy ? <IconLoader2 size={14} className="animate-spin" /> : <IconUpload size={14} />} {t('studyboard_import')}
            </button>
            <button type="button" className="btn btn-ghost" aria-label={t('studyboard_close')} onClick={onClose}><IconX size={16} /></button>
          </div>
          <input
            ref={input} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden
            onChange={e => { void upload(Array.from(e.target.files ?? [])); e.target.value = ''; }}
          />
        </div>
        <div className="overflow-y-auto p-3">
          {images.length === 0 && <p className="text-sm text-[var(--tblr-muted)]">{t('studyboard_no_image')}</p>}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {images.map(image => (
              <button
                key={`${image.source}:${image.refId}`} type="button" onClick={() => onPick(image)}
                className="text-left overflow-hidden" style={{ border: '1px solid var(--tblr-border)', borderRadius: 8 }}
              >
                <span className="block aspect-4/3" style={{ background: 'var(--tblr-surface-2)' }}>
                  {image.fileUrl
                    ? <SignedImage src={image.fileUrl} alt="" className="w-full h-full object-cover" deferUntilVisible />
                    : <img src={image.externalUrl ?? ''} alt="" className="w-full h-full object-cover" referrerPolicy="no-referrer" loading="lazy" />}
                </span>
                <span className="block px-2 py-1 text-xs truncate">{image.title}</span>
                <span className="block px-2 pb-1 text-[0.6875rem] text-[var(--tblr-muted)]">{t(`studyboard_source_${image.source}`)}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
