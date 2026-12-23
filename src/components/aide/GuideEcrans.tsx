// Guide des écrans de l'application : liste des fiches, puis fiche avec ses étapes et ses captures.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconArrowLeft, IconChevronRight } from '@tabler/icons-react';
import { FICHES_AIDE, type FicheAide } from '../../lib/aide/fiches';

const muted = { color: 'var(--tblr-muted)' };
const texte = { color: 'var(--tblr-text)' };

function Fiche({ fiche }: { fiche: FicheAide }) {
  const { t } = useTranslation();
  return (
    <article className="card space-y-5">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h1 className="text-lg font-semibold" style={texte}>{fiche.titre}</h1>
          <p className="text-sm mt-1" style={muted}>{fiche.resume}</p>
        </div>
        <Link to={fiche.lien} className="btn btn-secondary">{t('aide_ouvrir_ecran')}</Link>
      </header>
      <ol className="list-decimal pl-5 space-y-2 text-sm" style={texte}>
        {fiche.etapes.map(e => <li key={e}>{e}</li>)}
      </ol>
      {fiche.visuels.map(v => (
        <figure key={v.src} className="space-y-2">
          <a href={v.src} target="_blank" rel="noreferrer" aria-label={t('aide_agrandir', { legende: v.legende })}>
            <img src={v.src} alt={v.alt} loading="lazy" className="w-full rounded-lg border" style={{ borderColor: 'var(--tblr-border)' }} />
          </a>
          <figcaption className="text-xs" style={muted}>{v.legende}</figcaption>
        </figure>
      ))}
    </article>
  );
}

export function GuideEcrans({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const [cle, setCle] = useState<string | null>(null);
  const fiche = FICHES_AIDE.find(f => f.cle === cle);
  return (
    <div className="max-w-3xl mx-auto space-y-4">
      <button type="button" onClick={fiche ? () => setCle(null) : onBack} className="btn btn-ghost">
        <IconArrowLeft size={16} aria-hidden /> {t(fiche ? 'aide_retour_guide' : 'aide_retour')}
      </button>
      {fiche ? <Fiche fiche={fiche} /> : (
        <section className="card">
          <h1 className="text-lg font-semibold" style={texte}>{t('aide_guide_titre')}</h1>
          <p className="text-sm mt-1 mb-4" style={muted}>{t('aide_guide_intro')}</p>
          <ul>
            {FICHES_AIDE.map(f => (
              <li key={f.cle} style={{ borderTop: '1px solid var(--tblr-border)' }}>
                <button type="button" onClick={() => setCle(f.cle)} className="w-full flex items-center gap-3 py-3 text-left">
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-medium" style={texte}>{f.titre}</span>
                    <span className="block text-xs mt-0.5" style={muted}>{f.resume}</span>
                  </span>
                  <IconChevronRight size={16} className="shrink-0" style={muted} aria-hidden />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
