import { useEffect, useState } from 'react';
import { IconUpload } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import type { StreetView } from '../../lib/streetView';
import { renderStreetView } from '../../lib/streetViewImage';

/** L'adresse se saisit au clavier : attendre la fin de la frappe avant d'interroger le service. */
const TYPING_DELAY_MS = 900;
const MIN_ADDRESS_LENGTH = 5;

/**
 * Fond du bandeau d'une affaire sans image de couverture : vue de rue de son adresse (photos libres Panoramax),
 * avec sa source. Sans adresse, sans photo ou en cas de panne, le fond sombre habituel reste. La vue n'est
 * jamais enregistrée dans l'affaire : téléverser une image la remplace.
 */
export function ProjectStreetView({ address }: { address?: string }) {
  const { t, i18n } = useTranslation();
  const [found, setFound] = useState<{ address: string; view: StreetView; src: string } | null>(null);
  const query = (address || '').trim();

  useEffect(() => {
    if (query.length < MIN_ADDRESS_LENGTH) return;
    const controller = new AbortController();
    let objectUrl = '';
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(`/api/street-view?address=${encodeURIComponent(query)}`, { signal: controller.signal });
        if (!res.ok) return;
        const { view }: { view: StreetView | null } = await res.json();
        if (!view) return;
        if (view.kind === 'panorama') {
          const blob = await renderStreetView(view, controller.signal);
          if (controller.signal.aborted) return;
          objectUrl = URL.createObjectURL(blob);
        }
        if (!controller.signal.aborted) setFound({ address: query, view, src: objectUrl || view.imageUrl });
      } catch (err: any) {
        // Simple illustration : une panne laisse le fond habituel, sans message.
        if (err?.name !== 'AbortError') console.warn('Vue de rue indisponible', err);
      }
    }, TYPING_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
      setFound(null);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [query]);

  if (found?.address !== query) {
    return (
      <div aria-hidden className="absolute top-4 left-4 sm:inset-0 sm:flex sm:items-center sm:justify-center text-white/30">
        <IconUpload size={40} />
      </div>
    );
  }

  const { view, src } = found;
  const date = view.takenAt ? new Date(view.takenAt).toLocaleDateString(i18n.language, { month: 'long', year: 'numeric' }) : null;
  return (
    <>
      <img src={src} referrerPolicy="no-referrer" onError={() => setFound(null)} alt={t('projectdetail_street_view_alt', { address: query })} className="absolute inset-0 w-full h-full object-cover" />
      <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/50 to-black/20 sm:via-black/20 sm:to-transparent pointer-events-none" />
      <a
        href={view.sourceUrl}
        target="_blank"
        rel="noreferrer"
        title={t('projectdetail_street_view_open')}
        // Sur téléphone, le haut du bandeau est pris par le bouton de l'image de couverture.
        className="absolute bottom-0 right-0 z-10 max-w-full truncate rounded bg-black/60 px-2 text-[0.6875rem] leading-4 sm:bottom-auto sm:right-auto sm:top-3 sm:left-3 sm:max-w-[55%] sm:py-1 text-white hover:underline focus-visible:ring-2 focus-visible:ring-white"
      >
        {['Panoramax', view.producer, view.license, date].filter(Boolean).join(' · ')}
      </a>
    </>
  );
}
