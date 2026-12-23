// QR code des plans : copie timbrée ou étiquette (cabinet), page de vérification de l'indice (publique, par jeton).
import type { Express } from 'express';
import { depotReadLimiter, planQrLimiter } from '../rateLimit';
import { linkForTenantFile } from '../projectShares/fileAccess';
import { loadAgency } from '../referencesDossier/data';
import { COINS, TAILLES_MM, timbrePdf, timbrerPlan, type Coin } from '../planQr/stamp';
import { PlanQrUnavailableError, TOKEN_RE, assurerLien, lienActif, revoquerLien } from '../planQr/store';
import { etatDuPlan } from '../planQr/suite';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

const MAX_PDF_BYTES = 100 * 1024 * 1024;

const estPdf = (buffer: Buffer) => buffer.subarray(0, 1024).includes('%PDF-');

function dateFr(iso: string | null | undefined): string | null {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' }) : null;
}

function nomFichier(plan: any, suffixe: string): string {
  const base = String(plan.name).replace(/\.[a-z0-9]{2,4}$/i, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'plan';
  const indice = String(plan.index || 'A').replace(/[^A-Za-z0-9]+/g, '') || 'A';
  return `${base}-ind-${indice}-${suffixe}.pdf`;
}

function planUrl(req: any, token: string): string {
  const base = (process.env.APP_URL || '').trim() || `${req.protocol}://${req.get('host')}`;
  return `${base.replace(/\/+$/, '')}/plan/${token}`;
}

export function registerPlanQrRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  const echec = (res: any, route: string, e: any, message: string) => {
    if (e instanceof PlanQrUnavailableError) return res.status(503).json({ error: e.message, code: 'PLAN_QR_UNAVAILABLE' });
    console.error(route, e);
    res.status(500).json({ error: message });
  };

  /** Le plan du cabinet, ou null après avoir répondu 404. */
  const chargerPlan = async (req: any, res: any): Promise<{ tenantId: string; plan: any } | null> => {
    const tenantId = await getTenantId(req.user.id);
    const { data: plan, error } = await supabaseAdmin.from('plans').select('*').eq('id', req.params.id).eq('tenant_id', tenantId).maybeSingle();
    if (error) throw error;
    if (plan?.project_id) return { tenantId, plan };
    res.status(404).json({ error: 'Plan introuvable.' });
    return null;
  };

  app.get('/api/plans/:id/qr', async (req: any, res: any) => {
    try {
      const charge = await chargerPlan(req, res);
      if (!charge) return;
      const lien = await lienActif(supabaseAdmin, charge.tenantId, charge.plan.id);
      res.json({ url: lien ? planUrl(req, lien.token) : null });
    } catch (e: any) { echec(res, '[GET /api/plans/:id/qr]', e, 'Impossible de lire le lien du plan.'); }
  });

  app.post('/api/plans/:id/qr/pdf', planQrLimiter, async (req: any, res: any) => {
    try {
      // Un QR code imprimé depuis le poste local mènerait à une adresse que personne d'autre ne peut ouvrir.
      if (process.env.OFFLINE_MODE === 'true') {
        return res.status(409).json({ error: 'Le QR code des plans se génère depuis la version en ligne : le lien doit être accessible depuis le chantier.' });
      }
      const mode = req.body?.mode === 'etiquette' ? 'etiquette' : 'plan';
      const coin: Coin = COINS.includes(req.body?.coin) ? req.body.coin : 'bas-gauche';
      const taille: number = TAILLES_MM.includes(req.body?.taille) ? req.body.taille : 25;
      const charge = await chargerPlan(req, res);
      if (!charge) return;
      const { tenantId, plan } = charge;

      let source: Buffer | null = null;
      if (mode === 'plan') {
        const { readStorageObject } = await import('@zinkh/archioffice-agents/server');
        const lu = await readStorageObject(supabaseAdmin, tenantId, plan.file_url);
        if (!lu) return res.status(404).json({ error: 'Le fichier du plan est introuvable.' });
        if (!estPdf(lu.buffer)) return res.status(415).json({ error: 'Ce plan n’est pas un PDF : utilisez l’étiquette à coller.' });
        if (lu.buffer.length > MAX_PDF_BYTES) return res.status(413).json({ error: 'Ce plan est trop lourd (100 Mo au plus) : utilisez l’étiquette à coller.' });
        source = lu.buffer;
      }

      const lien = await assurerLien(supabaseAdmin, tenantId, plan, req.user.id);
      const timbre = { url: planUrl(req, lien.token), index: plan.index || 'A', date: dateFr(plan.uploaded_at) };
      let pdf: Uint8Array;
      if (source) {
        try { pdf = await timbrerPlan(source, timbre, coin, taille); }
        catch (e) {
          console.error('[POST /api/plans/:id/qr/pdf] PDF illisible', e);
          return res.status(422).json({ error: 'Ce PDF est protégé ou illisible : utilisez l’étiquette à coller.' });
        }
      } else pdf = await timbrePdf(timbre, taille);

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${nomFichier(plan, source ? 'QR' : 'etiquette')}"`);
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
      res.send(Buffer.from(pdf));
    } catch (e: any) { echec(res, '[POST /api/plans/:id/qr/pdf]', e, 'Impossible de générer le QR code du plan.'); }
  });

  app.delete('/api/plans/:id/qr', async (req: any, res: any) => {
    try {
      const charge = await chargerPlan(req, res);
      if (!charge) return;
      await revoquerLien(supabaseAdmin, charge.tenantId, charge.plan.id);
      res.json({ success: true });
    } catch (e: any) { echec(res, '[DELETE /api/plans/:id/qr]', e, 'Impossible de désactiver le lien du plan.'); }
  });

  /** Lien non révoqué et état de la suite d'indices ; null si le jeton est inconnu ou désactivé. */
  const resoudre = async (token: string) => {
    if (!TOKEN_RE.test(token)) return null;
    const { data: lien, error } = await supabaseAdmin.from('plan_qr_links').select('*').eq('token', token).maybeSingle();
    if (error) throw error;
    if (!lien || lien.revoked_at) return null;
    const { data: plans, error: errPlans } = await supabaseAdmin.from('plans').select('*').eq('tenant_id', lien.tenant_id).eq('project_id', lien.project_id);
    if (errPlans) throw errPlans;
    return { lien, ...etatDuPlan<any>(plans || [], lien) };
  };
  const inconnu = (res: any) => res.status(404).json({ error: 'Ce lien n’est plus valide. Demandez le plan en vigueur à l’architecte.', code: 'LIEN_INVALIDE' });

  app.get('/api/public/plan/:token', depotReadLimiter, async (req: any, res: any) => {
    try {
      const r = await resoudre(req.params.token);
      if (!r) return inconnu(res);
      const { data: project } = await supabaseAdmin.from('projects').select('name').eq('id', r.lien.project_id).eq('tenant_id', r.lien.tenant_id).maybeSingle();
      const agence = await loadAgency(supabaseAdmin, r.lien.tenant_id);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        statut: r.statut,
        operation: project?.name ?? null,
        plan: r.enVigueur?.name ?? r.lien.plan_name,
        imprime: { indice: r.lien.plan_index, date: r.lien.plan_date },
        enVigueur: r.enVigueur ? { indice: r.enVigueur.index || 'A', date: r.enVigueur.uploaded_at } : null,
        architecte: agence.name,
      });
    } catch (e: any) { echec(res, '[GET /api/public/plan/:token]', e, 'Vérification momentanément indisponible.'); }
  });

  /** Lien temporaire vers l'indice en vigueur, jamais vers un indice périmé. */
  app.get('/api/public/plan/:token/fichier', depotReadLimiter, async (req: any, res: any) => {
    try {
      const r = await resoudre(req.params.token);
      if (!r?.enVigueur) return inconnu(res);
      const lien = await linkForTenantFile(supabaseAdmin, r.lien.tenant_id, r.enVigueur.file_url);
      if (!lien.ok) return res.status(lien.status).json({ error: lien.error });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ url: lien.url });
    } catch (e: any) { echec(res, '[GET /api/public/plan/:token/fichier]', e, 'Plan momentanément indisponible.'); }
  });
}
