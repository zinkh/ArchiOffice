// Contexte des mesures de plans, sans accès réseau : la fenêtre de métré s'en sert aussi hors de l'onglet PRO.
import { createContext, useContext } from 'react';
import type { LotAffaire } from '../../lib/metresApi';
import type { MesurePlan } from '../../lib/metreLiaison';

export interface MesuresPlans {
  etat: 'inactif' | 'chargement' | 'pret' | 'erreur';
  mesures: MesurePlan[];
  lots: LotAffaire[];
  rafraichir: () => void;
}

export const MesuresContext = createContext<MesuresPlans | null>(null);
export const useMesuresContext = () => useContext(MesuresContext);
