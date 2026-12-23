// Honoraires que le prévisionnel ne peut pas dater : planning non réglé, mission absente du planning
// ou affaire sans répartition par mission. Ils sont signalés ici et ne comptent pas dans les totaux.
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import type { AffairePrevue } from '../../lib/previsionnelMissions';

interface Props {
  affaires: AffairePrevue[];
  nomAffaire: (projectId: string) => string;
  formatMontant: (n: number) => string;
}

export default function PlanningsACompleter({ affaires, nomAffaire, formatMontant }: Props) {
  const { t } = useTranslation();
  const lignes = affaires.flatMap(a => (a.aCompleter ? [{ id: a.project_id, ...a.aCompleter }] : [])).sort((a, b) => b.montant - a.montant);
  if (!lignes.length) return null;
  const motif = (l: (typeof lignes)[number]) => {
    if (l.motif === 'contrat') return t('honoraires_completer_contrat');
    if (l.motif === 'planning') return t('honoraires_completer_planning');
    return t('honoraires_completer_missions', { missions: l.missions.join(', ') });
  };
  return (
    <section className="card" aria-labelledby="honoraires-a-completer">
      <h2 id="honoraires-a-completer" className="subheader">{t('honoraires_completer_titre')}</h2>
      <p className="mb-2 text-sm" style={{ color: 'var(--tblr-muted)' }}>
        {t('honoraires_completer_aide', { montant: formatMontant(lignes.reduce((s, l) => s + l.montant, 0)) })}
      </p>
      <ul className="text-sm">
        {lignes.map(l => (
          <li key={l.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2" style={{ borderTop: '1px solid var(--tblr-border)' }}>
            <Link to={`/projects/${encodeURIComponent(l.id)}?tab=${l.motif === 'contrat' ? 'HONOS' : 'INFOS'}`} className="font-medium underline" style={{ color: 'var(--tblr-primary)' }}>{nomAffaire(l.id)}</Link>
            <span className="order-last w-full sm:order-none sm:w-auto sm:flex-1" style={{ color: 'var(--tblr-muted)' }}>{motif(l)}</span>
            <span className="ml-auto tabular-nums" style={{ color: 'var(--tblr-text)' }}>{formatMontant(l.montant)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
