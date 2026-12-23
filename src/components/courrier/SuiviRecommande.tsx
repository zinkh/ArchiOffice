import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { IconCheck, IconX } from '@tabler/icons-react';
import { arEnRetard, dateRappelAr } from '../../lib/courriers';
import { COURRIER_ISSUES } from '../../schemas/courrier.schema';
import { CarteCourrier, ChampChoix, ChampTexte } from './ChampsCourrier';
import { formatJour } from './EtatCourrierBadge';
import type { ChampCourrier, FormulaireCourrier } from './courrierForm';
import type { Courrier } from '../../types';

function Etape({ titre, fait, echec, dernier, children }: { titre: string; fait: boolean; echec?: boolean; dernier?: boolean; children: ReactNode }) {
  const couleur = echec ? 'var(--tblr-danger)' : 'var(--tblr-primary)';
  return (
    <li className="relative flex gap-3 pb-5 last:pb-0">
      {!dernier && <span aria-hidden className="absolute left-[0.6875rem] top-6 bottom-0 w-0.5" style={{ background: 'var(--tblr-border)' }} />}
      <span aria-hidden className="relative shrink-0 w-6 h-6 rounded-full border-2 flex items-center justify-center"
        style={fait ? { background: couleur, borderColor: couleur, color: 'var(--tblr-surface)' } : { background: 'var(--tblr-surface)', borderColor: 'var(--tblr-muted)' }}>
        {fait && (echec ? <IconX size={14} /> : <IconCheck size={14} />)}
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-sm font-semibold leading-6">{titre}</p>
        {children}
      </div>
    </li>
  );
}

/** Les étapes d'un recommandé AR, de la rédaction au retour de l'avis. Tout se saisit à la main. */
export function SuiviRecommande({ form, poser, today, onSaisirAr }: {
  form: FormulaireCourrier; poser: (c: ChampCourrier) => (v: string) => void; today: string; onSaisirAr: () => void;
}) {
  const { t, i18n } = useTranslation();
  const jour = (v: string) => formatJour(v, i18n.language);
  // L'encadré suit la saisie en cours, avant même l'enregistrement.
  const suivi = {
    sens: 'sortant' as const, mode_envoi: 'recommande_ar' as const, statut: form.statut as Courrier['statut'],
    date_depot: form.date_depot || null, date_ar: form.date_ar || null, issue: (form.issue || null) as Courrier['issue'], reponse_avant: form.reponse_avant || null,
  };
  const rappel = dateRappelAr(suivi);
  const retourne = form.issue === 'refuse' || form.issue === 'non_reclame';
  const muted = { color: 'var(--tblr-muted)' };

  return (
    <CarteCourrier titre={t('courrier_section_suivi_ar') as string}>
      <ol>
        <Etape titre={t('courrier_step_redige') as string} fait={!!form.date_courrier}>
          <p className="text-xs" style={muted}>{jour(form.date_courrier)}</p>
        </Etape>
        <Etape titre={t('courrier_step_depose') as string} fait={!!form.date_depot}>
          <p className="text-xs" style={muted}>{form.date_depot ? jour(form.date_depot) : t('courrier_reminder_need_depot')}</p>
        </Etape>
        <Etape titre={t('courrier_step_presente') as string} fait={!!form.date_presentation || !!form.issue}>
          <ChampTexte type="date" label={t('courrier_field_presentation') as string} value={form.date_presentation} onChange={poser('date_presentation')} />
        </Etape>
        <Etape titre={form.issue ? t(`courrier_issue_${form.issue}`) as string : t('courrier_step_issue') as string} fait={!!form.issue} echec={retourne}>
          <ChampChoix label={t('courrier_field_issue') as string} value={form.issue} onChange={poser('issue')}
            options={[{ value: '', label: t('courrier_issue_none') as string }, ...COURRIER_ISSUES.map(v => ({ value: v, label: t(`courrier_issue_${v}`) as string }))]} />
          {form.issue && <ChampTexte type="date" label={t('courrier_field_date_issue') as string} value={form.date_issue} onChange={poser('date_issue')} />}
        </Etape>
        <Etape titre={t('courrier_step_ar') as string} fait={!!form.date_ar} dernier>
          {form.date_ar
            ? <ChampTexte type="date" label={t('courrier_field_ar') as string} value={form.date_ar} onChange={poser('date_ar')} />
            : <p className="text-xs" style={muted}>{t('courrier_step_ar_hint')}</p>}
        </Etape>
      </ol>
      {rappel && (
        <p className="rounded border px-3 py-2 text-xs" style={{ background: 'var(--tblr-warning-bg)', borderColor: 'var(--tblr-warning-border)', color: 'var(--tblr-warning-ink)' }}>
          {t(arEnRetard(suivi, today) ? 'courrier_reminder_late' : 'courrier_reminder_on', { date: jour(rappel) })}
        </p>
      )}
      {!form.date_ar && <button type="button" className="btn btn-secondary w-full" onClick={onSaisirAr}><IconCheck size={16} /> {t('courrier_enter_ar')}</button>}
    </CarteCourrier>
  );
}
