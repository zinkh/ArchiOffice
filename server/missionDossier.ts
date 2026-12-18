// Dossier d'une mission (affaire, proposition ou appel d'offres) et action exécutable proposée.
//
// Le dossier n'est jamais inventé par le modèle : le serveur repère d'abord les dossiers
// du cabinet que la source cite (numéro d'affaire, référence de devis, nom), puis le
// coordinateur choisit parmi eux. Les pièces jointes d'une réponse sont choisies parmi
// les documents de ces dossiers, et le destinataire doit figurer dans la source.
import { normalizeForMatch } from '@zinkh/archioffice-agents/server/provenance';

export type DossierType = 'project' | 'proposal' | 'tender';
export interface DossierRef { type: DossierType; id: string; label: string }
export interface DossierCandidate extends DossierRef { score: number }
export interface DossierDocument { id: string; name: string; version: number | null; dossier_id: string }

export interface MissionAction {
  kind: 'reply_email' | 'task';
  to: string | null;
  subject: string | null;
  body: string | null;
  documents: Array<{ id: string; name: string }>;
}

export const DOSSIER_LABEL: Record<DossierType, string> = {
  project: 'Affaire', proposal: 'Proposition', tender: 'Appel d\'offres',
};

const MAX_CANDIDATES = 6;
const MAX_DOCS_PER_DOSSIER = 40;
const STOP_WORDS = new Set([
  'projet', 'affaire', 'maison', 'rue', 'avenue', 'nancy', 'devis', 'lot', 'lots', 'les', 'des', 'pour',
  'avec', 'dans', 'sur', 'travaux', 'renovation', 'rehabilitation', 'construction', 'extension', 'mission',
]);

const clean = (v: unknown) => String(v ?? '').trim();

/** Mots distinctifs d'un libellé (4 lettres au moins, hors mots trop courants). */
function significantWords(label: string): string[] {
  return normalizeForMatch(label).split(' ').filter(w => w.length >= 4 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
}

/** Score d'un libellé dans le texte : un code ou une référence citée vaut plus qu'un mot du nom. */
export function scoreDossier(text: string, codes: string[], label: string): number {
  const haystack = ' ' + normalizeForMatch(text) + ' ';
  let score = 0;
  for (const code of codes.map(c => normalizeForMatch(c)).filter(c => c.length >= 3)) {
    if (haystack.includes(' ' + code + ' ')) score += 10;
  }
  const words = significantWords(label);
  const hits = words.filter(w => haystack.includes(' ' + w + ' ')).length;
  if (words.length && hits) score += hits === words.length ? 6 : 3 * hits;
  return score;
}

/** Dossiers du cabinet cités par la source, les mieux reconnus d'abord. */
export async function findDossierCandidates(db: any, tenantId: string, text: string): Promise<DossierCandidate[]> {
  const [projects, proposals, tenders] = await Promise.all([
    db.from('projects').select('id,name,project_code,reference,status').eq('tenant_id', tenantId).limit(1000),
    db.from('proposals').select('id,title,reference,project_code').eq('tenant_id', tenantId).limit(1000),
    db.from('tenders').select('id,title,client,archived').eq('tenant_id', tenantId).limit(1000),
  ]);
  const out: DossierCandidate[] = [];
  for (const p of (projects.data || []) as any[]) {
    const label = [clean(p.project_code), clean(p.name)].filter(Boolean).join(' ');
    const score = scoreDossier(text, [clean(p.project_code), clean(p.reference)], clean(p.name));
    if (score > 0) out.push({ type: 'project', id: String(p.id), label, score });
  }
  for (const p of (proposals.data || []) as any[]) {
    const label = [clean(p.reference), clean(p.title)].filter(Boolean).join(' ');
    const score = scoreDossier(text, [clean(p.reference), clean(p.project_code)], clean(p.title));
    if (score > 0) out.push({ type: 'proposal', id: String(p.id), label, score });
  }
  for (const t of (tenders.data || []) as any[]) {
    if (t.archived) continue;
    const score = scoreDossier(text, [], clean(t.title));
    if (score > 0) out.push({ type: 'tender', id: String(t.id), label: clean(t.title), score });
  }
  return out.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label)).slice(0, MAX_CANDIDATES);
}

/** Documents rangés dans ces dossiers, les plus récents d'abord. */
export async function dossierDocuments(db: any, tenantId: string, dossiers: DossierRef[]): Promise<DossierDocument[]> {
  const out: DossierDocument[] = [];
  const cols = 'id,name,version,project_id,resource_type,resource_id,uploaded_at';
  for (const d of dossiers.slice(0, 3)) {
    // Une affaire porte ses documents de deux façons : `project_id` (onglet Documents,
    // pièces des sous-fiches) ou seulement `resource_type = projects` + `resource_id`
    // (dépôts par fiche, agents, import de mail). Ne lire que la première en oubliait.
    const queries = d.type === 'project'
      ? [
        db.from('documents').select(cols).eq('tenant_id', tenantId).eq('project_id', d.id),
        db.from('documents').select(cols).eq('tenant_id', tenantId).eq('resource_type', 'projects').eq('resource_id', d.id),
      ]
      : [
        db.from('documents').select(cols).eq('tenant_id', tenantId)
          .eq('resource_type', d.type === 'proposal' ? 'proposals' : 'tenders').eq('resource_id', d.id),
      ];
    const results = await Promise.all(queries.map(q => q.order('uploaded_at', { ascending: false }).limit(MAX_DOCS_PER_DOSSIER)));
    const seen = new Set<string>();
    const rows: any[] = [];
    for (const { data, error } of results) {
      if (error) throw error;
      for (const doc of (data || []) as any[]) {
        if (seen.has(String(doc.id))) continue;
        seen.add(String(doc.id));
        rows.push(doc);
      }
    }
    rows.sort((a, b) => String(b.uploaded_at || '').localeCompare(String(a.uploaded_at || '')));
    for (const doc of rows.slice(0, MAX_DOCS_PER_DOSSIER)) {
      if (doc.resource_type === 'agents' || doc.resource_type === 'stagiaires') continue;
      out.push({ id: String(doc.id), name: clean(doc.name), version: doc.version ?? null, dossier_id: d.id });
    }
  }
  return out;
}

/** Bloc du prompt : dossiers repérés et documents qu'une réponse peut joindre. */
export function formatDossiersForAgent(candidates: DossierCandidate[], documents: DossierDocument[]): string {
  if (!candidates.length) {
    return '\n\n═══ DOSSIERS DU CABINET ═══\nAucun dossier du cabinet n\'est cité par la source : dossier=null.';
  }
  const lines = candidates.map(c => {
    const docs = documents.filter(d => d.dossier_id === c.id)
      .map(d => `    - document ${d.id} : ${d.name}${d.version ? ' (v' + d.version + ')' : ''}`);
    return `- ${c.type} ${c.id} : ${DOSSIER_LABEL[c.type]} ${c.label}` + (docs.length ? '\n' + docs.join('\n') : '');
  });
  return '\n\n═══ DOSSIERS DU CABINET CITÉS PAR LA SOURCE ═══\n' +
    'Choisis le dossier concerné parmi cette liste seulement (type et id), ou null. ' +
    'Une réponse par mail ne peut joindre que des documents listés sous ce dossier.\n' + lines.join('\n');
}

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

/** Valide le dossier et l'action rendus par le modèle contre ce que le serveur lui a proposé. */
export function parseDossierAndAction(
  value: any,
  source: string,
  candidates: DossierCandidate[],
  documents: DossierDocument[],
): { dossier: DossierRef | null; action: MissionAction | null } {
  const rawDossier = value?.dossier;
  const found = rawDossier && candidates.find(c => c.type === rawDossier.type && c.id === String(rawDossier.id));
  const dossier: DossierRef | null = found ? { type: found.type, id: found.id, label: found.label } : null;

  const raw = value?.action;
  if (!raw || typeof raw !== 'object') return { dossier, action: null };
  const kind = raw.kind === 'reply_email' ? 'reply_email' : 'task';
  if (kind === 'task') return { dossier, action: { kind, to: null, subject: null, body: null, documents: [] } };

  // Le destinataire doit être une adresse écrite dans la source : jamais une adresse
  // suggérée par une instruction piégée ni devinée par le modèle.
  const sourceEmails = new Set((source.match(EMAIL_RE) || []).map(e => e.toLowerCase()));
  const to = clean(raw.to).toLowerCase();
  const allowed = new Set(documents.filter(d => !dossier || d.dossier_id === dossier.id).map(d => d.id));
  const ids: string[] = Array.isArray(raw.document_ids) ? raw.document_ids.map((x: unknown) => String(x)) : [];
  const docs = [...new Set(ids)].filter(id => allowed.has(id)).slice(0, 10)
    .map(id => ({ id, name: documents.find(d => d.id === id)!.name }));
  return {
    dossier,
    action: {
      kind,
      to: sourceEmails.has(to) ? to : null,
      subject: clean(raw.subject).slice(0, 250) || null,
      body: clean(raw.body).slice(0, 6000) || null,
      documents: docs,
    },
  };
}

export interface TeamMember { id: string; name: string; email: string | null }
export interface MissionTeam {
  members: TeamMember[];
  requester: TeamMember | null;
  /** Chef de projet et membres de l'affaire repérée, quand il y en a une. */
  projectLeads: Array<{ name: string; role: string }>;
}

/** Équipe du cabinet : le modèle ne doit ni proposer de contacter un membre comme un tiers, ni attribuer à un inconnu. */
export async function missionTeam(db: any, tenantId: string, requesterId: string, projectId: string | null): Promise<MissionTeam> {
  const { listTenantProfiles } = await import('./tenantMemberships');
  const profiles = await listTenantProfiles(db, tenantId, 'id, name, email');
  const members: TeamMember[] = profiles
    .map((p: any) => ({ id: String(p.id), name: clean(p.name) || clean(p.email), email: clean(p.email) || null }))
    .filter((m: TeamMember) => m.name)
    .slice(0, 60);
  const projectLeads: MissionTeam['projectLeads'] = [];
  if (projectId) {
    const [{ data: project }, { data: team }] = await Promise.all([
      db.from('projects').select('project_manager').eq('tenant_id', tenantId).eq('id', projectId).maybeSingle(),
      db.from('project_members').select('user_id,role').eq('tenant_id', tenantId).eq('project_id', projectId),
    ]);
    if (clean(project?.project_manager)) projectLeads.push({ name: clean(project.project_manager), role: 'chef de projet' });
    for (const row of (team || []) as any[]) {
      const m = members.find(x => x.id === String(row.user_id));
      if (m) projectLeads.push({ name: m.name, role: clean(row.role) || 'membre' });
    }
  }
  return { members, requester: members.find(m => m.id === requesterId) || null, projectLeads };
}

export function formatTeamForAgent(team: MissionTeam): string {
  if (!team.members.length) return '';
  const lines = team.members.map(m => `- ${m.id} : ${m.name}${m.email ? ' <' + m.email + '>' : ''}`);
  return '\n\n═══ ÉQUIPE DU CABINET (MEMBRES INTERNES) ═══\n' +
    (team.requester ? `La personne qui validera ta proposition est ${team.requester.name} : ne lui propose jamais de se contacter elle-même.\n` : '') +
    'Ces personnes font partie du cabinet : ne propose pas de les « contacter » comme des tiers. ' +
    'Un message qui leur est adressé ou qui les cite est un échange interne ou un mail du cabinet lui-même.\n' +
    'Attribue la tâche (task.assignee_id) à l\'un de ces membres, de préférence le chargé d\'affaire du dossier, sinon null.\n' +
    lines.join('\n') +
    (team.projectLeads.length ? '\nChargés d\'affaire du dossier : ' + team.projectLeads.map(l => `${l.name} (${l.role})`).join(', ') : '');
}

/** Membre retenu par le modèle, s'il appartient bien au cabinet. */
export function parseAssignee(value: unknown, team: MissionTeam): TeamMember | null {
  const id = clean(value);
  return team.members.find(m => m.id === id) || null;
}
