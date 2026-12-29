// Regroupement des activités similaires du flux (page Notifications et widget du
// tableau de bord) : même auteur, même action, même affaire et moins de
// GROUP_GAP_MS entre deux activités consécutives. Purement un affichage : chaque
// activité garde sa ligne en base, ses mentions j'aime et son état lu ou non lu.

export const GROUP_GAP_MS = 10 * 60 * 1000;

export interface GroupableItem {
  id: string;
  kind: 'activity' | 'post';
  user_name: string;
  user_id?: string;
  action?: string;
  target?: string;
  project_id?: string | null;
  project_name?: string | null;
  created_at: string;
  likes_count: number;
  liked: boolean;
  unread?: boolean;
}

export type GroupVerb = 'added' | 'created' | 'deleted' | 'updated';

/** `null` quand la phrase n'est pas reconnue : seules les répétitions à l'identique sont alors regroupées. */
export interface ActionPattern { verb: GroupVerb; noun: string }

export interface FeedLine<T extends GroupableItem> {
  /** Stable quand de nouvelles activités rejoignent le groupe (identifiant de la plus ancienne). */
  key: string;
  /** L'élément à afficher : l'élément lui-même, ou un résumé du groupe (dates, j'aime, non lu). */
  item: T;
  /** De la plus récente à la plus ancienne ; un seul élément hors groupe. */
  members: T[];
  pattern: ActionPattern | null;
  unreadCount: number;
}

const VERBS: Record<string, GroupVerb> = {
  Ajout: 'added',
  Création: 'created',
  Enregistrement: 'created',
  Suppression: 'deleted',
  Modification: 'updated',
};

// Libellé figé en base (appels à logActivity côté serveur) → clé i18n `notif_noun_*`.
const NOUNS: Record<string, string> = {
  document: 'document',
  lien: 'link',
  contact: 'contact',
  projet: 'project',
  tâche: 'task',
  réserve: 'reserve',
  'réserve GPA': 'gpa_reserve',
  observation: 'observation',
  'note de chantier': 'site_note',
  'compte-rendu de chantier': 'site_report',
  réunion: 'meeting',
  devis: 'proposal',
  facture: 'invoice',
  courrier: 'mail',
  CCTP: 'cctp',
  'ordre de service': 'service_order',
  "appel d'offres": 'tender',
};

const ACTION_RE = /^(\p{L}+) (?:du |de la |de l['’])(.+?)(?= N° | "| \(|$)/u;

export function parseAction(action: string): ActionPattern | null {
  const match = ACTION_RE.exec(action);
  if (!match) return null;
  const verb = VERBS[match[1]];
  const noun = NOUNS[match[2]];
  return verb && noun ? { verb, noun } : null;
}

function groupKey(item: GroupableItem, pattern: ActionPattern | null): string {
  const what = pattern ? [pattern.verb, pattern.noun] : [item.action, item.target || ''];
  return JSON.stringify([item.user_id || item.user_name, item.project_id || null, ...what]);
}

function toLine<T extends GroupableItem>(members: T[], pattern: ActionPattern | null): FeedLine<T> {
  const unreadCount = members.filter(m => m.unread).length;
  if (members.length === 1) return { key: members[0].id, item: members[0], members, pattern, unreadCount };
  const key = `group:${members[members.length - 1].id}`;
  const item: T = {
    ...members[0],
    id: key,
    likes_count: members.reduce((sum, m) => sum + m.likes_count, 0),
    liked: members.some(m => m.liked),
    unread: unreadCount > 0,
  };
  return { key, item, members, pattern, unreadCount };
}

/** `items` est trié du plus récent au plus ancien ; un groupe prend la place de son activité la plus récente. */
export function groupFeedItems<T extends GroupableItem>(items: T[]): FeedLine<T>[] {
  const lines: { members: T[]; pattern: ActionPattern | null }[] = [];
  const open = new Map<string, T[]>();
  for (const item of items) {
    if (item.kind !== 'activity' || !item.action) {
      lines.push({ members: [item], pattern: null });
      continue;
    }
    const pattern = parseAction(item.action);
    const key = groupKey(item, pattern);
    const members = open.get(key);
    const last = members?.[members.length - 1];
    if (members && last && Date.parse(last.created_at) - Date.parse(item.created_at) <= GROUP_GAP_MS) {
      members.push(item);
      continue;
    }
    const started = [item];
    open.set(key, started);
    lines.push({ members: started, pattern });
  }
  return lines.map(l => toLine(l.members, l.pattern));
}

/**
 * Activités à basculer quand on aime (ou n'aime plus) une ligne. Sur un groupe, le
 * j'aime est porté par une seule activité, la plus ancienne, pour compter une fois
 * par personne ; le retirer enlève tous ceux que la personne avait posés.
 */
export function likeTargets<T extends GroupableItem>(line: FeedLine<T>): T[] {
  const liked = line.members.filter(m => m.liked);
  return liked.length > 0 ? liked : [line.members[line.members.length - 1]];
}
