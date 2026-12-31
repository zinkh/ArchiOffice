// Dans la fenêtre de métré d'un article : choisir des mesures relevées sur les plans, classées par lot.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Batiment, QuantiteDetail } from '../../types/dpgf';
import { memeMesure, uniteCompatible, type MesurePlan } from '../../lib/metreLiaison';
import type { MesuresPlans } from './mesuresContext';
import { formatNombre } from './formatMetre';

interface Props {
  plans: MesuresPlans;
  lignes: QuantiteDetail[];
  unite?: string;
  batiments?: Batiment[];
  onAjouter: (mesures: MesurePlan[], batimentId?: string) => void;
}

const cle = (m: MesurePlan) => `${m.posteId}:${m.pageId}`;

export function ImportMesures({ plans, lignes, unite, batiments, onAjouter }: Props) {
  const { t, i18n } = useTranslation();
  const [ouvert, setOuvert] = useState(false);
  const [coches, setCoches] = useState<ReadonlySet<string>>(new Set());
  const [batiment, setBatiment] = useState(batiments?.[0]?.id ?? '');

  if (plans.etat === 'inactif') return null;
  const nomLot = (id: string | null) => {
    const lot = plans.lots.find(l => l.id === id);
    return lot ? `${lot.lot_number} ${lot.lot_title}` : t('metres_sans_lot');
  };
  const groupes = [...new Set(plans.mesures.map(m => nomLot(m.lotId)))]
    .sort((a, b) => a.localeCompare(b, 'fr', { numeric: true }));
  const choisies = plans.mesures.filter(m => coches.has(cle(m)));
  const basculer = (k: string) => setCoches(v => { const s = new Set(v); if (s.has(k)) s.delete(k); else s.add(k); return s; });

  return (
    <div className="rounded border" style={{ borderColor: 'var(--tblr-border)' }}>
      <button type="button" aria-expanded={ouvert} onClick={() => setOuvert(v => !v)} className="w-full px-3 py-2 text-left text-sm font-medium">
        {t('metres_depuis_plans')}
      </button>
      {ouvert && (
        <div className="space-y-2 border-t px-3 py-2" style={{ borderColor: 'var(--tblr-border)' }}>
          {plans.etat === 'chargement' && <p className="text-sm">{t('metres_chargement')}</p>}
          {plans.etat === 'erreur' && (
            <p role="alert" className="text-sm">{t('metres_bandeau_erreur')}{' '}
              <button type="button" className="btn btn-ghost" onClick={plans.rafraichir}>{t('metres_reessayer')}</button>
            </p>
          )}
          {plans.etat === 'pret' && !plans.mesures.length && <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('metres_aucune_mesure')}</p>}
          {groupes.map(groupe => (
            <fieldset key={groupe}>
              <legend className="text-[0.6875rem] font-semibold uppercase" style={{ color: 'var(--tblr-muted)' }}>{groupe}</legend>
              {plans.mesures.filter(m => nomLot(m.lotId) === groupe).map(m => {
                const deja = lignes.some(d => memeMesure(d, m));
                return (
                  <label key={cle(m)} className="flex items-center gap-2 py-1 text-sm">
                    <input type="checkbox" checked={deja || coches.has(cle(m))} disabled={deja} onChange={() => basculer(cle(m))} />
                    <span aria-hidden className="h-3 w-3 shrink-0 rounded" style={{ background: m.couleur }} />
                    <span className="min-w-0 flex-1 truncate">{m.repere} {m.poste}, {m.page}</span>
                    {!uniteCompatible(unite, m.unite) && (
                      <span className="text-xs" style={{ color: 'var(--tblr-warning)' }}>{t('metres_unite_differente', { unite })}</span>
                    )}
                    <span className="tabular-nums">{formatNombre(m.valeur, i18n.language)} {m.unite}</span>
                  </label>
                );
              })}
            </fieldset>
          ))}
          {plans.mesures.length > 0 && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {!!batiments?.length && (
                <select aria-label={t('metres_batiment_cible')} className="tblr-input" value={batiment} onChange={e => setBatiment(e.target.value)}>
                  {batiments.map(b => <option key={b.id} value={b.id}>{b.code} {b.libelle}</option>)}
                </select>
              )}
              <button type="button" className="btn btn-secondary" disabled={!choisies.length}
                onClick={() => { onAjouter(choisies, batiments?.length ? batiment : undefined); setCoches(new Set()); setOuvert(false); }}>
                {t('metres_ajouter_au_metre')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
