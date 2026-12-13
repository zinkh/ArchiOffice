// Dossiers de la GED à accès restreint, côté agents (documents.folder_id, document_folders.restricted).
//
// Un agent n'a pas de rôle : ce qu'il lit part chez un fournisseur d'IA et dans une conversation partagée. Les documents
// d'un dossier restreint (ou d'un de ses sous-dossiers) n'entrent donc JAMAIS dans son contexte, ni dans la recherche
// documentaire, quelle que soit la personne qui l'interroge. La règle côté utilisateur (rôles de direction) est dans
// server/folderRestrictions.ts ; celle-ci en est la version sans exception.

type FolderRow = { id: string; parent_id: string | null; restricted: boolean | null };

const isMissing = (e: any): boolean =>
  ['42P01', '42703', 'PGRST204', 'PGRST205'].includes(e?.code)
  || (/document_folders|restricted/.test(String(e?.message || '')) && /does not exist|schema cache|column/i.test(String(e?.message || '')));

/** Identifiants des dossiers restreints du cabinet, sous-dossiers compris. Vide si la migration n'est pas appliquée. */
export async function restrictedFolderIdsOfTenant(db: any, tenantId: string): Promise<Set<string>> {
  const { data, error } = await db.from('document_folders').select('id, parent_id, restricted').eq('tenant_id', tenantId);
  if (error) {
    if (isMissing(error)) return new Set();
    throw error;
  }
  const rows = (data || []) as FolderRow[];
  const byId = new Map(rows.map(f => [f.id, f]));
  const blocked = new Set<string>();
  for (const folder of rows) {
    const seen = new Set<string>();
    for (let cur: FolderRow | undefined = folder; cur && !seen.has(cur.id); cur = cur.parent_id ? byId.get(cur.parent_id) : undefined) {
      seen.add(cur.id);
      if (cur.restricted) { blocked.add(folder.id); break; }
    }
  }
  return blocked;
}

/** Écarte les documents rangés dans un dossier restreint. */
export function withoutRestrictedDocs<T extends { folder_id?: string | null }>(docs: readonly T[], blocked: ReadonlySet<string>): T[] {
  return blocked.size ? docs.filter(d => !d.folder_id || !blocked.has(d.folder_id)) : [...docs];
}
