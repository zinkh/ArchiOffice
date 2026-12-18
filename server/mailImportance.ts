// ── Apprentissage de l'importance des mails, par expéditeur ─────────────────
// La revue matinale (server/agentMailReview.ts) ne crée plus de brouillon : chaque
// mail qui attend une réponse devient une MISSION à valider. Ce que la personne fait
// de ces missions est le signal d'apprentissage, par expéditeur et par personne :
//   - réponse envoyée ou tâche validée  → `answered` (l'expéditeur compte) ;
//   - mission annulée                   → `dismissed` (proposition jugée inutile).
// Le verdict qui en découle est donné au modèle à la revue suivante, et un
// expéditeur dont les propositions sont toujours écartées est retiré avant même
// l'appel au modèle. Rien n'est définitif : la personne remet un expéditeur à zéro
// depuis /settings (GET/DELETE /api/agent-mail-review/senders).

export type SenderVerdict = 'importante' | 'faible' | 'ecarte' | 'inconnue';
export type SenderFeedback = 'proposed' | 'answered' | 'dismissed';

export interface SenderStat {
  id?: string;
  sender: string;
  proposed: number;
  answered: number;
  dismissed: number;
  last_feedback_at?: string | null;
}

const TABLE = 'mail_sender_importance';
/** Annulations sans aucune réponse au-delà desquelles l'expéditeur n'est plus proposé. */
const DISMISS_TO_SKIP = 3;
/** Réponses à partir desquelles un expéditeur est jugé important. */
const ANSWERS_FOR_IMPORTANT = 2;

/** Adresse normalisée d'un en-tête `Nom <adresse>` ou d'une adresse seule ; null si illisible. */
export function normalizeSender(from: string | null | undefined): string | null {
  const raw = String(from || '');
  const angled = raw.match(/<([^<>\s@]+@[^<>\s@]+)>/);
  const bare = raw.match(/[^<>\s@,;"']+@[^<>\s@,;"']+\.[a-z]{2,}/i);
  const address = (angled?.[1] || bare?.[0] || '').trim().toLowerCase();
  return address || null;
}

/** Ce que l'historique dit d'un expéditeur. Sans historique : inconnue, aucun effet. */
export function senderVerdict(stat: SenderStat | null | undefined): SenderVerdict {
  if (!stat) return 'inconnue';
  const answered = stat.answered || 0;
  const dismissed = stat.dismissed || 0;
  if (answered === 0 && dismissed >= DISMISS_TO_SKIP) return 'ecarte';
  if (answered >= ANSWERS_FOR_IMPORTANT && answered >= dismissed) return 'importante';
  if (dismissed > answered) return 'faible';
  return 'inconnue';
}

/** Ligne donnée au modèle avec chaque mail ; rien quand l'historique ne dit rien. */
export function senderHint(stat: SenderStat | null | undefined): string | null {
  const verdict = senderVerdict(stat);
  if (!stat || verdict === 'inconnue' || verdict === 'ecarte') return null;
  const facts = `${stat.answered} réponse${stat.answered > 1 ? 's' : ''} donnée${stat.answered > 1 ? 's' : ''}, ` +
    `${stat.dismissed} proposition${stat.dismissed > 1 ? 's' : ''} écartée${stat.dismissed > 1 ? 's' : ''}`;
  return verdict === 'importante'
    ? `Historique de l'expéditeur : habituellement important pour la personne (${facts}).`
    : `Historique de l'expéditeur : ses mails restent souvent sans suite (${facts}). Ne le retiens que si la demande est claire.`;
}

/** Statistiques des expéditeurs donnés, pour une personne dans un cabinet. Meilleur effort : vide en cas d'erreur. */
export async function loadSenderStats(
  db: any, tenantId: string, userId: string, senders: Array<string | null>,
): Promise<Map<string, SenderStat>> {
  const wanted = [...new Set(senders.filter((s): s is string => !!s))];
  const out = new Map<string, SenderStat>();
  if (!wanted.length) return out;
  try {
    const { data, error } = await db.from(TABLE).select('*')
      .eq('tenant_id', tenantId).eq('user_id', userId).in('sender', wanted);
    if (error) throw error;
    for (const row of (data || []) as SenderStat[]) out.set(row.sender, row);
  } catch (e: any) {
    console.warn('[mailImportance] lecture impossible :', e?.message || e);
  }
  return out;
}

/** Ajoute un signal à l'historique d'un expéditeur. Meilleur effort : un échec ne bloque jamais l'action. */
export async function recordSenderFeedback(
  db: any, tenantId: string, userId: string, sender: string | null, kind: SenderFeedback,
): Promise<void> {
  if (!sender) return;
  try {
    const now = new Date().toISOString();
    const { data: existing, error } = await db.from(TABLE).select('*')
      .eq('tenant_id', tenantId).eq('user_id', userId).eq('sender', sender).maybeSingle();
    if (error) throw error;
    if (existing) {
      const { error: updateError } = await db.from(TABLE).update({
        [kind]: (existing[kind] || 0) + 1,
        ...(kind === 'proposed' ? {} : { last_feedback_at: now }),
        updated_at: now,
      }).eq('id', existing.id).eq('tenant_id', tenantId);
      if (updateError) throw updateError;
      return;
    }
    const { error: insertError } = await db.from(TABLE).insert({
      tenant_id: tenantId, user_id: userId, sender,
      proposed: kind === 'proposed' ? 1 : 0,
      answered: kind === 'answered' ? 1 : 0,
      dismissed: kind === 'dismissed' ? 1 : 0,
      last_feedback_at: kind === 'proposed' ? null : now,
    });
    if (insertError) throw insertError;
  } catch (e: any) {
    console.warn('[mailImportance] signal non enregistré (' + kind + ') :', e?.message || e);
  }
}

/** Expéditeur d'une mission issue de la revue des mails (ligne « De : » de la source), sinon null. */
export function reviewMissionSender(mission: { source_ref?: string | null; source_excerpt?: string | null }): string | null {
  if (!String(mission?.source_ref || '').startsWith('review:')) return null;
  const line = String(mission.source_excerpt || '').split(/\r?\n/).find(l => /^\s*de\s*:/i.test(l));
  return line ? normalizeSender(line.replace(/^\s*de\s*:/i, '')) : null;
}

/** Signal tiré du sort d'une mission de la revue des mails (validée, envoyée ou annulée). */
export async function recordMissionFeedback(db: any, mission: any, kind: 'answered' | 'dismissed'): Promise<void> {
  const sender = reviewMissionSender(mission);
  if (!sender || !mission?.tenant_id || !mission?.created_by) return;
  await recordSenderFeedback(db, mission.tenant_id, mission.created_by, sender, kind);
}
