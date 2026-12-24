// Répartition type d'un contrat MOE : celle d'un contrat neuf, et celle du contrat créé à
// l'acceptation d'une proposition sans répartition d'honoraires. Partagée écran / serveur.
import type { ContratMOEMission } from '../types';

export const DEFAULT_CONTRAT_MISSIONS: ContratMOEMission[] = [
  { id: 'esquisse',  name: 'Esquisse (ESQ)',           pct: 10, incluse: true,  category: 'base' },
  { id: 'aps',       name: 'Avant-Projet Sommaire (APS)', pct: 12, incluse: true, category: 'base' },
  { id: 'apd',       name: 'Avant-Projet Détaillé (APD)', pct: 14, incluse: true, category: 'base' },
  { id: 'pro',       name: 'Projet (PRO)',              pct: 18, incluse: true,  category: 'base' },
  { id: 'act',       name: 'Assistance Contrats de Travaux (ACT)', pct: 7, incluse: true, category: 'base' },
  { id: 'visa',      name: 'Visa',                     pct: 7,  incluse: true,  category: 'exe' },
  { id: 'det',       name: 'Direction de l\'Exécution des Travaux (DET)', pct: 25, incluse: true, category: 'exe' },
  { id: 'aor',       name: 'Assistance aux Opérations de Réception (AOR)', pct: 7, incluse: true, category: 'exe' },
  { id: 'opc',       name: 'OPC',                      pct: 0,  incluse: false, category: 'complementaire' },
  { id: 'diag',      name: 'Diagnostic',               pct: 0,  incluse: false, category: 'complementaire' },
];
