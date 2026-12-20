// Coefficient de révision ou d'actualisation d'une situation, calculé sur les
// index BTP de l'INSEE (src/lib/revisionPrix.ts), et régularisation des
// coefficients provisoires des situations antérieures du même marché.
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconAlertTriangle, IconCheck, IconRefresh } from '@tabler/icons-react';
import { indexBtpApi, type ValeurIndexBtp } from '../../../lib/indexBtpApi';
import {
  calculerCoefficient, indexerValeurs, libellePeriode, lireFormule, periodeApplicable, regularisationsAFaire,
  totalRegularisation, type IndexApplique, type LigneRegularisation,
} from '../../../lib/revisionPrix';
import { calculerCertificat, estCertifiee, type MarcheTravaux, type SituationTravaux } from '../../../lib/certificatPaiement';
import { inputClass, boutonSecondaire, formatEuros } from './DialogShell';

export interface EtatRevision {
  indices: IndexApplique[];
  regularisation: LigneRegularisation[];
}

const virgule = (n: number, d = 4) => n.toLocaleString('fr-FR', { maximumFractionDigits: d });

export function RevisionIndexPanel({
  marche, situation, dateSituation, anterieures, coefficient, etat, verrouillee, onAppliquer, onRegularisation,
}: {
  marche: MarcheTravaux;
  situation: SituationTravaux;
  dateSituation: string;
  /** Situations du même marché (toutes). */
  anterieures: SituationTravaux[];
  /** Coefficient saisi sur la situation. */
  coefficient: number;
  etat: EtatRevision;
  verrouillee: boolean;
  onAppliquer: (coefficient: number, indices: IndexApplique[]) => void;
  onRegularisation: (lignes: LigneRegularisation[]) => void;
}) {
  const { t } = useTranslation();
  const formule = useMemo(() => lireFormule(marche.revision_formule), [marche.revision_formule]);
  const codes = formule?.indices.map((i) => i.code) ?? [];
  const [valeurs, setValeurs] = useState<ValeurIndexBtp[] | null>(null);
  const [erreurLecture, setErreurLecture] = useState('');
  const [manuel, setManuel] = useState<Record<string, string>>({});
  const [rechargement, setRechargement] = useState(0);

  useEffect(() => {
    if (!formule || !codes.length) return;
    let actif = true;
    setErreurLecture('');
    indexBtpApi.valeurs(codes, formule.mois_zero || undefined)
      .then((v) => { if (actif) setValeurs(v); })
      .catch((e: any) => { if (actif) { setValeurs([]); setErreurLecture(e?.message || t('revision_prix_lecture_echec')); } });
    return () => { actif = false; };
  }, [codes.join(','), formule?.mois_zero, rechargement]); // eslint-disable-line react-hooks/exhaustive-deps

  // Une valeur déjà figée en saisie manuelle se retrouve dans le champ à la réouverture.
  useEffect(() => {
    const init: Record<string, string> = {};
    for (const i of etat.indices) if (i.source === 'manuel') init[i.code] = String(i.valeur).replace('.', ',');
    setManuel(init);
  }, [situation.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const serie = useMemo(() => indexerValeurs(valeurs ?? []), [valeurs]);
  if (!formule || !codes.length) return null;

  const periode = periodeApplicable(formule, dateSituation, marche.date_os);
  const forcer: Record<string, { valeur: number }> = {};
  for (const [code, v] of Object.entries(manuel)) {
    const n = parseFloat(v.replace(',', '.'));
    if (n > 0) forcer[code] = { valeur: n };
  }
  const resultat = calculerCoefficient(formule, periode, serie, forcer);
  const different = !resultat.erreurs.length && !resultat.sansObjet && Math.abs(resultat.coefficient - coefficient) > 1e-9;

  const periodeHt = (s: { id: string }) => {
    const sit = anterieures.find((x) => x.id === s.id);
    return sit ? calculerCertificat(sit, marche, anterieures).periodeHt : 0;
  };
  const aFaire = valeurs
    ? regularisationsAFaire(formule, anterieures.filter((s) => s.numero_situation < situation.numero_situation), periodeHt, serie, situation.id)
    : [];
  const dejaIntegrees = new Set(etat.regularisation.map((l) => l.situation_id));
  const nouvelles = aFaire.filter((l) => !dejaIntegrees.has(l.situation_id) && l.montant_ht !== 0);
  const enAttente = anterieures.filter((s) => s.numero_situation < situation.numero_situation && estCertifiee(s)
    && Array.isArray(s.revision_indices) && (s.revision_indices as any[]).some((i) => i?.statut !== 'definitif')
    && !aFaire.some((l) => l.situation_id === s.id));

  const titre = formule.type === 'actualisation' ? t('revision_prix_titre_actualisation') : t('revision_prix_titre_revision');

  return (
    <div className="space-y-3 rounded-lg border border-[var(--tblr-border)] p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-bold text-[var(--tblr-text)]">{titre}</p>
        <p className="text-xs text-[var(--tblr-muted)]">
          {periode ? t('revision_prix_mois_index', { mois: libellePeriode(periode) }) : ''}
        </p>
      </div>

      {erreurLecture && <p role="alert" className="text-xs text-[var(--tblr-danger)]">{erreurLecture}</p>}
      {valeurs === null && !erreurLecture && <p className="text-xs text-[var(--tblr-muted)]">{t('revision_prix_chargement')}</p>}

      {resultat.sansObjet && <p className="text-xs text-[var(--tblr-muted)]">{t('revision_prix_actualisation_sans_objet')}</p>}

      {valeurs !== null && !resultat.sansObjet && (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[var(--tblr-muted)]">
                <th className="py-1 pr-2 font-bold">{t('revision_prix_code')}</th>
                <th className="py-1 pr-2 font-bold text-right">{t('revision_prix_poids')}</th>
                <th className="py-1 pr-2 font-bold text-right">{t('revision_prix_valeur_base')}</th>
                <th className="py-1 pr-2 font-bold text-right">{t('revision_prix_valeur_mois')}</th>
                <th className="py-1 font-bold">{t('revision_prix_statut')}</th>
              </tr>
            </thead>
            <tbody>
              {formule.indices.map((i) => {
                const applique = resultat.indices.find((x) => x.code === i.code);
                return (
                  <tr key={i.code} className="border-t border-[var(--tblr-border)]">
                    <td className="py-1 pr-2 font-bold text-[var(--tblr-text)]">{i.code}</td>
                    <td className="py-1 pr-2 text-right tabular-nums">{virgule(i.poids)}</td>
                    <td className="py-1 pr-2 text-right tabular-nums">{applique ? virgule(applique.valeur_base) : ''}</td>
                    <td className="py-1 pr-2 text-right">
                      <input
                        aria-label={t('revision_prix_saisie_manuelle', { code: i.code })} inputMode="decimal" disabled={verrouillee}
                        placeholder={applique && applique.source !== 'manuel' ? virgule(applique.valeur) : ''}
                        className={inputClass + ' tabular-nums text-right !w-24 !py-1'} value={manuel[i.code] ?? ''}
                        onChange={(e) => setManuel((m) => ({ ...m, [i.code]: e.target.value }))}
                      />
                    </td>
                    <td className="py-1">
                      {applique && (
                        <span className={applique.statut === 'definitif' ? 'text-[var(--tblr-success)]' : 'text-[var(--tblr-warning)]'}>
                          {applique.source === 'manuel'
                            ? t('revision_prix_statut_manuel')
                            : applique.dernier_connu
                              ? t('revision_prix_statut_dernier_connu', { mois: libellePeriode(applique.periode) })
                              : t(applique.statut === 'definitif' ? 'revision_prix_statut_definitif' : 'revision_prix_statut_provisoire')}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {resultat.erreurs.length > 0 && (
        <ul className="space-y-0.5">
          {resultat.erreurs.map((e) => (
            <li key={e} className="flex gap-1.5 text-xs text-[var(--tblr-warning)]"><IconAlertTriangle size={14} className="shrink-0 mt-px" aria-hidden /> {e}</li>
          ))}
        </ul>
      )}

      {!resultat.erreurs.length && !resultat.sansObjet && valeurs !== null && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-[var(--tblr-text)] mr-auto">
            {t('revision_prix_coefficient_calcule', { c: virgule(resultat.coefficient, 6), brut: virgule(resultat.brut, 6) })}
            {resultat.provisoire && <span className="block text-xs text-[var(--tblr-warning)]">{t('revision_prix_coefficient_provisoire')}</span>}
          </p>
          {!verrouillee && (
            <button type="button" className={boutonSecondaire} disabled={!different && etat.indices.length > 0}
              onClick={() => onAppliquer(resultat.coefficient, resultat.indices)}>
              <IconCheck size={14} aria-hidden /> {different || !etat.indices.length ? t('revision_prix_appliquer') : t('revision_prix_applique')}
            </button>
          )}
        </div>
      )}
      {resultat.sansObjet && !verrouillee && coefficient !== 1 && (
        <button type="button" className={boutonSecondaire} onClick={() => onAppliquer(1, [])}>{t('revision_prix_remettre_un')}</button>
      )}

      {(nouvelles.length > 0 || etat.regularisation.length > 0 || enAttente.length > 0) && (
        <div className="space-y-2 border-t border-[var(--tblr-border)] pt-2">
          <p className="text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">{t('revision_prix_regularisation')}</p>
          {etat.regularisation.length > 0 && (
            <ul className="text-xs space-y-0.5">
              {etat.regularisation.map((l) => (
                <li key={l.situation_id} className="flex justify-between gap-2">
                  <span>{t('revision_prix_regul_ligne', { n: l.numero, avant: virgule(l.coeff_provisoire, 6), apres: virgule(l.coeff_definitif, 6) })}</span>
                  <span className="tabular-nums">{formatEuros(l.montant_ht)}</span>
                </li>
              ))}
            </ul>
          )}
          {nouvelles.length > 0 && !verrouillee && (
            <div className="space-y-1">
              <p className="text-xs text-[var(--tblr-text)]">
                {t('revision_prix_regul_disponible', { n: nouvelles.length, montant: formatEuros(totalRegularisation(nouvelles)) })}
              </p>
              <button type="button" className={boutonSecondaire} onClick={() => onRegularisation([...etat.regularisation, ...nouvelles])}>
                {t('revision_prix_regul_integrer')}
              </button>
            </div>
          )}
          {etat.regularisation.length > 0 && !verrouillee && (
            <button type="button" className={boutonSecondaire} onClick={() => onRegularisation([])}>{t('revision_prix_regul_retirer')}</button>
          )}
          {enAttente.length > 0 && (
            <p className="text-xs text-[var(--tblr-muted)]">
              {t('revision_prix_regul_attente', { liste: enAttente.map((s) => `n° ${s.numero_situation}`).join(', ') })}
            </p>
          )}
        </div>
      )}

      <button type="button" className={boutonSecondaire + ' !text-xs'} onClick={() => setRechargement((n) => n + 1)}>
        <IconRefresh size={14} aria-hidden /> {t('revision_prix_relire')}
      </button>
    </div>
  );
}
