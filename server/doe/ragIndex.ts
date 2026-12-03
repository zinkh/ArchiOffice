// Indexation des documents du DOE dans la base de connaissances (RAG privé, `rag_documents`).
//
// Un déclencheur SQL met TOUT document en file à son dépôt ; pour un DOE, l'indexeur
// (`server/rag/worker.ts`) vérifie d'abord ici que le dossier de l'entreprise est visé, sinon
// la ligne passe à `waiting` (migration `migrate_doe_rag_waiting.sql`) sans rien lire. Émettre un
// visa ou changer l'avis d'un document relance `synchroniserIndexDoe`, qui met en file les documents
// devenus indexables et retire de l'index ceux qui ne le sont plus (visa défavorable plus récent,
// avis changé). Au meilleur effort : une instance non migrée ne bloque jamais l'atelier.
import { documentIndexable } from '../../src/lib/doeAtelier';

export const cleEntrepriseDoc = (d: { contact_id?: string | null; contact_name?: string | null }): string =>
  String(d.contact_id || d.contact_name || '').trim();

async function dernierVisa(db: any, tenantId: string, projectId: string, cle: string) {
  const { data, error } = await db.from('doe_visas').select('avis, issued_at')
    .eq('tenant_id', tenantId).eq('project_id', projectId).eq('entreprise_key', cle)
    .order('issued_at', { ascending: false }).limit(1);
  if (error) return null;
  return ((data as any[]) || [])[0] ?? null;
}

/** Vrai si le document peut entrer dans l'index : tout document hors DOE, sinon dossier visé. */
export async function indexableDoe(db: any, tenantId: string, doc: any): Promise<boolean> {
  if (doc.doc_type !== 'DOE') return true;
  const cle = cleEntrepriseDoc(doc);
  if (!cle || !doc.project_id) return false;
  return documentIndexable(doc, await dernierVisa(db, tenantId, doc.project_id, cle));
}

/** Met en file les documents DOE d'une entreprise devenus indexables, et retire les autres de l'index. */
export async function synchroniserIndexDoe(
  db: any, tenantId: string, projectId: string, entrepriseKey: string,
): Promise<{ misEnFile: number; retires: number }> {
  const resultat = { misEnFile: 0, retires: 0 };
  try {
    const { data: docs, error } = await db.from('documents').select('id, uploaded_at, validation_status, contact_id, contact_name')
      .eq('tenant_id', tenantId).eq('project_id', projectId).eq('doc_type', 'DOE');
    if (error) return resultat;
    const visa = await dernierVisa(db, tenantId, projectId, entrepriseKey);
    const maintenant = new Date().toISOString();
    for (const doc of ((docs as any[]) || []).filter(d => cleEntrepriseDoc(d) === entrepriseKey)) {
      if (documentIndexable(doc, visa)) {
        const { data } = await db.from('rag_documents')
          .update({ status: 'queued', attempts: 0, next_attempt_at: maintenant, lease_until: null, updated_at: maintenant })
          .eq('tenant_id', tenantId).eq('document_id', doc.id).eq('status', 'waiting').select('id');
        resultat.misEnFile += ((data as any[]) || []).length;
      } else {
        const { data } = await db.from('rag_documents')
          .update({ status: 'waiting', lease_until: null, updated_at: maintenant })
          .eq('tenant_id', tenantId).eq('document_id', doc.id).in('status', ['indexed', 'queued', 'failed']).select('id');
        for (const ligne of (data as any[]) || []) {
          await db.from('rag_chunks').delete().eq('tenant_id', tenantId).eq('rag_document_id', ligne.id);
          resultat.retires += 1;
        }
      }
    }
  } catch (e: any) {
    console.warn('[doe] synchronisation de l\'index impossible :', e?.message);
  }
  return resultat;
}
