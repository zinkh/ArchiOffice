// Suivi des stagiaires (ressources humaines) : /api/stagiaires.
//
// Une fiche par stage. Le stagiaire est un CONTACT du cabinet, sans compte ArchiOffice :
// il n'entre ni dans l'équipe, ni dans les quotas, ni dans le suivi du temps ou des congés.
// Agents et MCP : l'outil manage_stagiaires (packages/archioffice-agents/src/server/stagiairesTool.ts,
// périmètre `stagiaires`) est un simple client de ces routes, avec le jeton de la personne : mêmes règles.
// Les pièces jointes (conventions, attestations) restent hors de portée des agents et de l'index RAG.
//
// Ce que la route garantit, sans rien attendre du client :
//  - réservée aux administrateurs et managers (la fiche porte une date de naissance) ;
//  - `contact_id` obligatoire et du cabinet ; nom, e-mail et téléphone sont relus du contact
//    à chaque lecture, jamais pris dans le corps ; un contact personnel d'un autre utilisateur
//    est refusé comme un contact étranger (même message) ;
//  - `tuteur_id` est une personne de l'équipe (adhésion du cabinet, hors invité) ;
//  - le minimum légal de gratification et les alertes sont calculés ici
//    (src/lib/stagiaireGratification.ts, partagé avec l'écran et les exports).
// Convention : identifiant du CORPS étranger ou inexistant, 400 ; identifiant de l'URL, 404.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { findMembership } from '../tenantMemberships';
import { isOwnStorageRef } from '../externalStorage/externalRef';
import type { RemoveBusinessFile } from '../externalStorage/storeBusinessFile';
import { ROLES_STAGIAIRES, RESOURCE_TYPE_STAGIAIRES } from '../../src/lib/stagiairesAccess';
import { calculerStage, estDateValide, joursAvantFin, statutStage } from '../../src/lib/stagiaireGratification';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
  requireRole: (...roles: string[]) => (req: any, res: any, next: any) => Promise<void>;
  /** Facultatif : sans lui, les pièces jointes sont retirées de la base mais pas du stockage. */
  removeBusinessFile?: RemoveBusinessFile;
}

const MIGRATION_MISSING = 'Le suivi des stagiaires n’est pas encore disponible sur cette instance (migration stagiaires à appliquer).';
const MAX_DUREE_JOURS = 5 * 366;
const MAX_TEXTE = 500;
const MAX_NOTES = 5000;

const TEXT_FIELDS = ['ecole', 'formation', 'niveau', 'mission'] as const;

function isMissingTable(error: any): boolean {
  const message = String(error?.message || '');
  return error?.code === '42P01' || error?.code === 'PGRST205' || (/stagiaires/.test(message) && /does not exist|schema cache/i.test(message));
}

const today = () => new Date().toISOString().slice(0, 10);
const jours = (a: string, b: string) => Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86_400_000);
const clean = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const firstFilled = (...values: unknown[]): string => values.map(v => (typeof v === 'string' ? v.trim() : '')).find(Boolean) || '';

/** Coordonnées d'un contact telles que la fiche stagiaire les affiche. */
function identityOf(contact: any) {
  const prenom = firstFilled(contact?.first_name);
  const nom = firstFilled(contact?.last_name, contact?.company_name) || 'Sans nom';
  return {
    prenom, nom,
    email: firstFilled(contact?.email_work, contact?.email, contact?.email_other, contact?.email_home) || null,
    telephone: firstFilled(contact?.phone_mobile, contact?.phone_work, contact?.phone, contact?.phone_main, contact?.phone_home) || null,
  };
}

/** Un contact personnel d'un autre utilisateur se comporte comme un contact étranger. */
const contactUsable = (contact: any, userId: string) => !!contact && !(contact.is_personal && contact.owner_user_id && contact.owner_user_id !== userId);

type Values = Record<string, unknown>;

/** Valide le corps (complété par la fiche existante pour une mise à jour) et rend les colonnes à écrire. */
function readStage(body: any, existing: any | null): { error: string } | { values: Values } {
  const b = body && typeof body === 'object' ? body : {};
  const pick = (key: string) => (key in b ? b[key] : existing?.[key]);
  const values: Values = {};

  const debut = pick('date_debut');
  const fin = pick('date_fin');
  if (!estDateValide(debut)) return { error: 'La date de début du stage est requise (AAAA-MM-JJ).' };
  if (!estDateValide(fin)) return { error: 'La date de fin du stage est requise (AAAA-MM-JJ).' };
  if (fin < debut) return { error: 'La fin du stage doit suivre son début.' };
  if (jours(debut, fin) > MAX_DUREE_JOURS) return { error: 'Un stage ne peut pas dépasser cinq ans.' };
  values.date_debut = debut;
  values.date_fin = fin;

  const heures = Number(pick('heures_par_semaine') ?? 35);
  if (!Number.isFinite(heures) || heures <= 0 || heures > 48) return { error: 'Les heures par semaine doivent être comprises entre 0 et 48.' };
  values.heures_par_semaine = heures;

  const absence = Number(pick('jours_absence') ?? 0);
  if (!Number.isInteger(absence) || absence < 0 || absence > 1000) return { error: 'Les jours d’absence doivent être un entier positif ou nul.' };
  values.jours_absence = absence;

  const gratification = pick('gratification_mensuelle');
  if (gratification === null || gratification === undefined || gratification === '') values.gratification_mensuelle = null;
  else {
    const montant = Number(gratification);
    if (!Number.isFinite(montant) || montant < 0 || montant > 100_000) return { error: 'La gratification mensuelle doit être un montant positif ou nul.' };
    values.gratification_mensuelle = Math.round(montant * 100) / 100;
  }

  const naissance = pick('date_naissance');
  if (naissance === null || naissance === undefined || naissance === '') values.date_naissance = null;
  else {
    if (!estDateValide(naissance) || naissance < '1900-01-01' || naissance > today()) return { error: 'La date de naissance est invalide.' };
    values.date_naissance = naissance;
  }

  const interrompu = pick('interrompu');
  if (interrompu !== undefined && interrompu !== null && typeof interrompu !== 'boolean') return { error: 'Le champ « interrompu » doit être vrai ou faux.' };
  values.interrompu = interrompu === true;
  const interruption = pick('date_interruption');
  if (!values.interrompu || interruption === null || interruption === undefined || interruption === '') values.date_interruption = null;
  else {
    if (!estDateValide(interruption) || interruption < debut || interruption > fin) return { error: 'La date d’interruption doit se situer pendant le stage.' };
    values.date_interruption = interruption;
  }

  for (const key of TEXT_FIELDS) {
    const v = pick(key);
    if (v !== null && v !== undefined && typeof v !== 'string') return { error: `Le champ « ${key} » doit être un texte.` };
    values[key] = clean(v)?.slice(0, MAX_TEXTE) ?? null;
  }
  const notes = pick('notes');
  if (notes !== null && notes !== undefined && typeof notes !== 'string') return { error: 'Les notes doivent être un texte.' };
  values.notes = clean(notes)?.slice(0, MAX_NOTES) ?? null;
  return { values };
}

/** Fiche enrichie : coordonnées relues du contact, statut, minimum légal et alertes. */
function present(row: any, contact: any | null) {
  const identity = contact ? identityOf(contact) : { prenom: row.prenom || '', nom: row.nom, email: row.email ?? null, telephone: row.telephone ?? null };
  const aujourdhui = today();
  const finEffective = row.interrompu && row.date_interruption ? row.date_interruption : row.date_fin;
  const calcul = calculerStage({
    debut: row.date_debut, fin: finEffective,
    heuresParSemaine: Number(row.heures_par_semaine), joursAbsence: row.jours_absence,
    dateNaissance: row.date_naissance, gratificationMensuelle: row.gratification_mensuelle === null ? null : Number(row.gratification_mensuelle),
  });
  return {
    ...row, ...identity,
    contact_supprime: !contact,
    statut: statutStage(row.date_debut, row.date_fin, aujourdhui, row.interrompu),
    jours_avant_fin: joursAvantFin(row.date_fin, aujourdhui),
    calcul,
  };
}

/** Réponse d'erreur : le détail d'une erreur de base ne part jamais au client, seul un refus métier (4xx) garde son message. */
function fail(res: any, e: any, fallback: string) {
  console.error(e);
  const status = Number.isInteger(e?.status) && e.status >= 400 && e.status < 500 ? e.status : 500;
  res.status(status).json({ error: status < 500 && typeof e?.message === 'string' && e.message ? e.message : fallback });
}

export function registerStagiairesRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName, logActivity, requireRole, removeBusinessFile }: RouteDeps) {
  const guard = requireRole(...ROLES_STAGIAIRES);

  /** Pièces jointes de la fiche (convention, attestation...) : retirées avec elle, base puis stockage. */
  async function purgeAttachments(tenantId: string, stagiaireId: string) {
    const { data: docs } = await supabaseAdmin.from('documents').select('id').eq('tenant_id', tenantId).eq('resource_type', RESOURCE_TYPE_STAGIAIRES).eq('resource_id', stagiaireId);
    for (const doc of docs || []) {
      const { data: versions } = await supabaseAdmin.from('document_versions').select('file_url').eq('document_id', doc.id).eq('tenant_id', tenantId);
      await supabaseAdmin.from('document_versions').delete().eq('document_id', doc.id).eq('tenant_id', tenantId);
      await supabaseAdmin.from('documents').delete().eq('id', doc.id).eq('tenant_id', tenantId);
      for (const v of versions || []) {
        if (removeBusinessFile && isOwnStorageRef(v.file_url, 'documents')) removeBusinessFile(tenantId, 'documents', v.file_url).catch(() => {});
      }
    }
  }
  const tenantOf = async (req: any): Promise<string> => req.tenantId || await getTenantId(req.user.id);

  async function loadContacts(tenantId: string, ids: string[]): Promise<Map<string, any>> {
    const wanted = [...new Set(ids.filter(Boolean))];
    if (wanted.length === 0) return new Map();
    const { data } = await tenantScopedFrom(supabaseAdmin, tenantId, 'contacts').select('*').in('id', wanted);
    return new Map(((data || []) as any[]).map(c => [c.id, c]));
  }

  /** Contact et tuteur du corps : 400 s'ils ne sont pas du cabinet. */
  async function checkRelations(tenantId: string, userId: string, contactId: unknown, tuteurId: unknown): Promise<{ error: string } | { contact: any | null }> {
    let contact: any | null = null;
    if (contactId !== undefined) {
      if (typeof contactId !== 'string' || !contactId) return { error: 'Contact introuvable pour ce cabinet.' };
      contact = (await loadContacts(tenantId, [contactId])).get(contactId) || null;
      if (!contactUsable(contact, userId)) return { error: 'Contact introuvable pour ce cabinet.' };
    }
    if (tuteurId !== undefined && tuteurId !== null && tuteurId !== '') {
      const membership = typeof tuteurId === 'string' ? await findMembership(supabaseAdmin, tuteurId, tenantId) : null;
      if (!membership || membership.systemRole === 'guest') return { error: 'Tuteur introuvable pour ce cabinet.' };
    }
    return { contact };
  }

  // Présence pour le calendrier de l'agence : nom et période seulement, ouverte à tous les membres du
  // cabinet (savoir qui est présent n'a rien de réservé). Ni naissance, ni école, ni gratification, ni
  // pièces : ces données restent derrière `guard`. Déclarée avant `/:id`.
  app.get('/api/stagiaires/presence', async (req: any, res: any) => {
    try {
      const tenantId = await tenantOf(req);
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'stagiaires').select('id, prenom, nom, date_debut, date_fin, interrompu, date_interruption').order('date_debut', { ascending: true });
      if (error) {
        if (isMissingTable(error)) return res.json([]);
        throw error;
      }
      res.json(((data || []) as any[]).map(r => ({
        id: r.id,
        nom: `${r.prenom || ''} ${r.nom}`.trim(),
        date_debut: r.date_debut,
        date_fin: r.interrompu && r.date_interruption ? r.date_interruption : r.date_fin,
      })));
    } catch (e: any) { fail(res, e, 'Lecture de la présence des stagiaires impossible.'); }
  });

  app.get('/api/stagiaires', guard, async (req: any, res: any) => {
    try {
      const tenantId = await tenantOf(req);
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'stagiaires').select('*').order('date_debut', { ascending: false });
      if (error) {
        if (isMissingTable(error)) return res.json([]);
        throw error;
      }
      const rows = (data || []) as any[];
      const contacts = await loadContacts(tenantId, rows.map(r => r.contact_id));
      res.json(rows.map(r => present(r, contacts.get(r.contact_id) || null)));
    } catch (e: any) { fail(res, e, 'Lecture des stagiaires impossible.'); }
  });

  app.get('/api/stagiaires/:id', guard, async (req: any, res: any) => {
    try {
      const tenantId = await tenantOf(req);
      const { data: row, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'stagiaires').select('*').eq('id', req.params.id).maybeSingle();
      if (error && !isMissingTable(error)) throw error;
      if (!row) return res.status(404).json({ error: 'Stagiaire introuvable pour ce cabinet.' });
      const contacts = await loadContacts(tenantId, [row.contact_id]);
      res.json(present(row, contacts.get(row.contact_id) || null));
    } catch (e: any) { fail(res, e, 'Lecture du stagiaire impossible.'); }
  });

  app.post('/api/stagiaires', guard, async (req: any, res: any) => {
    try {
      const tenantId = await tenantOf(req);
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      if (typeof body.contact_id !== 'string' || !body.contact_id) return res.status(400).json({ error: 'Choisissez le contact du stagiaire.' });
      const stage = readStage(body, null);
      if ('error' in stage) return res.status(400).json({ error: stage.error });
      const relations = await checkRelations(tenantId, req.user.id, body.contact_id, body.tuteur_id);
      if ('error' in relations) return res.status(400).json({ error: relations.error });

      const id = crypto.randomUUID();
      const row = {
        id, contact_id: body.contact_id, ...identityOf(relations.contact), ...stage.values,
        tuteur_id: typeof body.tuteur_id === 'string' && body.tuteur_id ? body.tuteur_id : null,
        created_by: req.user.id,
      };
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'stagiaires').insert(row);
      if (error) {
        if (isMissingTable(error)) return res.status(503).json({ error: MIGRATION_MISSING, code: 'MIGRATION_MISSING' });
        throw error;
      }
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, 'Stagiaire ajouté', `${row.prenom} ${row.nom}`.trim(), id, 'stagiaire', 'Ressources humaines');
      const { data: created } = await tenantScopedFrom(supabaseAdmin, tenantId, 'stagiaires').select('*').eq('id', id).maybeSingle();
      res.status(201).json(present(created || { ...row, tenant_id: tenantId }, relations.contact));
    } catch (e: any) { fail(res, e, 'Création du stagiaire impossible.'); }
  });

  app.put('/api/stagiaires/:id', guard, async (req: any, res: any) => {
    try {
      const tenantId = await tenantOf(req);
      const { data: existing, error: readError } = await tenantScopedFrom(supabaseAdmin, tenantId, 'stagiaires').select('*').eq('id', req.params.id).maybeSingle();
      if (readError && !isMissingTable(readError)) throw readError;
      if (!existing) return res.status(404).json({ error: 'Stagiaire introuvable pour ce cabinet.' });

      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const stage = readStage(body, existing);
      if ('error' in stage) return res.status(400).json({ error: stage.error });
      const changesContact = 'contact_id' in body && body.contact_id !== existing.contact_id;
      const relations = await checkRelations(tenantId, req.user.id, changesContact ? body.contact_id : undefined, 'tuteur_id' in body ? body.tuteur_id : undefined);
      if ('error' in relations) return res.status(400).json({ error: relations.error });

      const update: Values = { ...stage.values, updated_at: new Date().toISOString() };
      if ('tuteur_id' in body) update.tuteur_id = typeof body.tuteur_id === 'string' && body.tuteur_id ? body.tuteur_id : null;
      if (changesContact) Object.assign(update, { contact_id: body.contact_id }, identityOf(relations.contact));
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'stagiaires').update(update).eq('id', existing.id);
      if (error) throw error;

      const { data: saved } = await tenantScopedFrom(supabaseAdmin, tenantId, 'stagiaires').select('*').eq('id', existing.id).maybeSingle();
      const row = saved || { ...existing, ...update };
      const contacts = await loadContacts(tenantId, [row.contact_id]);
      const contact = contacts.get(row.contact_id) || null;
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, 'Stagiaire modifié', `${row.prenom || ''} ${row.nom}`.trim(), existing.id, 'stagiaire', 'Ressources humaines');
      res.json(present(row, contact));
    } catch (e: any) { fail(res, e, 'Modification du stagiaire impossible.'); }
  });

  app.delete('/api/stagiaires/:id', guard, async (req: any, res: any) => {
    try {
      const tenantId = await tenantOf(req);
      const { data: existing, error: readError } = await tenantScopedFrom(supabaseAdmin, tenantId, 'stagiaires').select('id, prenom, nom').eq('id', req.params.id).maybeSingle();
      if (readError && !isMissingTable(readError)) throw readError;
      if (!existing) return res.status(404).json({ error: 'Stagiaire introuvable pour ce cabinet.' });
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'stagiaires').delete().eq('id', existing.id);
      if (error) throw error;
      await purgeAttachments(tenantId, existing.id);
      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, 'Stagiaire supprimé', `${existing.prenom || ''} ${existing.nom}`.trim(), existing.id, 'stagiaire', 'Ressources humaines');
      res.json({ success: true });
    } catch (e: any) { fail(res, e, 'Suppression du stagiaire impossible.'); }
  });
}
