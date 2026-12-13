// Dossiers de la GED à accès restreint (document_folders.restricted, supabase/migrate_document_folders_restricted.sql).
// Un document rangé dans un dossier restreint, ou dans l'un de ses sous-dossiers, n'existe pas pour les rôles qui ne
// sont pas de direction : même règle que les pièces des stagiaires (404 plutôt que 403, pour ne rien révéler).
import { restrictedFolderIds, type DocFolder } from '../src/lib/gedFolders';

/** Rôles qui voient et modifient les dossiers restreints : gérant (admin), manager et chef de projet. */
const FOLDER_RESTRICTION_ROLES = new Set(['admin', 'manager', 'pm']);
export const canSeeRestrictedFolders = (role: string | null | undefined): boolean => !!role && FOLDER_RESTRICTION_ROLES.has(role);

const isMissing = (e: any): boolean =>
  ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(e?.code)
  || (/document_folders|restricted/.test(String(e?.message || '')) && /does not exist|schema cache|column/i.test(String(e?.message || '')));

/**
 * Identifiants des dossiers interdits à ce rôle. Vide pour un rôle de direction, et sur une instance dont la base
 * n'a pas encore la migration (aucune restriction n'existe alors).
 */
export async function blockedFolderIds(db: any, tenantId: string, role: string | null | undefined): Promise<Set<string>> {
  if (canSeeRestrictedFolders(role)) return new Set();
  const { data, error } = await db.from('document_folders').select('id, project_id, phase, parent_id, name, restricted').eq('tenant_id', tenantId);
  if (error) {
    if (isMissing(error)) return new Set();
    throw error;
  }
  return restrictedFolderIds((data || []) as DocFolder[]);
}

/** Le document est-il dans un dossier interdit ? */
export const isDocumentBlocked = (doc: { folder_id?: string | null } | null | undefined, blocked: ReadonlySet<string>): boolean =>
  !!doc?.folder_id && blocked.has(doc.folder_id);
