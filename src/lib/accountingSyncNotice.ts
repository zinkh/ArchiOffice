/** Retour du connecteur comptable à la création d'une facture (`accounting_sync`, server/invoiceAccountingSync.ts). */
export interface AccountingSyncResult { ok?: boolean; error?: string | null; warning?: string | null }

/** Ce qu'il faut dire à la personne : envoi en échec, ou total différent chez le connecteur ; null si tout va bien. */
export const accountingSyncProblem = (sync: AccountingSyncResult | null | undefined): string | null =>
  (!sync ? null : sync.ok === false ? sync.error || '' : sync.warning || null);
