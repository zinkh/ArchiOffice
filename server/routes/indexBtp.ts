// ── Index BTP (INSEE) ─────────────────────────────────────────────────────────
// Lecture des index BT, TP et divers de la construction pour la révision et
// l'actualisation des prix (src/lib/revisionPrix.ts), synchronisation à la
// demande avec l'INSEE (server/indexBtpInsee.ts) et saisie de secours.
//
// Tables globales (`ref_index_btp_*`) : pas de tenant_id, une valeur d'index
// est publique et la même pour tous les cabinets. Seul un administrateur de la
// plateforme écrit une valeur à la main ; une saisie propre à un cabinet se
// fait sur la situation elle-même (valeur figée dans `revision_indices`).
import type { Express } from 'express';
import { isSuperAdmin } from '../superAdminAuth';
import { synchroniserIndexBtp } from '../indexBtpInsee';

export interface RouteDeps {
  supabaseAdmin: any;
}

const PERIODE_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const CODE_RE = /^[A-Z0-9]{2,8}$/;
const MAX_CODES = 12;
const PAGE = 1000;
/** Entre deux synchronisations demandées par un cabinet (la tâche planifiée n'est pas concernée). */
const DELAI_SYNC_MS = 10 * 60 * 1000;
let derniereDemande = 0;

export function registerIndexBtpRoutes(app: Express, { supabaseAdmin }: RouteDeps) {
  app.get('/api/index-btp/series', async (_req: any, res: any) => {
    try {
      const [series, sync] = await Promise.all([
        supabaseAdmin.from('ref_index_btp_series').select('*').order('code'),
        supabaseAdmin.from('ref_index_btp_sync').select('*').order('started_at', { ascending: false }).limit(5),
      ]);
      if (series.error) throw series.error;
      const journal = sync.error ? [] : (sync.data ?? []);
      res.json({
        series: series.data ?? [],
        derniere_sync: journal.find((j: any) => j.finished_at) ?? null,
        derniere_sync_reussie: journal.find((j: any) => j.ok) ?? null,
      });
    } catch (e: any) {
      console.error('[GET /api/index-btp/series]', e);
      res.status(500).json({ error: 'Lecture des index BTP impossible.' });
    }
  });

  app.get('/api/index-btp/valeurs', async (req: any, res: any) => {
    try {
      const codes = String(req.query.codes ?? '').split(',').map((c) => c.trim().toUpperCase()).filter(Boolean);
      if (!codes.length || codes.length > MAX_CODES || codes.some((c) => !CODE_RE.test(c))) {
        return res.status(400).json({ error: `De 1 à ${MAX_CODES} codes d'index (BT01, TP01...).` });
      }
      const depuis = req.query.depuis ? String(req.query.depuis) : '2010-01';
      const jusqua = req.query.jusqua ? String(req.query.jusqua) : '9999-12';
      if (!PERIODE_RE.test(depuis) || (jusqua !== '9999-12' && !PERIODE_RE.test(jusqua))) {
        return res.status(400).json({ error: 'Période invalide (AAAA-MM).' });
      }
      const valeurs: any[] = [];
      for (let debut = 0; ; debut += PAGE) {
        const { data, error } = await supabaseAdmin.from('ref_index_btp_valeurs')
          .select('code, periode, valeur, statut, source, valeur_precedente, revise_le, updated_at')
          .in('code', codes).gte('periode', depuis).lte('periode', jusqua)
          .order('code').order('periode')
          .range(debut, debut + PAGE - 1);
        if (error) throw error;
        valeurs.push(...(data ?? []));
        if (!data || data.length < PAGE) break;
      }
      res.json(valeurs.map((v) => ({ ...v, valeur: Number(v.valeur), valeur_precedente: v.valeur_precedente === null ? null : Number(v.valeur_precedente) })));
    } catch (e: any) {
      console.error('[GET /api/index-btp/valeurs]', e);
      res.status(500).json({ error: 'Lecture des index BTP impossible.' });
    }
  });

  app.post('/api/index-btp/sync', async (req: any, res: any) => {
    try {
      const admin = await isSuperAdmin(supabaseAdmin, req.user);
      const attente = DELAI_SYNC_MS - (Date.now() - derniereDemande);
      if (!admin && attente > 0) {
        return res.status(429).json({ error: `Mise à jour déjà demandée il y a peu : réessayez dans ${Math.ceil(attente / 60000)} min.`, code: 'INDEX_SYNC_RECENT' });
      }
      derniereDemande = Date.now();
      const bilan = await synchroniserIndexBtp(supabaseAdmin);
      res.status(bilan.ok ? 200 : 502).json(bilan);
    } catch (e: any) {
      console.error('[POST /api/index-btp/sync]', e);
      res.status(500).json({ error: 'Synchronisation des index impossible.' });
    }
  });

  // Saisie de secours d'une valeur (INSEE injoignable, valeur lue au Journal
  // officiel ou au Moniteur) : administrateur de la plateforme seulement, la
  // table servant tous les cabinets. La prochaine synchronisation la remplace.
  app.put('/api/index-btp/valeurs', async (req: any, res: any) => {
    try {
      if (!(await isSuperAdmin(supabaseAdmin, req.user))) {
        return res.status(403).json({ error: "Réservé à l'administrateur de la plateforme : saisissez la valeur sur la situation." });
      }
      const code = String(req.body?.code ?? '').trim().toUpperCase();
      const periode = String(req.body?.periode ?? '');
      const valeur = Number(String(req.body?.valeur ?? '').replace(',', '.'));
      const statut = req.body?.statut === 'definitif' ? 'definitif' : 'provisoire';
      if (!CODE_RE.test(code) || !PERIODE_RE.test(periode) || !(valeur > 0)) {
        return res.status(400).json({ error: 'Code, période (AAAA-MM) et valeur positive attendus.' });
      }
      const { data: serie } = await supabaseAdmin.from('ref_index_btp_series').select('code').eq('code', code).maybeSingle();
      if (!serie) return res.status(404).json({ error: 'Index inconnu.' });
      const { data, error } = await supabaseAdmin.from('ref_index_btp_valeurs')
        .upsert({ code, periode, valeur, statut, source: 'manuel', obs_qual: null, updated_at: new Date().toISOString() }, { onConflict: 'code,periode' })
        .select().single();
      if (error) throw error;
      res.json(data);
    } catch (e: any) {
      console.error('[PUT /api/index-btp/valeurs]', e);
      res.status(500).json({ error: "Enregistrement de l'index impossible." });
    }
  });
}
