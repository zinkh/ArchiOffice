// Personnes à qui confier une tâche décidée en réunion (notes de réunion, src/components/reunions/) :
// l'équipe du projet de la réunion, les entreprises titulaires de ses lots et ses cotraitants.
// Réunion sans projet (visite de candidature ou de proposition) : l'équipe du cabinet seule.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { listTenantMemberIds } from '../tenantMemberships';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

export interface TaskAssigneeOption {
  /** Membre : id du profil. Entreprise et cotraitant : id de la fiche contact. */
  id: string;
  label: string;
  /** « Lot 08 Électricité », spécialité du cotraitant, fonction du membre. */
  detail: string;
}

export interface MeetingTaskAssignees {
  project_id: string | null;
  membres: TaskAssigneeOption[];
  entreprises: TaskAssigneeOption[];
  cotraitants: TaskAssigneeOption[];
}

const MISSING_TABLE = /does not exist|schema cache|42P01/i;

/** Lecture tolérante : une table absente d'une instance ancienne donne une liste vide. */
async function rows(query: PromiseLike<{ data: any[] | null; error: any }>): Promise<any[]> {
  const { data, error } = await query;
  if (error) {
    if (MISSING_TABLE.test(String(error.message || error.code || ''))) return [];
    throw error;
  }
  return data || [];
}

export function contactLabel(c: { company_name?: string | null; first_name?: string | null; last_name?: string | null } | undefined): string {
  if (!c) return '';
  const person = [c.first_name, c.last_name].filter(Boolean).join(' ').trim();
  return (c.company_name || '').trim() || person;
}

const byLabel = (a: TaskAssigneeOption, b: TaskAssigneeOption) => a.label.localeCompare(b.label, 'fr');

export async function loadMeetingTaskAssignees(supabaseAdmin: any, tenantId: string, projectId: string | null): Promise<Omit<MeetingTaskAssignees, 'project_id'>> {
  const scoped = (table: string) => tenantScopedFrom(supabaseAdmin, tenantId, table);

  // Équipe : les membres du projet s'il en a, sinon tout le cabinet (beaucoup d'affaires n'ont pas d'équipe déclarée).
  const tenantMemberIds = await listTenantMemberIds(supabaseAdmin, tenantId);
  const projectMemberIds = projectId
    ? (await rows(scoped('project_members').select('user_id').eq('project_id', projectId))).map(r => String(r.user_id))
    : [];
  const memberIds = projectMemberIds.filter(id => tenantMemberIds.includes(id));
  const ids = memberIds.length ? memberIds : tenantMemberIds;
  const profiles = ids.length
    ? await rows(supabaseAdmin.from('profiles').select('id, name, email, job_title').in('id', ids))
    : [];
  const membres = profiles
    .map(p => ({ id: String(p.id), label: String(p.name || p.email || '').trim(), detail: String(p.job_title || '') }))
    .filter(m => m.label)
    .sort(byLabel);

  if (!projectId) return { membres, entreprises: [], cotraitants: [] };

  const [lots, cotraitantRows] = await Promise.all([
    rows(scoped('project_lots').select('id, lot_number, lot_title, contact_id').eq('project_id', projectId)),
    rows(scoped('project_cotraitants').select('id, specialty, contact_id').eq('project_id', projectId)),
  ]);
  const contactIds = [...new Set([...lots, ...cotraitantRows].map(r => r.contact_id).filter(Boolean))];
  const contacts = contactIds.length
    ? await rows(scoped('contacts').select('id, first_name, last_name, company_name').in('id', contactIds))
    : [];
  const contactById = new Map(contacts.map(c => [String(c.id), c]));

  // Une entreprise titulaire de plusieurs lots n'apparaît qu'une fois, avec tous ses lots.
  const entreprisesById = new Map<string, TaskAssigneeOption>();
  const lotsSorted = [...lots].sort((a, b) => String(a.lot_number).localeCompare(String(b.lot_number), 'fr', { numeric: true }));
  for (const lot of lotsSorted) {
    const label = contactLabel(contactById.get(String(lot.contact_id)));
    if (!lot.contact_id || !label) continue;
    const lotText = `Lot ${lot.lot_number} ${lot.lot_title}`.trim();
    const existing = entreprisesById.get(String(lot.contact_id));
    if (existing) existing.detail = `${existing.detail}, ${lotText}`;
    else entreprisesById.set(String(lot.contact_id), { id: String(lot.contact_id), label, detail: lotText });
  }

  const cotraitantsById = new Map<string, TaskAssigneeOption>();
  for (const c of cotraitantRows) {
    const label = contactLabel(contactById.get(String(c.contact_id)));
    if (!c.contact_id || !label) continue;
    const existing = cotraitantsById.get(String(c.contact_id));
    if (existing) existing.detail = [existing.detail, c.specialty].filter(Boolean).join(', ');
    else cotraitantsById.set(String(c.contact_id), { id: String(c.contact_id), label, detail: String(c.specialty || '') });
  }

  return {
    membres,
    entreprises: [...entreprisesById.values()],
    cotraitants: [...cotraitantsById.values()].sort(byLabel),
  };
}

export function registerMeetingTaskAssigneeRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  app.get('/api/meetings/:id/task-assignees', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: meeting, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meetings')
        .select('id, project_id').eq('id', req.params.id).maybeSingle();
      if (error) throw error;
      if (!meeting) return res.status(404).json({ error: 'Réunion introuvable.' });
      const projectId = meeting.project_id ? String(meeting.project_id) : null;
      const lists = await loadMeetingTaskAssignees(supabaseAdmin, tenantId, projectId);
      res.json({ project_id: projectId, ...lists } satisfies MeetingTaskAssignees);
    } catch (e: any) {
      console.error('[GET /api/meetings/:id/task-assignees]', e);
      res.status(500).json({ error: 'Lecture des intervenants impossible.' });
    }
  });
}
