import { protegerRemplacement } from '../blockSnapshots';
import { withProjectLotTitles } from '../proLotTitles';
// Phase 7 extraction — moved verbatim out of server.ts's "─── DPGF Items
// CRUD ───" and "─── DPGFs CRUD ───" sections (dpgf_items are children of a
// parent dpgfs row — kept together as one domain module). GET
// /api/dpgf/:projectId joins from the Projects section (server/routes/projects.ts)
// this same lot — it's the read counterpart of the mutations already here,
// just never extracted alongside them. GET/POST /api/projects/:projectId/dpgf
// joins in a later lot: a different route shape (one JSON blob per project,
// upserted wholesale) than the per-field CRUD below, but the same `dpgfs`
// table.
//
// This is also, since the CCTP consolidation (see CLAUDE.md's "Le CCTP n'est
// pas un document séparé" section), the ONLY document endpoint the CCTP
// editor talks to: CCTPEditor.tsx writes `cctpDescription`/`cctpOnly` fields
// straight onto this same lots/chapitres/lignes tree (« le CCTP partage le
// même dpgf.lots ») rather than a separate document. There used to be a
// parallel `cctps` table with its own GET/POST /api/projects/:projectId/cctp
// route (server/routes/cctps.ts, now removed) that no production UI ever
// wrote to through the live CCTPEditor — see that CLAUDE.md section for why
// the table itself is left in place, unused, rather than dropped.
import type { Express } from 'express';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { assertTenantEntity } from '../assertTenantEntity';
import { remonterPrixOffre } from '../articlePrices';
import { appliquerOperation, DpgfLignesError, type Operation } from '../dpgfLignes';
import { appliquerOperationCctp, type OperationCctp } from '../cctpTextes';
import { PAR_AGENT } from '../../src/lib/marqueurRedaction';
import { compactSyncLogRowQuietly } from '../syncLogRetention';
import { LABEL_INSTANTANE_AUTO, estInstantaneAuto, instantaneTropRecent, instantanesAElaguer, MAX_INSTANTANES_AUTO } from '../../src/lib/instantanes';
import { estamperModifications } from '../../src/lib/modifications';
import { recordAgentChange, summarizeOperation, type AgentChangeResource } from '../agentChanges';

/**
 * Un seul écrivain à la fois par DPGF DANS CE PROCESSUS. Combiné à la relecture juste
 * avant l'écriture (voir POST .../dpgf/lignes), cela couvre deux appels d'agent ou de MCP
 * simultanés. Ce n'est PAS un verrou de base : `dpgfs` n'a ni `updated_at` ni version, et
 * la comparaison sur la colonne `data` (texte de plusieurs centaines de Ko) ne passe pas
 * dans une requête PostgREST.
 */
const verrousDpgf = new Map<string, Promise<unknown>>();
export async function sousVerrou<T>(cle: string, travail: () => Promise<T>): Promise<T> {
  const precedent = verrousDpgf.get(cle) ?? Promise.resolve();
  const suite = precedent.catch(() => undefined).then(travail);
  verrousDpgf.set(cle, suite);
  try { return await suite; } finally { if (verrousDpgf.get(cle) === suite) verrousDpgf.delete(cle); }
}
export const brut = (row: any): string => (typeof row?.data === 'string' ? row.data : JSON.stringify(row?.data ?? null));



/** Journalise une écriture d'agent pour la validation ou l'annulation depuis les toasts. */
async function journaliser(supabaseAdmin: any, tenantId: string, userId: string, projectId: string,
  resource: AgentChangeResource, operation: any, avant: string): Promise<string | null> {
  const apres = await loadRow(supabaseAdmin, tenantId, projectId).catch(() => null);
  if (!apres) return null;
  return recordAgentChange(supabaseAdmin, {
    tenantId, userId, projectId, resource, action: String(operation?.action ?? ''),
    summary: summarizeOperation(resource, operation), before: avant, after: brut(apres),
  });
}

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
}

/**
 * Lit la ligne dpgfs du projet (document + offres), ou null si le DPGF
 * n'existe pas encore. Distinct de la lecture de GET /dpgf : celle-ci ne rend
 * que le document parsé, pour ne rien changer au contrat qu'useDPGF.ts et
 * ProTab.tsx lui connaissent déjà.
 */
export async function loadRow(supabaseAdmin: any, tenantId: string, projectId: string) {
  const { data, error } = await supabaseAdmin.from('dpgfs').select('*')
    .eq('project_id', projectId).eq('tenant_id', tenantId).single();
  if (error && error.code !== 'PGRST116') throw error;
  return data ?? null;
}

/** Signale les anciennes routes ligne-à-ligne sans casser leurs consommateurs. */
function legacyDpgfItemsHeaders(res: any) {
  res.set('Deprecation', 'true');
  res.set('Sunset', 'Wed, 31 Mar 2027 23:59:59 GMT');
  res.set('Link', '</api/projects/{projectId}/dpgf>; rel="successor-version"');
  res.set('Warning', '299 ArchiOffice "dpgf_items est déprécié ; utiliser le document structuré /api/projects/:projectId/dpgf"');
}

export function registerDpgfRoutes(app: Express, { supabaseAdmin, getTenantId, getUserName, logActivity }: RouteDeps) {
  app.get('/api/projects/:projectId/dpgf', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      const { data: dpgf, error } = await supabaseAdmin.from('dpgfs').select('*').eq('project_id', projectId).eq('tenant_id', tenantId).single();
      if (error && error.code !== 'PGRST116') throw error;
      if (dpgf) {
        const document = await withProjectLotTitles(supabaseAdmin, tenantId, projectId, typeof (dpgf as any).data === 'string' ? JSON.parse((dpgf as any).data) : (dpgf as any).data);
        // `_rev` : la révision lue, à renvoyer avec la sauvegarde (POST ?baseRev=) pour que l'éditeur
        // sache qu'un autre écrivain a changé le document. Jamais écrite dans le document.
        res.json({ ...document, _rev: Number((dpgf as any).revision ?? 0) });
      } else {
        res.status(404).json({ error: "DPGF not found" });
      }
    } catch (error) {
      console.error("[GET /api/projects/:projectId/dpgf]", error);
      res.status(500).json({ error: "Failed to fetch DPGF" });
    }
  });

  app.post('/api/projects/:projectId/dpgf', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      const { _rev: _ignoree, ...data } = req.body ?? {};
      const id = data.id === 'new' ? crypto.randomUUID() : (data.id || crypto.randomUUID());
      data.id = id;
      // Sauvegarde de l'éditeur PRO : `baseRev` est la révision qu'il a lue. Si le document stocké a
      // changé depuis (approbation d'une proposition, agent IA, autre onglet), on n'écrase rien : 409.
      // Sans `baseRev` (autres appelants), l'écriture reste celle d'avant.
      const baseRevRaw = req.query?.baseRev;
      const baseRev = baseRevRaw === undefined ? undefined : Number(baseRevRaw);
      if (baseRev !== undefined && (!Number.isInteger(baseRev) || baseRev < 0)) {
        return res.status(400).json({ error: 'Révision du document illisible.' });
      }
      const { data: existing } = await supabaseAdmin.from('dpgfs').select('id,data').eq('project_id', projectId).eq('tenant_id', tenantId).single();
      if (existing) {
        // Un DPGF qui porte des lots n'est jamais remplacé par un document sans lot sans confirmation explicite
        // (`?confirmEmpty=1`, posé par l'éditeur quand la personne vient de tout supprimer).
        try {
          const stocke = typeof existing.data === 'string' ? JSON.parse(existing.data) : existing.data;
          if (await protegerRemplacement({
            req, res, supabaseAdmin, tenantId, projectId, block: 'dpgfs', label: 'le DPGF',
            existant: stocke?.lots, entrant: data.lots, ligneExistante: { data: existing.data },
          })) return;
        } catch (e) { console.error('[POST /api/projects/:projectId/dpgf] contrôle du vidage', e); }
        // Dernière modification de chaque lot, chapitre et article : le serveur fait foi (sa date, le nom de la
        // personne authentifiée). Un élément inchangé garde l'estampille enregistrée, quoi que le client envoie.
        let aEcrire = data;
        if (Array.isArray(data.lots)) {
          try {
            const avant = typeof existing.data === 'string' ? JSON.parse(existing.data) : existing.data;
            const auteur = await getUserName(tenantId, req.user.id, req.user.email);
            aEcrire = estamperModifications(avant, data, auteur || 'Équipe', new Date().toISOString());
          } catch (e) { console.error('[POST /api/projects/:projectId/dpgf] estampille des modifications', e); }
        }
        let update = supabaseAdmin.from('dpgfs').update({ data: JSON.stringify(aEcrire) }).eq('project_id', projectId).eq('tenant_id', tenantId);
        if (baseRev !== undefined) update = update.eq('revision', baseRev);
        const { data: written, error: writeError } = await update.select('revision');
        if (writeError) throw writeError;
        if (!written?.length) {
          return res.status(409).json({
            error: 'Le document a été modifié ailleurs depuis sa lecture : rien n\'a été enregistré.',
            code: 'DOC_STALE',
          });
        }
        return res.json({ ...aEcrire, _rev: Number(written[0].revision ?? 0) });
      } else {
        await supabaseAdmin.from('dpgfs').insert({ id, tenant_id: tenantId, project_id: projectId, data: JSON.stringify(data) });
        const { data: project } = await supabaseAdmin.from('projects').select('name').eq('id', projectId).eq('tenant_id', tenantId).maybeSingle();
        const projectName = (project as any)?.name || '';
        const userName = await getUserName(tenantId, req.user.id, req.user.email);
        logActivity(tenantId, req.user.id, userName, `Création du DPGF du projet "${projectName}"`, projectName, id, 'dpgf', 'Situations/DPGF');
      }
      res.json({ ...data, _rev: 0 });
    } catch (error) {
      console.error("[POST /api/projects/:projectId/dpgf]", error);
      res.status(500).json({ error: "Failed to save DPGF" });
    }
  });

  // ── Écriture de lignes (outil manage_dpgf des agents et du MCP) ─────────────
  // Une opération ciblée (ajout, modification, suppression de lignes) appliquée au
  // document par server/dpgfLignes.ts, puis totaux recalculés. `dry_run: true` rend le
  // rapport sans rien écrire (confirmation en deux temps d'une suppression).
  app.post('/api/projects/:projectId/dpgf/lignes', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      // L'auteur d'un marqueur posé par cette route est toujours un agent : jamais lu dans la requête.
      const { dry_run: aBlanc, par: _ignore, ...corps } = req.body ?? {};
      const operation = { ...corps, par: PAR_AGENT };
      const rapport = await sousVerrou(`${tenantId}:${projectId}`, async () => {
        for (let essai = 0; essai < 3; essai++) {
          const row = await loadRow(supabaseAdmin, tenantId, projectId);
          if (!row) throw new DpgfLignesError("Ce projet n'a pas de DPGF.", 404);
          const lu = brut(row);
          const avant = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
          const { doc, rapport } = appliquerOperation(avant, operation as Operation);
          if (aBlanc === true) return { ...rapport, dry_run: true };
          // Relecture juste avant d'écrire : si l'application web a enregistré entre-temps,
          // on rejoue l'opération sur le document à jour au lieu de l'écraser.
          const frais = await loadRow(supabaseAdmin, tenantId, projectId);
          if (!frais || brut(frais) !== lu) continue;
          // Les lignes que l'outil a touchées sont datées « Agent IA », comme leurs marqueurs.
          const estampille = estamperModifications(avant, doc as any, PAR_AGENT, new Date().toISOString());
          const { error } = await supabaseAdmin.from('dpgfs')
            .update({ data: JSON.stringify(estampille) }).eq('id', row.id).eq('tenant_id', tenantId);
          if (error) throw error;
          const userName = await getUserName(tenantId, req.user.id, req.user.email);
          logActivity(tenantId, req.user.id, userName, `DPGF : ${operation?.action} (outil agent)`, '', row.id, 'dpgf', 'Situations/DPGF');
          const changeId = await journaliser(supabaseAdmin, tenantId, req.user.id, projectId, 'dpgf', operation, lu);
          return changeId ? { ...rapport, change_id: changeId } : rapport;
        }
        throw new DpgfLignesError("Le DPGF a été modifié pendant l'opération : relance la demande.", 409);
      });
      res.json({ success: true, ...rapport });
    } catch (e: any) {
      if (e instanceof DpgfLignesError) return res.status(e.status).json({ error: e.message });
      console.error('[POST /api/projects/:projectId/dpgf/lignes]', e);
      res.status(500).json({ error: "Échec de l'écriture dans le DPGF." });
    }
  });

  // Écriture ciblée des TEXTES du CCTP (outil manage_cctp, agents et MCP) : texte d'un lot, d'un
  // chapitre ou d'un article, ou ajout d'articles réservés au CCTP. Appliquée par
  // server/cctpTextes.ts sous le même verrou et la même relecture que .../dpgf/lignes.
  app.post('/api/projects/:projectId/cctp/textes', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      const { dry_run: aBlanc, par: _ignore, ...corps } = req.body ?? {};
      const operation = { ...corps, par: PAR_AGENT };
      const rapport = await sousVerrou(`${tenantId}:${projectId}`, async () => {
        for (let essai = 0; essai < 3; essai++) {
          const row = await loadRow(supabaseAdmin, tenantId, projectId);
          if (!row) throw new DpgfLignesError("Ce projet n'a pas de DPGF/CCTP.", 404);
          const lu = brut(row);
          const avant = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
          const { doc, rapport } = appliquerOperationCctp(avant, operation as OperationCctp);
          if (aBlanc === true) return { ...rapport, dry_run: true };
          const frais = await loadRow(supabaseAdmin, tenantId, projectId);
          if (!frais || brut(frais) !== lu) continue;
          const estampille = estamperModifications(avant, doc as any, PAR_AGENT, new Date().toISOString());
          const { error } = await supabaseAdmin.from('dpgfs')
            .update({ data: JSON.stringify(estampille) }).eq('id', row.id).eq('tenant_id', tenantId);
          if (error) throw error;
          const userName = await getUserName(tenantId, req.user.id, req.user.email);
          logActivity(tenantId, req.user.id, userName, `CCTP : ${operation?.action} (outil agent)`, '', row.id, 'dpgf', 'Situations/DPGF');
          const changeId = await journaliser(supabaseAdmin, tenantId, req.user.id, projectId, 'cctp', operation, lu);
          return changeId ? { ...rapport, change_id: changeId } : rapport;
        }
        throw new DpgfLignesError("Le CCTP a été modifié pendant l'opération : relance la demande.", 409);
      });
      res.json({ success: true, ...rapport });
    } catch (e: any) {
      if (e instanceof DpgfLignesError) return res.status(e.status).json({ error: e.message });
      console.error('[POST /api/projects/:projectId/cctp/textes]', e);
      res.status(500).json({ error: "Échec de l'écriture dans le CCTP." });
    }
  });

  // ── Instantanés de phase / indice ─────────────────────────────────────────
  app.get('/api/projects/:projectId/dpgf/versions', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'dpgf_versions')
        .select('id,label,phase,version,created_by,created_at').eq('project_id', req.params.projectId)
        .order('created_at', { ascending: false });
      if (error) throw error;
      res.json(data ?? []);
    } catch (e: any) {
      console.error('[GET dpgf/versions]', e);
      res.status(500).json({ error: 'Failed to fetch DPGF versions' });
    }
  });

  app.post('/api/projects/:projectId/dpgf/versions', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const row = await loadRow(supabaseAdmin, tenantId, req.params.projectId);
      if (!row) return res.status(404).json({ error: "Ce projet n'a pas de DPGF" });
      let document = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
      // Instantané automatique de l'éditeur (toutes les 10 minutes) : le libellé est posé ICI, jamais lu
      // dans la requête, pour que le client ne puisse ni se faire passer pour un instantané automatique
      // (et être élagué) ni nommer le sien autrement.
      const auto = req.body?.auto === true;
      const label = auto ? LABEL_INSTANTANE_AUTO : String(req.body?.label || '').trim();
      if (!label) return res.status(400).json({ error: 'Le libellé est obligatoire' });
      if (!auto && estInstantaneAuto(label)) return res.status(400).json({ error: 'Ce libellé est réservé aux instantanés automatiques.' });
      // L'éditeur peut figer SA version (modifications non enregistrées d'un conflit) au lieu du
      // document stocké : elle reste restaurable depuis l'historique, rien n'est perdu.
      if (req.body?.document !== undefined) {
        const local = req.body.document;
        if (!local || typeof local !== 'object' || Array.isArray(local) || !Array.isArray(local.lots)) {
          return res.status(400).json({ error: 'Le document à figer est invalide.' });
        }
        const { _rev: _ignoree, ...propre } = local;
        document = propre;
      }
      if (auto) {
        // Au plus un instantané automatique toutes les 9 minutes par affaire (plusieurs onglets, client
        // qui s'emballe) et jamais deux fois le même document de suite.
        const { data: derniers, error: dernierError } = await tenantScopedFrom(supabaseAdmin, tenantId, 'dpgf_versions')
          .select('id,created_at,document').eq('project_id', req.params.projectId).eq('label', LABEL_INSTANTANE_AUTO)
          .order('created_at', { ascending: false }).limit(1);
        if (dernierError) throw dernierError;
        const dernier = derniers?.[0];
        if (dernier && instantaneTropRecent(dernier.created_at, Date.now())) return res.status(200).json({ skipped: true, reason: 'too_recent' });
        const precedent = typeof dernier?.document === 'string' ? dernier.document : JSON.stringify(dernier?.document ?? null);
        if (dernier && precedent === JSON.stringify(document)) return res.status(200).json({ skipped: true, reason: 'unchanged' });
      }
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'dpgf_versions').insert({
        id: crypto.randomUUID(),
        project_id: req.params.projectId, dpgf_id: row.id, label,
        phase: req.body?.phase || null, version: req.body?.version || document?.version || null,
        document, created_by: req.user.id, created_at: new Date().toISOString(),
      }).select().single();
      if (error) throw error;
      if (auto) {
        // Élagage en meilleur effort : l'instantané est déjà écrit, un échec ici ne doit pas le faire perdre.
        // Seuls les instantanés AUTOMATIQUES sont comptés : une version nommée n'est jamais supprimée.
        try {
          const { data: autos } = await tenantScopedFrom(supabaseAdmin, tenantId, 'dpgf_versions')
            .select('id').eq('project_id', req.params.projectId).eq('label', LABEL_INSTANTANE_AUTO)
            .order('created_at', { ascending: false }).limit(MAX_INSTANTANES_AUTO + 50);
          const aSupprimer = instantanesAElaguer(autos ?? []);
          if (aSupprimer.length) {
            await tenantScopedFrom(supabaseAdmin, tenantId, 'dpgf_versions').delete()
              .eq('project_id', req.params.projectId).eq('label', LABEL_INSTANTANE_AUTO).in('id', aSupprimer);
          }
        } catch (e) { console.error('[POST dpgf/versions] élagage des instantanés automatiques', e); }
      } else {
        // Version validée (nouvel indice) : le document est figé dans dpgf_versions, l'historique intermédiaire que
        // le déclencheur a recopié dans sync_log (100 ko par enregistrement) n'a plus d'utilité. On ne garde que
        // la dernière entrée de la ligne, en meilleur effort.
        await compactSyncLogRowQuietly(supabaseAdmin, tenantId, 'dpgfs', row.id);
      }
      res.status(201).json(data);
    } catch (e: any) {
      console.error('[POST dpgf/versions]', e);
      res.status(500).json({ error: 'Failed to snapshot DPGF' });
    }
  });

  app.post('/api/projects/:projectId/dpgf/versions/:versionId/restore', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const row = await loadRow(supabaseAdmin, tenantId, req.params.projectId);
      if (!row) return res.status(404).json({ error: "Ce projet n'a pas de DPGF" });
      const { data: snapshot, error: readError } = await tenantScopedFrom(supabaseAdmin, tenantId, 'dpgf_versions')
        .select('*').eq('id', req.params.versionId).eq('project_id', req.params.projectId).single();
      if (readError || !snapshot) return res.status(404).json({ error: 'Version introuvable' });
      const document = typeof snapshot.document === 'string' ? JSON.parse(snapshot.document) : snapshot.document;
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'dpgfs').update({ data: JSON.stringify(document) }).eq('id', row.id);
      if (error) throw error;
      res.json(document);
    } catch (e: any) {
      console.error('[POST dpgf/versions/:versionId/restore]', e);
      res.status(500).json({ error: 'Failed to restore DPGF version' });
    }
  });

  // ── Offres reçues des entreprises ──────────────────────────────────────────
  // Même raisonnement que server/routes/bpu.ts : une colonne séparée du
  // document, servie par ses propres endpoints — l'autosauvegarde du DPGF
  // réécrit `data` en bloc, une offre logée dedans serait effacée par la
  // sauvegarde suivant son import. Un DPGF verse désormais lui aussi ses
  // offres au comparatif ACT (lib/documentToAct.ts), au même titre qu'un BPU.

  app.get('/api/projects/:projectId/dpgf/offres', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const row = await loadRow(supabaseAdmin, tenantId, req.params.projectId);
      res.json(row?.offres ?? []);
    } catch (e: any) {
      console.error('[GET /api/projects/:projectId/dpgf/offres]', e);
      res.status(500).json({ error: 'Failed to fetch offres' });
    }
  });

  app.post('/api/projects/:projectId/dpgf/offres', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      const { offre } = req.body;
      if (!offre || typeof offre !== 'object') {
        return res.status(400).json({ error: 'Champ `offre` manquant ou invalide' });
      }
      const row = await loadRow(supabaseAdmin, tenantId, projectId);
      if (!row) return res.status(404).json({ error: "Ce projet n'a pas de DPGF" });

      const saved = { ...offre, id: offre.id || crypto.randomUUID(), importedAt: new Date().toISOString() };
      const offres = [...(row.offres ?? []), saved];

      const { error } = await supabaseAdmin.from('dpgfs')
        .update({ offres }).eq('id', row.id).eq('tenant_id', tenantId);
      if (error) throw error;

      const userName = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, userName, `Import de l'offre de "${saved.entrepriseNom}" sur le DPGF`, saved.entrepriseNom || '', saved.id, 'dpgf_offre', 'Situations/DPGF');

      // Remontée vers la bibliothèque d'ouvrages, en meilleur effort : l'offre
      // est déjà enregistrée, un échec ici ne doit pas la faire perdre.
      const documentDpgf = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
      let prixRemontes = 0;
      try {
        prixRemontes = await remonterPrixOffre(supabaseAdmin, tenantId, {
          projectId, sourceKind: 'dpgf', document: documentDpgf, offre: saved, userId: req.user.id,
        });
      } catch (e: any) {
        console.error('[POST dpgf/offres] remontée des prix', e);
      }

      res.status(201).json({ ...saved, prixRemontes });
    } catch (e: any) {
      console.error('[POST /api/projects/:projectId/dpgf/offres]', e);
      res.status(500).json({ error: "Failed to add offre: " + e.message });
    }
  });

  app.put('/api/projects/:projectId/dpgf/offres/:offreId', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const row = await loadRow(supabaseAdmin, tenantId, req.params.projectId);
      if (!row) return res.status(404).json({ error: "Ce projet n'a pas de DPGF" });

      const current = (row.offres ?? []) as any[];
      const idx = current.findIndex(o => o.id === req.params.offreId);
      if (idx < 0) return res.status(404).json({ error: 'Offre introuvable' });

      // L'identifiant reste celui de l'URL : le corps ne peut pas le déplacer.
      const updated = { ...current[idx], ...req.body, id: current[idx].id };
      const offres = current.map((o, i) => (i === idx ? updated : o));

      const { error } = await supabaseAdmin.from('dpgfs')
        .update({ offres }).eq('id', row.id).eq('tenant_id', tenantId);
      if (error) throw error;

      // Une correction de prix ou un changement de statut change ce que
      // l'offre dit : on rejoue la remontée, dont l'upsert sur `source_ref`
      // rectifie les observations déjà écrites au lieu de les doubler.
      const documentDpgf = typeof row.data === 'string' ? JSON.parse(row.data) : row.data;
      let prixRemontes = 0;
      try {
        prixRemontes = await remonterPrixOffre(supabaseAdmin, tenantId, {
          projectId: req.params.projectId, sourceKind: 'dpgf', document: documentDpgf,
          offre: updated, userId: req.user.id,
        });
      } catch (e: any) {
        console.error('[PUT dpgf/offres] remontée des prix', e);
      }

      res.json({ ...updated, prixRemontes });
    } catch (e: any) {
      console.error('[PUT /api/projects/:projectId/dpgf/offres/:offreId]', e);
      res.status(500).json({ error: 'Failed to update offre: ' + e.message });
    }
  });

  app.delete('/api/projects/:projectId/dpgf/offres/:offreId', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const row = await loadRow(supabaseAdmin, tenantId, req.params.projectId);
      if (!row) return res.status(404).json({ error: "Ce projet n'a pas de DPGF" });

      const current = (row.offres ?? []) as any[];
      const offres = current.filter(o => o.id !== req.params.offreId);
      if (offres.length === current.length) return res.status(404).json({ error: 'Offre introuvable' });

      const { error } = await supabaseAdmin.from('dpgfs')
        .update({ offres }).eq('id', row.id).eq('tenant_id', tenantId);
      if (error) throw error;
      res.json({ success: true });
    } catch (e: any) {
      console.error('[DELETE /api/projects/:projectId/dpgf/offres/:offreId]', e);
      res.status(500).json({ error: 'Failed to delete offre' });
    }
  });

  app.get('/api/dpgf/:projectId', async (req: any, res: any) => {
    try {
      legacyDpgfItemsHeaders(res);
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'dpgf_items').select('*').eq('project_id', req.params.projectId);
      if (error) throw error;
      res.json(data);
    } catch (e: any) { console.error(e); res.status(500).json({ error: "Failed to fetch dpgf items" }); }
  });

  app.post('/api/dpgf', async (req: any, res: any) => {
    try {
      legacyDpgfItemsHeaders(res);
      const tenantId = await getTenantId(req.user.id);
      const { id: bodyId, project_id, dpgf_id, lot_number, lot_title, item_number, description, unit, quantity, unit_price } = req.body;
      if (project_id && !(await assertTenantEntity(supabaseAdmin, 'projects', project_id, tenantId))) {
        return res.status(400).json({ error: "Projet introuvable pour ce cabinet." });
      }
      if (dpgf_id && !(await assertTenantEntity(supabaseAdmin, 'dpgfs', dpgf_id, tenantId))) {
        return res.status(400).json({ error: "DPGF introuvable pour ce cabinet." });
      }
      const id = bodyId || crypto.randomUUID();
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'dpgf_items')
        .insert({ id, project_id, dpgf_id, lot_number, lot_title, item_number, description, unit, quantity, unit_price })
        .select().single();
      if (error) throw error;
      res.status(201).json(data);
    } catch (e: any) {
      console.error('[POST /api/dpgf]', e);
      res.status(500).json({ error: 'Failed to create DPGF item: ' + e.message });
    }
  });

  app.put('/api/dpgf/:id', async (req: any, res: any) => {
    try {
      legacyDpgfItemsHeaders(res);
      const tenantId = await getTenantId(req.user.id);
      const { lot_number, lot_title, item_number, description, unit, quantity, unit_price } = req.body;
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'dpgf_items')
        .update({ lot_number, lot_title, item_number, description, unit, quantity, unit_price })
        .eq('id', req.params.id).select().single();
      if (error) throw error;
      res.json(data);
    } catch (e: any) {
      console.error('[PUT /api/dpgf/:id]', e);
      res.status(500).json({ error: 'Failed to update DPGF item: ' + e.message });
    }
  });

  app.delete('/api/dpgf/:id', async (req: any, res: any) => {
    try {
      legacyDpgfItemsHeaders(res);
      const tenantId = await getTenantId(req.user.id);
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'dpgf_items').delete().eq('id', req.params.id);
      if (error) throw error;
      res.json({ success: true });
    } catch (e: any) {
      console.error('[DELETE /api/dpgf/:id]', e);
      res.status(500).json({ error: 'Failed to delete DPGF item' });
    }
  });

  app.post('/api/dpgfs', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { id: bodyId, project_id, title, version } = req.body;
      if (project_id && !(await assertTenantEntity(supabaseAdmin, 'projects', project_id, tenantId))) {
        return res.status(400).json({ error: "Projet introuvable pour ce cabinet." });
      }
      const id = bodyId || crypto.randomUUID();
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'dpgfs').insert({ id, project_id, title, version }).select().single();
      if (error) throw error;
      res.status(201).json(data);
    } catch (e: any) {
      console.error('[POST /api/dpgfs]', e);
      res.status(500).json({ error: 'Failed to create DPGF: ' + e.message });
    }
  });

  app.put('/api/dpgfs/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { title, version } = req.body;
      const { data, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'dpgfs').update({ title, version }).eq('id', req.params.id).select().single();
      if (error) throw error;
      res.json(data);
    } catch (e: any) {
      console.error('[PUT /api/dpgfs/:id]', e);
      res.status(500).json({ error: 'Failed to update DPGF: ' + e.message });
    }
  });

  app.delete('/api/dpgfs/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'dpgfs').delete().eq('id', req.params.id);
      if (error) throw error;
      res.json({ success: true });
    } catch (e: any) {
      console.error('[DELETE /api/dpgfs/:id]', e);
      res.status(500).json({ error: 'Failed to delete DPGF' });
    }
  });
}
