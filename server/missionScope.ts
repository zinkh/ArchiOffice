// Périmètre documentaire d'une mission d'agent et libellés lisibles de sa source.
//
// Une mission rattachée à une affaire ne doit consulter QUE les documents de
// cette affaire. Une mission sans affaire (mail transféré, revue des mails) ne
// consulte que les documents du cabinet qui ne relèvent d'aucune affaire : sans
// ce garde-fou, la recherche parcourait toutes les affaires du cabinet et une
// proposition sur un devis citait les pièces d'un autre marché.

export interface ScopedReference {
  source?: string;
  document_id?: string | null;
  project_id?: string | null;
}

/** Garde les passages du périmètre de la mission. Le référentiel mutualisé n'appartient à aucune affaire. */
export function keepMissionScope<T extends ScopedReference>(
  items: T[],
  missionProjectId: string | null | undefined,
): T[] {
  const project = missionProjectId || null;
  return items.filter(item => {
    if (item.source === 'mutualized') return true;
    const owner = item.project_id || null;
    return owner === project;
  });
}

/**
 * Filtre des références déjà enregistrées (missions antérieures au correctif) :
 * leur affaire est relue dans `documents`. Un document introuvable est écarté.
 */
export async function filterStoredReferences<T extends ScopedReference>(
  db: any,
  tenantId: string,
  missionProjectId: string | null | undefined,
  refs: T[] | null | undefined,
): Promise<T[]> {
  const list = Array.isArray(refs) ? refs : [];
  const ids = [...new Set(list.filter(r => r.source !== 'mutualized' && r.document_id).map(r => String(r.document_id)))];
  if (!ids.length) return list.filter(r => r.source === 'mutualized');
  const { data, error } = await db.from('documents').select('id,project_id')
    .eq('tenant_id', tenantId).in('id', ids);
  if (error) throw error;
  const owners = new Map<string, string | null>();
  for (const doc of (data || []) as any[]) owners.set(String(doc.id), doc.project_id || null);
  return keepMissionScope(
    list
      .filter(r => r.source === 'mutualized' || (r.document_id && owners.has(String(r.document_id))))
      .map(r => (r.source === 'mutualized' ? r : { ...r, project_id: owners.get(String(r.document_id)) ?? null })),
    missionProjectId,
  );
}

export interface MissionSourceLabel {
  subject: string | null;
  sender: string | null;
}

const clip = (value: string, max: number) => (value.length > max ? value.slice(0, max - 1).trimEnd() + '…' : value);

/** Objet et expéditeur lus dans l'en-tête de la source (mail transféré ou revue des mails). */
export function missionSourceLabel(sourceExcerpt: string | null | undefined): MissionSourceLabel {
  const head = String(sourceExcerpt || '').split(/\r?\n/).slice(0, 8);
  let subject: string | null = null;
  let sender: string | null = null;
  for (const line of head) {
    const s = line.match(/(?:^|\s)objet\s*:\s*(.+)$/i);
    if (!subject && s && s[1].trim() && s[1].trim() !== '(sans objet)') subject = clip(s[1].trim(), 140);
    const f = line.match(/^\s*de\s*:\s*(.+)$/i);
    if (!sender && f && f[1].trim()) {
      // « Nom <adresse> » : le nom suffit à reconnaître l'échange.
      const raw = f[1].trim();
      const name = raw.replace(/<[^>]*>/g, '').replace(/["']/g, '').trim();
      sender = clip(name || raw, 80);
    }
  }
  return { subject, sender };
}

/**
 * Vrai si ce mail est déjà classé dans un AUTRE cabinet de la personne. Une même
 * boîte peut être connectée dans deux cabinets : la revue de l'un ne doit pas ouvrir
 * une mission sur un échange qui relève de l'autre, sous peine de mêler les deux.
 */
export async function mailBelongsToOtherCabinet(
  db: any,
  userId: string,
  tenantId: string,
  externalMessageId: string | null | undefined,
): Promise<boolean> {
  const id = String(externalMessageId || '').trim();
  if (!id) return false;
  const { listMemberships } = await import('./tenantMemberships');
  const others = (await listMemberships(db, userId)).map(m => m.tenantId).filter(t => t && t !== tenantId);
  if (!others.length) return false;
  const { data, error } = await db.from('email_links').select('id')
    .in('tenant_id', others).eq('external_message_id', id).limit(1);
  if (error) throw error;
  return (data || []).length > 0;
}
