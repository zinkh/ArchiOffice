// Phase 7 extraction — moved out of server.ts's "── Meeting Attendees ──"
// section. Self-contained CRUD on meeting_attendees (+ contacts lookups),
// no dependency on any other route module beyond the usual pair.
import { alignerOrganismes } from '../organismes';
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { assertTenantEntity } from '../assertTenantEntity';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

const CONTACT_COLUMNS = 'id, first_name, last_name, company_name, job_title, phone_mobile, phone_work, phone, email, email_work, email_home';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Un intervenant ajouté hors ligne arrive avec les identifiants générés par
// l'appareil (voir src/lib/meetingAttendeesOffline.ts) : rejouer la même
// écriture ne doit jamais créer un second intervenant ni un second contact.
function clientId(value: unknown): string {
  return typeof value === 'string' && UUID_RE.test(value) ? value : crypto.randomUUID();
}

export function registerMeetingAttendeeRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  app.get("/api/meetings/:id/attendees", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { data: attendees, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meeting_attendees')
        .select('id, contact_id, role')
        .eq('meeting_id', id);
      if (error) throw error;
      if (!attendees?.length) return res.json([]);
      const contactIds = attendees.map((a: any) => a.contact_id);
      const { data: contacts } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contacts')
        .select(CONTACT_COLUMNS)
        .in('id', contactIds);
      const contactMap: Record<string, any> = {};
      (contacts || []).forEach((c: any) => { contactMap[c.id] = c; });
      res.json(attendees.map((a: any) => ({ ...a, contact: contactMap[a.contact_id] || null })));
    } catch (e: any) {
      console.error("[GET /api/meetings/:id/attendees]", e); res.status(500).json({ error: e.message }); }
  });

  // Add existing contact as attendee
  app.post("/api/meetings/:id/attendees", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { contact_id, role } = req.body;
      if (!contact_id) return res.status(400).json({ error: "contact_id required" });
      if (!(await assertTenantEntity(supabaseAdmin, 'contacts', contact_id, tenantId))) {
        return res.status(400).json({ error: "Contact introuvable pour ce cabinet." });
      }
      const attendeeId = clientId(req.body.id);
      const loadContact = async () => {
        const { data: contact } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contacts')
          .select(CONTACT_COLUMNS)
          .eq('id', contact_id)
          .single();
        return contact;
      };
      // Rejeu d'une écriture déjà reçue : on rend l'intervenant existant.
      const { data: sameId } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meeting_attendees')
        .select('id, contact_id, role')
        .eq('id', attendeeId)
        .maybeSingle();
      if (sameId) return res.status(200).json({ ...sameId, contact: await loadContact() });
      // Check no duplicate
      const { data: existing } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meeting_attendees')
        .select('id')
        .eq('meeting_id', id)
        .eq('contact_id', contact_id)
        .maybeSingle();
      if (existing) return res.status(409).json({ error: "Already added" });
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meeting_attendees')
        .insert({ id: attendeeId, meeting_id: id, contact_id, role: role || null });
      if (error) throw error;
      res.status(201).json({ id: attendeeId, contact_id, role, contact: await loadContact() });
    } catch (e: any) {
      console.error("[POST /api/meetings/:id/attendees]", e); res.status(500).json({ error: e.message }); }
  });

  // Create new contact and add as attendee
  app.post("/api/meetings/:id/attendees/new-contact", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { first_name, last_name, company_name, job_title, phone_mobile, email, role } = req.body;
      if (!first_name && !last_name) return res.status(400).json({ error: "Nom requis" });
      const contactId = clientId(req.body.contact_id);
      const attendeeId = clientId(req.body.id);
      const created_at = new Date().toISOString();
      const contact = { id: contactId, first_name, last_name, company_name, job_title, phone_mobile, phone: phone_mobile || '', email, email_work: null, email_home: null, phone_work: null };
      // Rejeu d'une écriture déjà reçue (envoi en file après une coupure) :
      // rien n'est recréé, ni l'intervenant ni le contact.
      const { data: sameId } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meeting_attendees')
        .select('id, contact_id, role')
        .eq('id', attendeeId)
        .maybeSingle();
      if (sameId) return res.status(200).json({ ...sameId, contact });
      // Une première tentative a pu créer le contact sans aller jusqu'à
      // l'intervenant : on le réutilise au lieu d'échouer sur son identifiant.
      const { data: sameContact } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contacts')
        .select('id')
        .eq('id', contactId)
        .maybeSingle();
      const { error: ce } = sameContact ? { error: null } : await tenantScopedFrom(supabaseAdmin, tenantId, 'contacts').insert({
        id: contactId,
        first_name: first_name || '',
        last_name: last_name || '',
        company_name: company_name || null,
        job_title: job_title || null,
        phone_mobile: phone_mobile || null,
        phone: phone_mobile || '',
        email: email || '',
        address: '', zip: '', city: '', state: '', country: '',
        candidatures: '', affaires: '', logo: '', ca_amount: 0,
        electronic_signature: '', contact_references: '', tags: '',
        created_at, created_by: req.user.id
      });
      if (ce) throw ce;
      if (company_name) await alignerOrganismes(supabaseAdmin, tenantId);
      const { error: ae } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meeting_attendees')
        .insert({ id: attendeeId, meeting_id: id, contact_id: contactId, role: role || null });
      if (ae) throw ae;

      // A contact created from a meeting belongs to the affaire it was met on —
      // attach it as a project stakeholder too, not just as a one-off attendee.
      const { data: meeting } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meetings')
        .select('project_id')
        .eq('id', id)
        .maybeSingle();
      if (meeting?.project_id) {
        const { data: existingStakeholder } = await tenantScopedFrom(supabaseAdmin, tenantId, 'project_stakeholders')
          .select('id')
          .eq('project_id', meeting.project_id)
          .eq('contact_id', contactId)
          .maybeSingle();
        if (!existingStakeholder) {
          await tenantScopedFrom(supabaseAdmin, tenantId, 'project_stakeholders').insert({
            id: crypto.randomUUID(),
            tenant_id: tenantId,
            project_id: meeting.project_id,
            name: [first_name, last_name].filter(Boolean).join(' ') || company_name || '',
            role: role || job_title || '',
            contact_id: contactId,
          });
        }
      }

      res.status(201).json({ id: attendeeId, contact_id: contactId, role, contact });
    } catch (e: any) {
      console.error("[POST /api/meetings/:id/attendees/new-contact]", e); res.status(500).json({ error: e.message }); }
  });

  app.patch("/api/meetings/:meetingId/attendees/:attendeeId", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { attendeeId } = req.params;
      const { role } = req.body;
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meeting_attendees').update({ role }).eq('id', attendeeId);
      if (error) throw error;
      res.json({ success: true });
    } catch (e: any) {
      console.error("[PATCH /api/meetings/:meetingId/attendees/:attendeeId]", e); res.status(500).json({ error: e.message }); }
  });

  app.delete("/api/meetings/:meetingId/attendees/:attendeeId", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { attendeeId } = req.params;
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meeting_attendees').delete().eq('id', attendeeId);
      if (error) throw error;
      res.json({ success: true });
    } catch (e: any) {
      console.error("[DELETE /api/meetings/:meetingId/attendees/:attendeeId]", e); res.status(500).json({ error: e.message }); }
  });
}
