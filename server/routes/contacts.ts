// Phase 7 extraction — moved out of server.ts's inline Contacts CRUD
// section, plus all three /api/contact-categories routes. POST/DELETE
// used to stay inline because they landed in the middle of the (until now)
// still-inline Invoices section of server.ts — an unrelated code
// organization quirk, not a real dependency — and moved here alongside
// GET now that Invoices itself is extracted too.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { selectAllPages } from '../selectAllPages';
import { alignerOrganismes, coherenceOrganisme } from '../organismes';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
}

// Mirrors the `contacts` table columns in supabase/schema.sql. The web form
// only ever sends these, so it never hits this — but the AI agent generates
// its insert/update payload straight from a JSON schema (see AGENT_RESOURCES
// in packages/archioffice-agents), and a field name it invents (e.g. a
// plausible-looking "type" or "legal_form" for a company contact) would
// otherwise reach Supabase verbatim: PostgREST rejects the whole write with
// "column not found", which the agent then has no way to self-correct from.
// Whitelisting silently drops anything unrecognized instead, same as a human
// form implicitly does by only ever sending known fields.
const CONTACT_COLUMNS = new Set([
  'id', 'prefix', 'first_name', 'middle_name', 'last_name', 'suffix', 'nickname',
  'company_name', 'job_title', 'department',
  'email_work', 'email_home', 'email_other', 'email',
  'phone_mobile', 'phone_work', 'phone_home', 'phone_main', 'phone_fax_work', 'phone_fax_home', 'phone_pager', 'phone_other', 'phone',
  'address_work_street', 'address_work_city', 'address_work_state', 'address_work_zip', 'address_work_country',
  'address_home_street', 'address_home_city', 'address_home_state', 'address_home_zip', 'address_home_country',
  'address', 'zip', 'city', 'state', 'country',
  'candidatures', 'affaires', 'logo', 'ca_amount', 'electronic_signature', 'contact_references', 'tags',
  'category', 'notes', 'birthday', 'website', 'created_at', 'created_by',
  'siret', 'vat_number', 'market_number', 'market_amount_base', 'market_amount_options', 'market_amount_avenants',
  'is_personal', 'corps_etat', 'specialite',
  'company_contact_id', 'relation_status', 'relation_reminder_on', 'relation_reminder_note',
]);

export const RELATION_STATUSES = ['prospect', 'en_discussion', 'client', 'partenaire', 'inactif'] as const;
const RELATION_KEYS = ['company_contact_id', 'relation_status', 'relation_reminder_on', 'relation_reminder_note'] as const;

/** Champs dont l'écriture peut changer un rattachement. */
const ORGANISME_KEYS = ['company_name', 'company_contact_id', 'first_name', 'last_name'] as const;

/** Colonnes de suivi absentes (instance non migrée) : on réessaie sans elles plutôt que d'échouer. */
function isMissingColumn(e: any): boolean {
  return ['42703', 'PGRST204'].includes(e?.code) && RELATION_KEYS.some(k => String(e?.message || '').includes(k));
}

/**
 * Valide et normalise les champs de suivi présents dans `contact` (modifié en place).
 * Rend le message d'erreur, et la fiche de l'organisme choisi. Un organisme doit appartenir au
 * cabinet, ne pas être la fiche elle-même, et ne pas être lui-même rattaché (pas de chaîne).
 */
async function normalizeRelation(
  supabaseAdmin: any, tenantId: string, contact: Record<string, any>, selfId: string | null, userId: string,
): Promise<{ erreur: string | null; organisme: any | null }> {
  const refus = (erreur: string) => ({ erreur, organisme: null });
  if ('relation_status' in contact) {
    const v = contact.relation_status;
    if (v === '' || v == null) contact.relation_status = null;
    else if (!(RELATION_STATUSES as readonly string[]).includes(v)) return refus('Statut de relation inconnu.');
  }
  if ('relation_reminder_on' in contact) {
    const v = contact.relation_reminder_on;
    if (v === '' || v == null) contact.relation_reminder_on = null;
    else if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) return refus('Date de rappel invalide.');
  }
  if ('relation_reminder_note' in contact) {
    const v = contact.relation_reminder_note;
    contact.relation_reminder_note = typeof v === 'string' && v.trim() ? v.trim().slice(0, 500) : null;
  }
  if ('company_contact_id' in contact) {
    const v = contact.company_contact_id;
    if (v === '' || v == null) { contact.company_contact_id = null; return { erreur: null, organisme: null }; }
    if (typeof v !== 'string' || v === selfId) return refus('Organisme invalide.');
    const { data } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contacts').select('*').eq('id', v).maybeSingle();
    if (!data || ((data as any).is_personal && (data as any).owner_user_id && (data as any).owner_user_id !== userId)) return refus('Organisme introuvable.');
    if ((data as any).company_contact_id) return refus('L’organisme choisi est lui-même rattaché à une autre fiche.');
    return { erreur: null, organisme: data };
  }
  return { erreur: null, organisme: null };
}

function pickContactColumns(body: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const key of Object.keys(body || {})) {
    if (CONTACT_COLUMNS.has(key)) out[key] = body[key];
  }
  return out;
}

export function registerContactRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName, logActivity }: RouteDeps) {
  // Un contact "pro" reste partagé par tout le cabinet ; un contact
  // `is_personal` n'appartient qu'à son créateur (`owner_user_id`, jamais
  // `created_by` — un champ texte libre déjà utilisé pour d'autres valeurs
  // comme 'odoo'/'ragic', pas un identifiant fiable). Filtré en mémoire
  // plutôt que via `.or()` PostgREST : la liste d'un cabinet reste petite, et
  // ça évite de dépendre de la syntaxe `and()` imbriquée dans un `.or()`.
  app.get("/api/contacts", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: profileRow } = await supabaseAdmin.from('profiles').select('show_personal_contacts').eq('id', req.user.id).maybeSingle();
      // Absent (colonne pas encore migrée, ou profil introuvable) vaut "oui" :
      // le réglage ne doit jamais masquer des contacts déjà visibles avant son
      // introduction.
      const showPersonal = (profileRow as any)?.show_personal_contacts ?? true;
      // Lecture par tranches : au-delà de 1 000 contacts, un select unique
      // tronquait la liste sans erreur (plafond PostgREST).
      const { data, error } = await selectAllPages(() => tenantScopedFrom(supabaseAdmin, tenantId, 'contacts').select('*'));
      if (error) throw error;
      const visible = (data || []).filter((c: any) => {
        if (!c.is_personal) return true;
        if (!showPersonal) return false;
        return c.owner_user_id === req.user.id;
      });
      res.json(visible.map((c: any) => ({ ...c, name: `${c.first_name || ''} ${c.last_name || ''}`.trim() })));
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to fetch contacts" }); }
  });

  app.post("/api/contacts", async (req: any, res: any) => {
    console.log("POST /api/contacts hit");
    try {
      const tenantId = await getTenantId(req.user.id);
      const saisie = pickContactColumns(req.body);
      const id = saisie.id || crypto.randomUUID();
      // first_name/last_name are NOT NULL columns, but a company-only contact
      // (no named person) is a valid case the UI already supports — the web
      // form always sends '' for these when left blank, but a caller that
      // omits the keys entirely (e.g. the AI agent creating a company
      // contact) would otherwise hit a not-null constraint violation.
      const { erreur, organisme } = await normalizeRelation(supabaseAdmin, tenantId, saisie, id, req.user.id);
      if (erreur) return res.status(400).json({ error: erreur });
      const contact = coherenceOrganisme(saisie, null, organisme);
      const insertRow = (row: Record<string, any>) => tenantScopedFrom(supabaseAdmin, tenantId, 'contacts').insert(row);
      const withoutRelation = (row: Record<string, any>) => Object.fromEntries(Object.entries(row).filter(([k]) => !(RELATION_KEYS as readonly string[]).includes(k)));
      const row = {
        ...contact,
        id,
        first_name: contact.first_name ?? '',
        last_name: contact.last_name ?? '',
        // Never client-writable (owner_user_id isn't in CONTACT_COLUMNS —
        // pickContactColumns already dropped it from `contact` above): a
        // personal contact belongs to whoever creates it, a pro one to no one.
        owner_user_id: contact.is_personal ? req.user.id : null,
      };
      let { error } = await insertRow(row);
      if (error && isMissingColumn(error)) ({ error } = await insertRow(withoutRelation(row)));
      if (error) throw error;
      if (contact.company_name) await alignerOrganismes(supabaseAdmin, tenantId);
      const contactName = contact.company_name || `${contact.first_name || ''} ${contact.last_name || ''}`.trim();
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Création du contact "${contactName}"`, contactName, id, 'contact', 'Contacts');
      res.status(201).json({ id });
    } catch (e: any) {
      console.error("Error creating contact:", e.message);
      res.status(500).json({ error: "Failed to create contact: " + e.message });
    }
  });

  app.put("/api/contacts/:id", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { data: existing } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contacts').select('*').eq('id', id).maybeSingle();
      // A personal contact owned by someone else stays invisible in the list
      // (GET above), but the id can still leak elsewhere (an activity log, a
      // link shared between colleagues) — refuse the edit outright rather
      // than rely on it never being guessed.
      if (existing && (existing as any).is_personal && (existing as any).owner_user_id && (existing as any).owner_user_id !== req.user.id) {
        return res.status(403).json({ error: "Ce contact personnel appartient à un autre utilisateur." });
      }
      // pickContactColumns already strips computed/non-column fields (id,
      // tenant_id, the derived `name`, and anything else not a real column) —
      // owner_user_id in particular is never in that whitelist, so it can
      // only be set below, never straight from the request body.
      const updateData = pickContactColumns(req.body);
      delete updateData.id;
      const nextIsPersonal = updateData.is_personal !== undefined ? !!updateData.is_personal : !!(existing as any)?.is_personal;
      updateData.owner_user_id = nextIsPersonal
        // Keep the existing owner once one is set; a legacy personal contact
        // (created before owner_user_id existed) is claimed by whoever edits
        // it first, rather than staying invisible to everyone forever.
        ? ((existing as any)?.owner_user_id || req.user.id)
        : null;
      const { erreur, organisme } = await normalizeRelation(supabaseAdmin, tenantId, updateData, id, req.user.id);
      if (erreur) return res.status(400).json({ error: erreur });
      const ligne = coherenceOrganisme(updateData, existing as any, organisme);
      const update = (row: Record<string, any>) => tenantScopedFrom(supabaseAdmin, tenantId, 'contacts').update(row).eq('id', id);
      let { error } = await update(ligne);
      if (error && isMissingColumn(error)) {
        ({ error } = await update(Object.fromEntries(Object.entries(ligne).filter(([k]) => !(RELATION_KEYS as readonly string[]).includes(k)))));
      }
      if (error) throw error;
      if (ORGANISME_KEYS.some(k => k in ligne)) await alignerOrganismes(supabaseAdmin, tenantId);
      res.json({ success: true });
    } catch (e: any) {
      console.error("Error updating contact:", e.message);
      res.status(500).json({ error: "Failed to update contact: " + e.message });
    }
  });

  // Affaires d'un contact, tous liens confondus : maître d'ouvrage (projects.client_id),
  // lot, cotraitant et intervenant. Pour une société on ajoute celles de ses interlocuteurs,
  // pour une personne celles de sa société : un artisan est rattaché à l'affaire par l'une
  // ou l'autre fiche selon la façon dont elle a été saisie.
  app.get("/api/contacts/:id/projects", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { data: self } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contacts').select('id, company_contact_id').eq('id', id).maybeSingle();
      if (!self) return res.status(404).json({ error: "Contact introuvable pour ce cabinet." });
      const ids = new Set<string>([id]);
      if ((self as any).company_contact_id) ids.add((self as any).company_contact_id);
      const { data: people } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contacts').select('id').eq('company_contact_id', id);
      for (const p of (people || []) as any[]) ids.add(p.id);
      const list = [...ids];

      // Confrère invité sur l'affaire d'un cabinet : le partage porte la fiche choisie à l'invitation, et
      // les partages plus anciens (adresse seule) se rattachent par l'adresse de la fiche.
      const { data: fiches } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contacts')
        .select('id, email, email_work, email_home, email_other').in('id', list);
      const adresses = [...new Set(((fiches || []) as any[])
        .flatMap(f => [f.email_work, f.email, f.email_home, f.email_other])
        .filter((v: unknown): v is string => typeof v === 'string' && !!v.trim())
        .map(v => v.trim().toLowerCase()))];
      const partagesParFiche = tenantScopedFrom(supabaseAdmin, tenantId, 'project_shares').select('project_id, status').in('confrere_contact_id', list);
      const partagesParAdresse = adresses.length
        ? tenantScopedFrom(supabaseAdmin, tenantId, 'project_shares').select('project_id, status').in('email', adresses)
        : Promise.resolve({ data: [] as any[] });

      const [clients, lots, cotraitants, stakeholders, sharesById, sharesByMail] = await Promise.all([
        tenantScopedFrom(supabaseAdmin, tenantId, 'projects').select('id, name').in('client_id', list),
        tenantScopedFrom(supabaseAdmin, tenantId, 'project_lots').select('project_id, lot_number, lot_title').in('contact_id', list),
        tenantScopedFrom(supabaseAdmin, tenantId, 'project_cotraitants').select('project_id, specialty').in('contact_id', list),
        tenantScopedFrom(supabaseAdmin, tenantId, 'project_stakeholders').select('project_id, role').in('contact_id', list),
        partagesParFiche, partagesParAdresse,
      ]);

      const byProject = new Map<string, { id: string; name: string; roles: string[] }>();
      const add = (projectId: string | null, role: string, name?: string) => {
        if (!projectId) return;
        const entry = byProject.get(projectId) || { id: projectId, name: name || '', roles: [] };
        if (name) entry.name = name;
        if (role && !entry.roles.includes(role)) entry.roles.push(role);
        byProject.set(projectId, entry);
      };
      for (const p of (clients.data || []) as any[]) add(p.id, "Maître d'ouvrage", p.name);
      for (const l of (lots.data || []) as any[]) add(l.project_id, ['Lot', l.lot_number, l.lot_title].filter(Boolean).join(' '));
      for (const c of (cotraitants.data || []) as any[]) add(c.project_id, c.specialty ? `Cotraitant, ${c.specialty}` : 'Cotraitant');
      for (const s of (stakeholders.data || []) as any[]) add(s.project_id, s.role || 'Intervenant');
      // Colonne absente (instance non migrée) : `sharesById.data` est nul, seule l'adresse rapproche.
      for (const s of [...((sharesById.data || []) as any[]), ...((sharesByMail.data || []) as any[])]) {
        add(s.project_id, s.status === 'active' ? 'Confrère invité' : 'Ancien confrère invité');
      }

      const missing = [...byProject.values()].filter(p => !p.name).map(p => p.id);
      if (missing.length) {
        const { data: names } = await tenantScopedFrom(supabaseAdmin, tenantId, 'projects').select('id, name').in('id', missing);
        for (const n of (names || []) as any[]) { const e = byProject.get(n.id); if (e) e.name = n.name; }
      }
      const out = [...byProject.values()].filter(p => p.name).sort((a, b) => a.name.localeCompare(b.name, 'fr'));
      res.json(out);
    } catch (e: any) {
      console.error("Error listing contact projects:", e.message);
      res.status(500).json({ error: "Failed to list contact projects" });
    }
  });

  app.delete("/api/contacts/:id", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { data: contact } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contacts').select('first_name, last_name, company_name, is_personal, owner_user_id').eq('id', id).maybeSingle();
      if (contact && (contact as any).is_personal && (contact as any).owner_user_id && (contact as any).owner_user_id !== req.user.id) {
        return res.status(403).json({ error: "Ce contact personnel appartient à un autre utilisateur." });
      }
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contacts').delete().eq('id', id);
      if (error) throw error;
      const contactName = (contact as any)?.company_name || `${(contact as any)?.first_name || ''} ${(contact as any)?.last_name || ''}`.trim();
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Suppression du contact "${contactName}"`, contactName, id, 'contact', 'Contacts');
      res.json({ success: true });
    } catch (e: any) {
      console.error("Error deleting contact:", e.message);
      res.status(500).json({ error: "Failed to delete contact" });
    }
  });

  app.get("/api/contact-categories", async (req: any, res: any) => {
    console.log("GET /api/contact-categories called");
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contact_categories').select('*').order('name');
      if (error) throw error;
      res.json(data);
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to fetch contact categories" }); }
  });

  app.post("/api/contact-categories", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id: bodyId, name } = req.body;
      const id = bodyId || crypto.randomUUID();
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contact_categories').insert({ id, name });
      if (error) throw error;
      res.status(201).json({ id });
    } catch (error) {
      console.error(error);
      res.status(500).json({ error: "Failed to create contact category" });
    }
  });

  app.delete("/api/contact-categories/:id", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contact_categories').delete().eq('id', id);
      if (error) throw error;
      res.json({ success: true });
    } catch (error) {
      console.error(error);
      res.status(500).json({ error: "Failed to delete contact category" });
    }
  });
}
