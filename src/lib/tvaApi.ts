// Client de la TVA mensuelle (server/routes/tva.ts et zohoExpense.ts).
import { apiFetch } from './api';
import type { AchatTva, AlerteTva, MoisTva, RegimeTva } from './tvaMensuelle';

export interface ReglagesTva { regime: RegimeTva; mois_debut: string | null; credit_initial: number }
export interface VueTva {
  annee: number;
  mois: MoisTva[];
  alertes: AlerteTva[];
  reglages: ReglagesTva;
  zoho: { connecte: boolean; org_id: string | null; synced_at: string | null };
}
export interface SaisieEncaissement { invoice_id?: string; date_encaissement: string; montant_ttc: string; montant_tva: string | null }
export type SaisieAchat = Partial<Omit<AchatTva, 'montant_ht' | 'montant_tva' | 'taux_deduction'>> & { montant_ht: string; montant_tva: string; taux_deduction: string };
export interface BilanZohoExpense { lues: number; ajoutees: number; modifiees: number; retirees: number; sans_tva: number; a_relire: number }

const envoyer = <T,>(url: string, method: string, corps?: unknown) =>
  apiFetch<T>(url, { method, ...(corps === undefined ? {} : { body: JSON.stringify(corps) }) });

export const lireTva = (annee: number) => apiFetch<VueTva>(`/api/tva?annee=${annee}`);
export const enregistrerReglagesTva = (r: { regime: RegimeTva; mois_debut: string | null; credit_initial: string }) => envoyer('/api/tva/reglages', 'PUT', r);
export const enregistrerEncaissement = (id: string | null, e: SaisieEncaissement) =>
  envoyer(id ? `/api/tva/encaissements/${id}` : '/api/tva/encaissements', id ? 'PUT' : 'POST', e);
export const enregistrerAchat = (id: string | null, a: SaisieAchat) =>
  envoyer(id ? `/api/tva/achats/${id}` : '/api/tva/achats', id ? 'PUT' : 'POST', a);
export const supprimerLigneTva = (type: 'encaissements' | 'achats', id: string) => envoyer(`/api/tva/${type}/${id}`, 'DELETE');
export const declarerMois = (mois: string, remboursement: number) => envoyer(`/api/tva/declarations/${mois}`, 'POST', { remboursement });
export const rouvrirMois = (mois: string) => envoyer(`/api/tva/declarations/${mois}`, 'DELETE');
export const urlConnexionZohoExpense = () => apiFetch<{ url: string }>('/api/zoho-expense/auth');
export const synchroniserZohoExpense = () => envoyer<BilanZohoExpense>('/api/zoho-expense/sync', 'POST');
export const deconnecterZohoExpense = () => envoyer('/api/zoho-expense/disconnect', 'DELETE');
