// Mesures des plans mises à disposition du métré des articles (DPGF, CCTP, Estimation), et bandeau qui
// propose de reporter celles qui ont changé. Sans ce contexte (document partagé à un confrère), rien n'apparaît.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { MesuresContext, type MesuresPlans } from './mesuresContext';
import { useTranslation } from 'react-i18next';
import { metresApi, type LotAffaire } from '../../lib/metresApi';
import { actualiserDocument, mesuresDesPlans, type MesurePlan } from '../../lib/metreLiaison';
import type { Lot } from '../../types/dpgf';

export { MesuresContext, type MesuresPlans };

const VIDE: MesuresPlans = { etat: 'inactif', mesures: [], lots: [], rafraichir: () => {} };


/** Lit les mesures à chaque fois que le document redevient visible (`actif`) : elles ont pu changer entre-temps. */
export function useMesuresPlans(projectId: string, actif: boolean): MesuresPlans {
  const [lecture, setLecture] = useState<{ projectId: string; etat: MesuresPlans['etat']; mesures: MesurePlan[]; lots: LotAffaire[] } | null>(null);
  const [essai, setEssai] = useState(0);
  const rafraichir = useCallback(() => setEssai(n => n + 1), []);

  useEffect(() => {
    if (!actif) return;
    let annule = false;
    setLecture({ projectId, etat: 'chargement', mesures: [], lots: [] });
    Promise.all([
      metresApi.charger(projectId),
      // Les lots ne servent qu'à classer la liste : leur échec ne prive pas des mesures.
      metresApi.lots(projectId).catch(() => [] as LotAffaire[]),
    ]).then(([donnees, lots]) => {
      if (!annule) setLecture({ projectId, etat: donnees.disponible ? 'pret' : 'inactif', mesures: donnees.disponible ? mesuresDesPlans(donnees) : [], lots });
    }).catch(() => { if (!annule) setLecture({ projectId, etat: 'erreur', mesures: [], lots: [] }); });
    return () => { annule = true; };
  }, [projectId, actif, essai]);

  return useMemo(() => (lecture && lecture.projectId === projectId ? { ...lecture, rafraichir } : { ...VIDE, rafraichir }), [lecture, projectId, rafraichir]);
}

const aDesLiens = (lots: Lot[]) => JSON.stringify(lots).includes('"mesure":{');

export function BandeauMesures({ plans, lots, onActualiser }: { plans: MesuresPlans; lots: Lot[]; onActualiser: (lots: Lot[]) => void }) {
  const { t } = useTranslation();
  const bilan = useMemo(() => (plans.etat === 'pret' ? actualiserDocument(lots, plans.mesures) : null), [plans, lots]);
  const bandeau = 'flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 text-sm';
  const style = { borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface-2)' };

  if (plans.etat === 'erreur' && aDesLiens(lots)) {
    return (
      <div role="status" className={bandeau} style={style}>
        <span>{t('metres_bandeau_erreur')}</span>
        <button type="button" className="btn btn-secondary" onClick={plans.rafraichir}>{t('metres_reessayer')}</button>
      </div>
    );
  }
  if (!bilan || (!bilan.articles && !bilan.refuses)) return null;
  return (
    <div role="status" className={bandeau} style={style}>
      <span>
        {bilan.articles > 0 && t('metres_bandeau_perimes', { count: bilan.articles })}
        {bilan.refuses > 0 && ` ${t('metres_bandeau_refuses', { count: bilan.refuses })}`}
      </span>
      {bilan.articles > 0 && (
        <button type="button" className="btn btn-secondary" onClick={() => onActualiser(bilan.lots)}>{t('metres_actualiser')}</button>
      )}
    </div>
  );
}
