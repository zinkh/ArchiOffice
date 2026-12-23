import { useTranslation } from 'react-i18next';
import { arEnRetard, dateRappelAr, etatCourrier, reponseEnRetard, type EtatCourrier } from '../../lib/courriers';
import type { Courrier } from '../../types';

type Ton = 'neutre' | 'succes' | 'attention' | 'danger';

const STYLES: Record<Ton, React.CSSProperties> = {
  neutre: { background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', borderColor: 'var(--tblr-border)' },
  succes: { background: 'var(--tblr-success-bg)', color: 'var(--tblr-success-ink)', borderColor: 'var(--tblr-success-border)' },
  attention: { background: 'var(--tblr-warning-bg)', color: 'var(--tblr-warning-ink)', borderColor: 'var(--tblr-warning-border)' },
  danger: { background: 'var(--tblr-surface)', color: 'var(--tblr-danger-ink)', borderColor: 'var(--tblr-danger)' },
};

const TONS: Record<EtatCourrier, Ton> = {
  a_deposer: 'neutre', attente_ar: 'attention', ar_recu: 'succes', refuse: 'danger', non_reclame: 'danger',
  attente_decharge: 'attention', decharge_signee: 'succes', reponse_attendue: 'attention',
  a_traiter: 'neutre', en_cours: 'neutre', traite: 'neutre',
};

export function formatJour(jour: string | null | undefined, langue: string): string {
  if (!jour) return '';
  const d = new Date(`${jour.slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? jour : d.toLocaleDateString(langue);
}

/** L'état d'un courrier et la date qui compte pour lui. Un retard passe en rouge. */
export function EtatCourrierBadge({ courrier, today, avecDate = true }: { courrier: Courrier; today: string; avecDate?: boolean }) {
  const { t, i18n } = useTranslation();
  const etat = etatCourrier(courrier);
  const enRetard = etat === 'attente_ar' ? arEnRetard(courrier, today) : etat === 'reponse_attendue' && reponseEnRetard(courrier, today);
  const jour = (d?: string | null) => formatJour(d, i18n.language);
  const detail = etat === 'attente_ar' ? (enRetard ? t('courrier_before', { date: jour(dateRappelAr(courrier)) }) : t('courrier_since', { date: jour(courrier.date_depot) }))
    : etat === 'reponse_attendue' ? t('courrier_before', { date: jour(courrier.reponse_avant) })
    : (etat === 'ar_recu' || etat === 'decharge_signee') ? t('courrier_on', { date: jour(courrier.date_ar) })
    : (etat === 'refuse' || etat === 'non_reclame') && courrier.date_issue ? t('courrier_on', { date: jour(courrier.date_issue) })
    : '';
  return (
    <span className="inline-flex flex-col items-start gap-1">
      <span className="inline-block rounded border px-2 py-0.5 text-xs font-semibold whitespace-nowrap" style={STYLES[enRetard ? 'danger' : TONS[etat]]}>
        {t(`courrier_etat_${etat}`)}
      </span>
      {avecDate && detail && <span className="text-xs" style={{ color: enRetard ? 'var(--tblr-danger-ink)' : 'var(--tblr-muted)' }}>{detail}</span>}
    </span>
  );
}
