// Phase 7 extraction — moved out of server.ts's "── Meetings ──" section.
// Needs more than the usual {supabaseAdmin, getTenantId} pair: photo upload
// routes close over the same uploadToStorage/deleteFromStorage helpers and
// multer `upload` instance server.ts's createApp() already defines, and
// activity logging needs getUserName/logActivity like the Situations and
// Project Phase History modules from the previous batch.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { assertTenantEntity } from '../assertTenantEntity';
import { sanitizeFilename } from '../sanitizeFilename';
import { handleSingleSitePhotoUpload, sniffImageMime, resizeImage, MEETING_PHOTO_MAX_DIMENSION } from '../imageUpload';
import { dispatchWebhookEvent } from '../webhookDispatch';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
  uploadToStorage: (bucket: string, storagePath: string, buffer: Buffer, mimetype: string) => Promise<string>;
  deleteFromStorage: (bucket: string, fileUrl: string) => Promise<void>;
}

// Les anciennes réunions liées à un devis ou un appel d'offres ont souvent
// été stockées avec le type « projet ». Corriger leur lecture sans modifier
// rétroactivement les lignes historiques ni perdre leur rattachement.
function withContextualType(meeting: any) {
  return {
    ...meeting,
    type: meeting.proposal_id ? 'visite_proposition' : meeting.tender_id ? 'visite_candidature' : meeting.type,
  };
}

const MAX_NOTES_DOC_CHARS = 2_000_000;

export function registerMeetingRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName, logActivity, uploadToStorage, deleteFromStorage }: RouteDeps) {
  app.get("/api/meetings", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { project_id, proposal_id, tender_id, type } = req.query;
      let query = tenantScopedFrom(supabaseAdmin, tenantId, 'meetings').select('*').order('date', { ascending: false });
      if (project_id) query = query.eq('project_id', project_id);
      else if (proposal_id) query = query.eq('proposal_id', proposal_id);
      else if (tender_id) query = query.eq('tender_id', tender_id);
      if (type) query = query.eq('type', type);
      const { data, error } = await query;
      if (error) throw error;
      res.json((data || []).map(withContextualType));
    } catch (e: any) {
      console.error("[GET /api/meetings]", e); res.status(500).json({ error: e.message }); }
  });

  app.get("/api/meetings/:id", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { data: meeting, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meetings').select('*').eq('id', id).single();
      if (error) throw error;
      const { data: photos } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meeting_photos').select('*').eq('meeting_id', id).order('uploaded_at');
      res.json({ ...withContextualType(meeting), photos: photos || [] });
    } catch (e: any) {
      console.error("[GET /api/meetings/:id]", e); res.status(500).json({ error: e.message }); }
  });

  app.post("/api/meetings", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id: bodyId, project_id, proposal_id, tender_id, type, title, date, notes } = req.body;
      // Id fourni par le client (file de synchro hors-ligne,
      // src/lib/offlineQueue.ts) : rejouer la même création après une
      // coupure réseau ne doit jamais créer deux réunions.
      if (bodyId) {
        const { data: existing } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meetings').select('*').eq('id', bodyId).maybeSingle();
        if (existing) return res.status(200).json({ ...withContextualType(existing), photos: [] });
      }
      if (project_id && !(await assertTenantEntity(supabaseAdmin, 'projects', project_id, tenantId))) {
        return res.status(400).json({ error: "Projet introuvable pour ce cabinet." });
      }
      if (proposal_id && !(await assertTenantEntity(supabaseAdmin, 'proposals', proposal_id, tenantId))) {
        return res.status(400).json({ error: "Devis introuvable pour ce cabinet." });
      }
      if (tender_id && !(await assertTenantEntity(supabaseAdmin, 'tenders', tender_id, tenantId))) {
        return res.status(400).json({ error: "Appel d'offres introuvable pour ce cabinet." });
      }
      // Le type suit le parent, même pour les clients/API qui omettent le
      // champ ou envoient encore la valeur historique par défaut « projet ».
      const meetingType = proposal_id ? 'visite_proposition' : tender_id ? 'visite_candidature' : type || 'projet';
      const id = bodyId || crypto.randomUUID();
      const created_at = new Date().toISOString();
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meetings').insert({ id, project_id: project_id || null, proposal_id: proposal_id || null, tender_id: tender_id || null, type: meetingType, title, date, notes: notes || null, created_at });
      if (error) throw error;
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Création de la réunion "${title}"`, title, id, 'meeting', 'Réunions');
      dispatchWebhookEvent(supabaseAdmin, tenantId, 'meeting.created', { id, project_id, title, date, type: meetingType });
      res.status(201).json({ id, project_id, proposal_id, tender_id, type: meetingType, title, date, notes, created_at, photos: [] });
    } catch (e: any) {
      console.error("[POST /api/meetings]", e); res.status(500).json({ error: e.message }); }
  });

  app.put("/api/meetings/:id", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { title, date, notes, notes_doc } = req.body;
      const updated_at = new Date().toISOString();
      const row: Record<string, any> = { title, date, notes: notes || null, updated_at };
      // Notes en blocs (supabase/migrate_meeting_notes_tasks.sql) : le document Tiptap, `notes` en reste le texte brut.
      if (notes_doc !== undefined) {
        if (notes_doc !== null && (typeof notes_doc !== 'object' || Array.isArray(notes_doc) || notes_doc.type !== 'doc')) {
          return res.status(400).json({ error: 'Notes de réunion illisibles.' });
        }
        if (notes_doc && JSON.stringify(notes_doc).length > MAX_NOTES_DOC_CHARS) {
          return res.status(413).json({ error: 'Notes de réunion trop longues.' });
        }
        row.notes_doc = notes_doc;
      }
      let { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meetings').update(row).eq('id', id);
      // Instance pas encore migrée : le texte brut est enregistré, rien n'est perdu.
      if (error && row.notes_doc !== undefined && /notes_doc/i.test(String(error.message || ''))) {
        delete row.notes_doc;
        ({ error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meetings').update(row).eq('id', id));
      }
      if (error) throw error;
      res.json({ success: true });
    } catch (e: any) {
      console.error("[PUT /api/meetings/:id]", e); res.status(500).json({ error: e.message }); }
  });

  app.delete("/api/meetings/:id", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { data: meeting } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meetings').select('title').eq('id', id).maybeSingle();
      const { data: photos } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meeting_photos').select('file_url').eq('meeting_id', id);
      await tenantScopedFrom(supabaseAdmin, tenantId, 'meeting_photos').delete().eq('meeting_id', id);
      await tenantScopedFrom(supabaseAdmin, tenantId, 'meetings').delete().eq('id', id);
      if (photos?.length) {
        for (const p of photos) deleteFromStorage('meeting-photos', p.file_url).catch(() => {});
      }
      const title = (meeting as any)?.title || '';
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Suppression de la réunion "${title}"`, title, id, 'meeting', 'Réunions');
      res.json({ success: true });
    } catch (e: any) {
      console.error("[DELETE /api/meetings/:id]", e); res.status(500).json({ error: e.message }); }
  });

  // Photos are rendered inline as <img> in Reunions.tsx, so — unlike the
  // other file uploads in this app — an image-only whitelist is the right
  // fit here (same magic-byte sniffing as the logo/avatar uploads), not just
  // a generic dangerous-content blocklist: anything that isn't a real image
  // wouldn't render there anyway.
  app.post("/api/meetings/:id/photos", handleSingleSitePhotoUpload('file'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id } = req.params;
      const { caption } = req.body;
      const file = req.file;
      if (!file) return res.status(400).json({ error: "No file uploaded" });
      // Id fourni par le client (file de synchro hors-ligne) : un envoi
      // rejoué après coupure réseau retrouve la photo déjà déposée au lieu
      // de la reposer une seconde fois sur le stockage.
      const clientPhotoId = typeof req.body?.id === 'string' && req.body.id ? req.body.id : null;
      if (clientPhotoId) {
        const { data: existing } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meeting_photos').select('*').eq('id', clientPhotoId).maybeSingle();
        if (existing) return res.status(200).json(existing);
      }
      const sniffedMime = sniffImageMime(file.buffer);
      if (!sniffedMime) {
        return res.status(400).json({ error: "Type de fichier non autorisé. Formats acceptés : PNG, JPEG, WebP." });
      }
      const { buffer, mimetype } = await resizeImage(file.buffer, sniffedMime, MEETING_PHOTO_MAX_DIMENSION);
      const photoId = clientPhotoId || crypto.randomUUID();
      const storagePath = `${tenantId}/${id}/${photoId}-${sanitizeFilename(file.originalname)}`;
      const file_url = await uploadToStorage('meeting-photos', storagePath, buffer, mimetype);
      const uploaded_at = new Date().toISOString();
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meeting_photos').insert({ id: photoId, meeting_id: id, file_url, caption: caption || null, uploaded_at });
      if (error) throw error;
      res.status(201).json({ id: photoId, meeting_id: id, file_url, caption, uploaded_at });
    } catch (e: any) {
      console.error("[POST /api/meetings/:id/photos]", e); res.status(500).json({ error: e.message }); }
  });

  app.delete("/api/meetings/:meetingId/photos/:photoId", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { meetingId, photoId } = req.params;
      const { data: photo } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meeting_photos').select('file_url').eq('id', photoId).eq('meeting_id', meetingId).single();
      await tenantScopedFrom(supabaseAdmin, tenantId, 'meeting_photos').delete().eq('id', photoId);
      if (photo?.file_url) deleteFromStorage('meeting-photos', photo.file_url).catch(() => {});
      res.json({ success: true });
    } catch (e: any) {
      console.error("[DELETE /api/meetings/:meetingId/photos/:photoId]", e); res.status(500).json({ error: e.message }); }
  });

  app.patch("/api/meetings/photos/:photoId/caption", async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { photoId } = req.params;
      const { caption } = req.body;
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'meeting_photos').update({ caption }).eq('id', photoId);
      if (error) throw error;
      res.json({ success: true });
    } catch (e: any) {
      console.error("[PATCH /api/meetings/photos/:photoId/caption]", e); res.status(500).json({ error: e.message }); }
  });
}
