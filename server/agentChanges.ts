// Journal des écritures d'agent dans le CCTP et le DPGF (table agent_changes,
// supabase/migrate_agent_changes.sql). Chaque écriture garde l'état AVANT du document et
// l'empreinte de l'état APRÈS : « annuler » ne restaure l'état avant que si le document
// n'a pas bougé depuis (sinon on écraserait la saisie d'une personne).
import { createHash } from 'node:crypto';

export type AgentChangeResource = 'cctp' | 'dpgf';

/** Au-delà, le document n'est pas copié : la modification reste journalisée mais ne s'annule pas. */
export const MAX_SNAPSHOT_CHARS = 4_000_000;
/** Une modification vieille de plus de ce nombre de jours n'est plus proposée. */
export const PENDING_MAX_AGE_DAYS = 14;
export const MAX_PENDING_CHANGES = 50;

export const hashDocument = (raw: string): string => createHash('sha1').update(raw).digest('hex');

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');

/** Résumé court, lisible dans un toast, de l'opération demandée par l'agent. */
export function summarizeOperation(resource: AgentChangeResource, operation: any): string {
  const label = resource === 'cctp' ? 'CCTP' : 'DPGF';
  const actions: Record<string, string> = {
    set_texte: 'texte remplacé', append_texte: 'texte complété', add_articles: 'articles ajoutés',
    add_lignes: 'lignes ajoutées', update_ligne: 'ligne modifiée', delete_ligne: 'ligne supprimée',
  };
  const verbe = actions[text(operation?.action)] || text(operation?.action) || 'modifié';
  const where = [text(operation?.lot) && `lot ${text(operation.lot)}`, text(operation?.chapitre) && `chapitre ${text(operation.chapitre)}`,
    text(operation?.numero) && `n° ${text(operation.numero)}`].filter(Boolean).join(', ');
  const n = Array.isArray(operation?.lignes) ? operation.lignes.length : Array.isArray(operation?.articles) ? operation.articles.length : 0;
  return `${label} : ${verbe}${n > 1 ? ` (${n})` : ''}${where ? `, ${where}` : ''}`.slice(0, 300);
}

/**
 * Journalise une écriture d'agent. Meilleur effort : l'écriture est déjà faite, et une instance sans la
 * table (migration non jouée) ne doit pas la faire échouer. Rend l'identifiant, ou null.
 */
export async function recordAgentChange(db: any, input: {
  tenantId: string; userId: string; projectId: string; resource: AgentChangeResource;
  action: string; summary: string; before: string; after: string;
}): Promise<string | null> {
  try {
    const { data, error } = await db.from('agent_changes').insert({
      tenant_id: input.tenantId, user_id: input.userId, project_id: input.projectId,
      resource: input.resource, action: input.action.slice(0, 80), summary: input.summary,
      before_data: input.before.length <= MAX_SNAPSHOT_CHARS ? input.before : null,
      after_hash: hashDocument(input.after), status: 'pending', created_at: new Date().toISOString(),
    }).select('id').single();
    if (error) throw error;
    return data?.id ?? null;
  } catch (e) {
    console.error('[agent_changes] journalisation impossible (migration jouée ?)', (e as any)?.message ?? e);
    return null;
  }
}
