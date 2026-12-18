// Plan de charge de l'agence : occupation du calendrier de chaque personne, mois par mois, d'après les tâches
// qui lui sont affectées. Les tâches n'ont pas d'estimation en heures : c'est une lecture d'occupation, pas un temps passé.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../lib/api';
import type { Task, TeamMember } from '../types';
import { NON_AFFECTE, planDeCharge } from '../lib/chargeEquipe';

const moisCourant = () => new Date().toISOString().slice(0, 7);
const ajouterMois = (m: string, n: number) => {
  const [a, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(a, mo - 1 + n, 1)).toISOString().slice(0, 7);
};
const libelleMois = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('fr-FR', { month: 'short', year: '2-digit', timeZone: 'UTC' });

export default function PlanDeCharge() {
  const { t } = useTranslation();
  const [debut, setDebut] = useState(() => ajouterMois(moisCourant(), -1));
  const [fin, setFin] = useState(() => ajouterMois(moisCourant(), 5));
  const [taches, setTaches] = useState<Task[]>([]);
  const [equipe, setEquipe] = useState<TeamMember[]>([]);
  const [erreur, setErreur] = useState<string | null>(null);
  const [charge, setCharge] = useState(false);

  const charger = async () => {
    setErreur(null);
    try {
      const [tt, tm] = await Promise.all([apiFetch<Task[]>('/api/tasks'), apiFetch<TeamMember[]>('/api/team')]);
      if (!Array.isArray(tt) || !Array.isArray(tm)) throw new Error(t('charge_erreur_lecture', 'Réponse inattendue du serveur.'));
      setTaches(tt);
      setEquipe(tm);
      setCharge(true);
    } catch (e: any) {
      setCharge(false);
      setErreur(e?.message || t('charge_erreur_lecture', 'Impossible de lire les tâches.'));
    }
  };
  useEffect(() => { charger(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const nom = useMemo(() => new Map(equipe.map(m => [m.id, m.name])), [equipe]);
  const lignes = useMemo(() => planDeCharge(taches, debut, fin, equipe.map(m => m.id)), [taches, debut, fin, equipe]);
  const mois = lignes[0]?.cellules.map(c => c.mois) ?? [];

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold" style={{ color: 'var(--tblr-text)' }}>{t('plan_de_charge', 'Plan de charge')}</h1>
          <p style={{ color: 'var(--tblr-muted)' }}>{t('charge_sous_titre', "Jours ouvrés occupés par au moins une tâche en cours, par personne et par mois")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('honoraires_du', 'Du')}
            <input type="month" className="tblr-input ml-2" value={debut} max={fin} onChange={e => e.target.value && setDebut(e.target.value)} />
          </label>
          <label className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('honoraires_au', 'au')}
            <input type="month" className="tblr-input ml-2" value={fin} min={debut} onChange={e => e.target.value && setFin(e.target.value)} />
          </label>
        </div>
      </div>

      {erreur && (
        <div className="card" role="alert">
          <p>{erreur}</p>
          <button className="btn btn-secondary mt-2" onClick={charger}>{t('reessayer', 'Réessayer')}</button>
        </div>
      )}

      {charge && (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr style={{ background: 'var(--tblr-surface-2)' }}>
              <th className="p-2 text-left">{t('charge_personne', 'Personne')}</th>
              {mois.map(m => <th key={m} className="p-2 text-center">{libelleMois(m)}</th>)}
            </tr></thead>
            <tbody>
              {lignes.map(l => (
                <tr key={l.personne} style={{ borderTop: '1px solid var(--tblr-border)' }}>
                  <td className="p-2">{l.personne === NON_AFFECTE ? t('charge_non_affecte', 'Non affecté') : (nom.get(l.personne) ?? l.personne)}</td>
                  {l.cellules.map(c => (
                    <td key={c.mois} className="p-1 text-center">
                      <div
                        title={`${c.joursOccupes} jour(s) occupé(s) sur ${c.joursOuvres}, jusqu'à ${c.pointe} tâche(s) en même temps`}
                        style={{
                          padding: '0.35rem 0.25rem', borderRadius: 4,
                          background: `color-mix(in srgb, var(--tblr-primary) ${Math.round(c.taux * 70)}%, transparent)`,
                          outline: c.pointe >= 3 ? '2px solid var(--tblr-danger)' : undefined,
                          color: 'var(--tblr-text)',
                        }}
                      >
                        {c.joursOccupes ? `${c.joursOccupes}/${c.joursOuvres}` : '·'}
                      </div>
                    </td>
                  ))}
                </tr>
              ))}
              {!lignes.length && <tr><td className="p-3" colSpan={Math.max(2, mois.length + 1)} style={{ color: 'var(--tblr-muted)' }}>{t('charge_aucune', 'Aucune tâche en cours sur cette période.')}</td></tr>}
            </tbody>
          </table>
          <p className="mt-3 text-xs" style={{ color: 'var(--tblr-muted)' }}>
            {t('charge_legende', "Lecture : 12/22 = 12 jours ouvrés sur 22 couverts par au moins une tâche en cours. Cadre rouge : trois tâches ou plus en même temps. Les congés et jours fériés ne sont pas déduits.")}
          </p>
        </div>
      )}
    </div>
  );
}
