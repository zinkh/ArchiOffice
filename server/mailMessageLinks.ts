// Rattachements d'UN message (affaire, proposition, appel d'offres...) et
// fiche du dossier rattaché, pour la modale de lecture et l'assistant IA.
//
// Un message est retrouvé par son identifiant chez le fournisseur et, à
// défaut, par sa conversation (fil Gmail, conversation Outlook) : un fil déjà
// rattaché à une affaire concerne presque toujours cette affaire. Les liens
// sans `connection_id` (antérieurs au multi-comptes) valent pour tout compte.
import { tenantScopedFrom } from './tenantScopedFrom';

export type MailLinkType = 'project' | 'proposal' | 'tender' | 'contact' | 'task';

export interface MessageLink {
  id: string;
  local_type: MailLinkType;
  local_id: string;
  label: string;
  /** `message` : ce message même ; `thread` : un autre message de la même conversation. */
  via: 'message' | 'thread';
}

export interface MessageRef {
  connectionId?: string | null;
  externalMessageId?: string | null;
  threadId?: string | null;
}

const MAX_LINKS = 12;

const sameAccount = (row: any, connectionId?: string | null) =>
  !connectionId || !row.connection_id || row.connection_id === connectionId;

const clean = (value: unknown): string => (value === null || value === undefined ? '' : String(value)).trim();

async function labelsFor(supabaseAdmin: any, tenantId: string, type: MailLinkType, ids: string[]): Promise<Record<string, string>> {
  if (ids.length === 0) return {};
  const out: Record<string, string> = {};
  if (type === 'project') {
    const { data } = await tenantScopedFrom(supabaseAdmin, tenantId, 'projects').select('id, name, project_code').in('id', ids);
    for (const p of (data || []) as any[]) out[p.id] = [clean(p.project_code), clean(p.name)].filter(Boolean).join(' ');
  } else if (type === 'proposal') {
    const { data } = await tenantScopedFrom(supabaseAdmin, tenantId, 'proposals').select('id, title, reference').in('id', ids);
    for (const p of (data || []) as any[]) out[p.id] = [clean(p.reference), clean(p.title)].filter(Boolean).join(' ');
  } else if (type === 'tender') {
    const { data } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders').select('id, title').in('id', ids);
    for (const t of (data || []) as any[]) out[t.id] = clean(t.title);
  } else if (type === 'contact') {
    const { data } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contacts').select('id, first_name, last_name, company_name').in('id', ids);
    for (const c of (data || []) as any[]) out[c.id] = clean(c.company_name) || [clean(c.first_name), clean(c.last_name)].filter(Boolean).join(' ');
  } else if (type === 'task') {
    const { data } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tasks').select('id, title').in('id', ids);
    for (const t of (data || []) as any[]) out[t.id] = clean(t.title);
  }
  return out;
}

/**
 * Rattachements du message (puis de sa conversation), dédoublonnés par dossier,
 * avec un libellé lisible. Un dossier supprimé depuis n'est pas rendu.
 */
export async function findMessageLinks(supabaseAdmin: any, tenantId: string, ref: MessageRef): Promise<MessageLink[]> {
  const messageId = clean(ref.externalMessageId);
  const threadId = clean(ref.threadId);
  if (!messageId && !threadId) return [];

  const [byMessage, byThread] = await Promise.all([
    messageId
      ? tenantScopedFrom(supabaseAdmin, tenantId, 'email_links').select('*').eq('external_message_id', messageId).limit(50)
      : Promise.resolve({ data: [] }),
    threadId
      ? tenantScopedFrom(supabaseAdmin, tenantId, 'email_links').select('*').eq('external_thread_id', threadId).limit(50)
      : Promise.resolve({ data: [] }),
  ]);

  const seen = new Set<string>();
  const rows: { row: any; via: MessageLink['via'] }[] = [];
  for (const [list, via] of [[byMessage.data, 'message'], [byThread.data, 'thread']] as const) {
    for (const row of (list || []) as any[]) {
      if (!sameAccount(row, ref.connectionId)) continue;
      const key = `${row.local_type}:${row.local_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push({ row, via });
    }
  }

  const types = [...new Set(rows.map(r => r.row.local_type as MailLinkType))];
  const labels: Record<string, Record<string, string>> = {};
  await Promise.all(types.map(async type => {
    labels[type] = await labelsFor(supabaseAdmin, tenantId, type, rows.filter(r => r.row.local_type === type).map(r => r.row.local_id));
  }));

  return rows
    .filter(r => labels[r.row.local_type]?.[r.row.local_id] !== undefined)
    .slice(0, MAX_LINKS)
    .map(r => ({
      id: r.row.id,
      local_type: r.row.local_type,
      local_id: r.row.local_id,
      label: labels[r.row.local_type][r.row.local_id] || '(Sans titre)',
      via: r.via,
    }));
}

// ---------------------------------------------------------------------------
// Fiche du dossier rattaché, pour l'assistant IA

const FIELD_MAX = 500;
const MAX_STAKEHOLDERS = 15;

type FieldList = [column: string, label: string][];

const PROJECT_FIELDS: FieldList = [
  ['project_code', 'Code'], ['name', 'Nom'], ['status', 'Statut'], ['client', 'Maître d’ouvrage'], ['nom_societe', 'Société du maître d’ouvrage'],
  ['representant', 'Représentant'], ['email_client', 'E-mail du maître d’ouvrage'], ['telephone', 'Téléphone du maître d’ouvrage'],
  ['adresse_terrain', 'Adresse du terrain'], ['cp_ville_terrain', 'Code postal et ville du terrain'], ['address', 'Adresse'],
  ['ref_cadastrale', 'Référence cadastrale'], ['surface_parcelle', 'Surface de la parcelle'], ['zone_plu', 'Zone PLU'],
  ['secteur_abf', 'Secteur ABF'], ['operation_nature', 'Nature de l’opération'], ['type_projet', 'Type de projet'],
  ['categorie_projet', 'Catégorie'], ['programme', 'Programme'], ['description', 'Description'], ['projet_detail', 'Objet du projet'],
  ['avant_trav', 'Existant avant travaux'], ['apres_trav', 'Après travaux'], ['surface_plancher', 'Surface de plancher'],
  ['surface_existante', 'Surface existante'], ['num_permis_construire', 'Permis de construire'], ['date_depot_pc', 'Dépôt du permis'],
  ['project_manager', 'Chef de projet'], ['external_intervenants', 'Intervenants extérieurs'], ['cotraitants', 'Cotraitants'],
];

const PROPOSAL_FIELDS: FieldList = [
  ['reference', 'Référence'], ['title', 'Titre'], ['status', 'Statut'], ['nom_societe', 'Société du client'],
  ['client_fullname', 'Client'], ['client_company', 'Société du client'], ['representant', 'Représentant'],
  ['email_client', 'E-mail du client'], ['client_email', 'E-mail du client'], ['telephone', 'Téléphone du client'],
  ['contact_fullname', 'Contact'], ['contact_email', 'E-mail du contact'], ['contact_phone', 'Téléphone du contact'],
  ['adresse_terrain', 'Adresse du terrain'], ['cp_ville_terrain', 'Code postal et ville du terrain'],
  ['ref_cadastrale', 'Référence cadastrale'], ['surface_parcelle', 'Surface de la parcelle'], ['zone_plu', 'Zone PLU'],
  ['operation_nature', 'Nature de l’opération'], ['type_projet', 'Type de projet'], ['categorie_projet', 'Catégorie'],
  ['description', 'Description'], ['projet_detail', 'Objet du projet'], ['avant_trav', 'Existant avant travaux'],
  ['apres_trav', 'Après travaux'], ['surface_plancher', 'Surface de plancher'], ['surface_existante', 'Surface existante'],
  ['mission_scope', 'Mission'],
];

const TENDER_FIELDS: FieldList = [
  ['title', 'Titre'], ['status', 'Statut'], ['client', 'Acheteur'], ['type', 'Type'], ['ville_execution', 'Lieu d’exécution'],
  ['adresse_terrain', 'Adresse du terrain'], ['description', 'Description'], ['submission_deadline', 'Date limite de remise'],
  ['submission_time', 'Heure limite'], ['visit_date', 'Visite'], ['surface', 'Surface'], ['construction_cost', 'Coût des travaux'],
];

function describe(row: any, fields: FieldList): string[] {
  const lines: string[] = [];
  const done = new Set<string>();
  for (const [column, label] of fields) {
    const value = clean(row?.[column]).replace(/\s+/g, ' ').slice(0, FIELD_MAX);
    if (!value || done.has(`${label}=${value}`)) continue;
    done.add(`${label}=${value}`);
    lines.push(`${label} : ${value}`);
  }
  return lines;
}

async function stakeholderLines(supabaseAdmin: any, tenantId: string, projectId: string): Promise<string[]> {
  const { data } = await tenantScopedFrom(supabaseAdmin, tenantId, 'project_stakeholders')
    .select('name, role, contact_id').eq('project_id', projectId).limit(MAX_STAKEHOLDERS);
  const rows = (data || []) as any[];
  const contactIds = [...new Set(rows.map(r => r.contact_id).filter(Boolean))] as string[];
  const contacts: Record<string, any> = {};
  if (contactIds.length) {
    const res = await tenantScopedFrom(supabaseAdmin, tenantId, 'contacts')
      .select('id, first_name, last_name, company_name, email, email_work, phone, mobile').in('id', contactIds);
    for (const c of (res.data || []) as any[]) contacts[c.id] = c;
  }
  return rows.map(r => {
    const c = r.contact_id ? contacts[r.contact_id] : null;
    const name = clean(r.name) || (c ? clean(c.company_name) || [clean(c.first_name), clean(c.last_name)].filter(Boolean).join(' ') : '');
    const reach = c ? [clean(c.email) || clean(c.email_work), clean(c.phone) || clean(c.mobile)].filter(Boolean).join(', ') : '';
    return `- ${clean(r.role) || 'Intervenant'} : ${name || 'à confirmer'}${reach ? ` (${reach})` : ''}`;
  });
}

export interface LinkedDossier {
  type: 'project' | 'proposal' | 'tender';
  id: string;
  label: string;
  /** Lignes « Champ : valeur » prêtes pour le prompt. */
  lines: string[];
}

/**
 * Fiche de chaque affaire, proposition ou appel d'offres rattaché. Une
 * proposition devenue affaire (`projects.source_proposal_id`) apporte aussi
 * son affaire : le message la concerne de fait.
 */
export async function loadLinkedDossiers(supabaseAdmin: any, tenantId: string, links: MessageLink[]): Promise<LinkedDossier[]> {
  const ids = (type: MailLinkType) => [...new Set(links.filter(l => l.local_type === type).map(l => l.local_id))].slice(0, 3);
  const proposalIds = ids('proposal');
  const tenderIds = ids('tender');

  const [proposalsRes, tendersRes, fromProposalRes] = await Promise.all([
    proposalIds.length ? tenantScopedFrom(supabaseAdmin, tenantId, 'proposals').select('*').in('id', proposalIds) : Promise.resolve({ data: [] }),
    tenderIds.length ? tenantScopedFrom(supabaseAdmin, tenantId, 'tenders').select('*').in('id', tenderIds) : Promise.resolve({ data: [] }),
    proposalIds.length ? tenantScopedFrom(supabaseAdmin, tenantId, 'projects').select('id').in('source_proposal_id', proposalIds) : Promise.resolve({ data: [] }),
  ]);

  const projectIds = [...new Set([...ids('project'), ...((fromProposalRes.data || []) as any[]).map(p => p.id)])].slice(0, 3);
  const projectsRes = projectIds.length
    ? await tenantScopedFrom(supabaseAdmin, tenantId, 'projects').select('*').in('id', projectIds)
    : { data: [] };

  const out: LinkedDossier[] = [];
  for (const p of (projectsRes.data || []) as any[]) {
    const stakeholders = await stakeholderLines(supabaseAdmin, tenantId, p.id);
    out.push({
      type: 'project', id: p.id,
      label: [clean(p.project_code), clean(p.name)].filter(Boolean).join(' '),
      lines: [...describe(p, PROJECT_FIELDS), ...(stakeholders.length ? ['Intervenants :', ...stakeholders] : [])],
    });
  }
  for (const p of (proposalsRes.data || []) as any[]) {
    out.push({ type: 'proposal', id: p.id, label: [clean(p.reference), clean(p.title)].filter(Boolean).join(' '), lines: describe(p, PROPOSAL_FIELDS) });
  }
  for (const t of (tendersRes.data || []) as any[]) {
    out.push({ type: 'tender', id: t.id, label: clean(t.title), lines: describe(t, TENDER_FIELDS) });
  }
  return out;
}
