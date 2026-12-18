// Échéancier des honoraires : prévisionnel de paiement de l'agence (table honoraires_echeances).
// Données financières : un rôle limité (chef de projet) n'y a pas accès, comme aux factures.
// Import du classeur « Planning des règlements d'honoraires » : le navigateur lit le fichier
// (src/lib/honorairesPlanning.ts), le serveur rapproche les affaires puis écrit.
import type { Express } from 'express';
import { createHash } from 'node:crypto';
import { getCallerRole, isRestrictedRole } from '../invoiceAccess';
import { estStatutEcheance } from '../../src/lib/honorairesPlanning';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

type Row = Record<string, any>;

const MAX_LIGNES_IMPORT = 5000;
const COLONNES = 'id, project_id, mission, libelle, montant_ht, date_prevue, statut, numero_note, notes, created_at';
const RE_MOIS = /^\d{4}-\d{2}$/;
const RE_DATE = /^\d{4}-\d{2}-\d{2}$/;

class Refus extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const texte = (v: unknown, max = 300): string | null => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
};

function dateMois(v: unknown, label = 'Date'): string {
  const s = String(v ?? '');
  if (RE_DATE.test(s) && !Number.isNaN(Date.parse(s))) return `${s.slice(0, 7)}-01`;
  if (RE_MOIS.test(s)) return `${s}-01`;
  throw new Refus(400, `${label} invalide : format attendu AAAA-MM ou AAAA-MM-JJ.`);
}

function montant(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n === 0 || Math.abs(n) > 1e9) throw new Refus(400, 'Montant HT invalide (nombre non nul attendu).');
  return Math.round(n * 100) / 100;
}

const normaliser = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function registerHonorairesEcheancesRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  const base = '/api/honoraires-echeances';

  async function contexte(req: any) {
    const tenantId = await getTenantId(req.user.id);
    const role = await getCallerRole(supabaseAdmin, tenantId, req.user.id);
    if (isRestrictedRole(role)) throw new Refus(403, "Votre rôle ne donne pas accès aux honoraires de l'agence.");
    return tenantId;
  }

  async function affaire(projectId: unknown, tenantId: string): Promise<Row> {
    const id = texte(projectId);
    if (!id) throw new Refus(400, 'Affaire manquante.');
    const { data } = await supabaseAdmin.from('projects').select('id, name, project_code, reference').eq('id', id).eq('tenant_id', tenantId).maybeSingle();
    if (!data) throw new Refus(400, 'Affaire introuvable pour ce cabinet.');
    return data;
  }

  function reponse(res: any, e: any, route: string) {
    if (e instanceof Refus) return res.status(e.status).json({ error: e.message });
    console.error(`[honoraires-echeances] ${route}`, e);
    return res.status(500).json({ error: "Erreur lors du traitement de l'échéancier d'honoraires." });
  }

  function corps(body: Row, partiel: boolean): Row {
    const out: Row = {};
    if (!partiel || body.date_prevue !== undefined) out.date_prevue = dateMois(body.date_prevue, 'Mois de règlement');
    if (!partiel || body.montant_ht !== undefined) out.montant_ht = montant(body.montant_ht);
    if (body.statut !== undefined) {
      if (!estStatutEcheance(body.statut)) throw new Refus(400, 'Statut inconnu (prevu, facture ou paye).');
      out.statut = body.statut;
    }
    for (const k of ['mission', 'libelle', 'numero_note'] as const) if (body[k] !== undefined) out[k] = texte(body[k], 120);
    if (body.notes !== undefined) out.notes = texte(body.notes, 2000);
    return out;
  }

  // Lecture : de `from` à `to` (AAAA-MM, inclus), éventuellement une seule affaire.
  app.get(base, async (req: any, res: any) => {
    try {
      const tenantId = await contexte(req);
      let q = supabaseAdmin.from('honoraires_echeances').select(COLONNES).eq('tenant_id', tenantId).order('date_prevue', { ascending: true }).limit(20000);
      if (req.query.from) q = q.gte('date_prevue', dateMois(req.query.from, 'from'));
      if (req.query.to) { const [a, m] = String(req.query.to).split('-').map(Number); q = q.lt('date_prevue', dateMois(m === 12 ? `${a + 1}-01` : `${a}-${String(m + 1).padStart(2, '0')}`, 'to')); }
      if (req.query.project_id) q = q.eq('project_id', String(req.query.project_id));
      const { data, error } = await q;
      if (error) throw error;
      const ids = [...new Set((data || []).map((r: Row) => r.project_id))];
      const projets: Row[] = ids.length
        ? ((await supabaseAdmin.from('projects').select('id, name, project_code, reference').eq('tenant_id', tenantId).in('id', ids)).data || [])
        : [];
      res.json({ echeances: data || [], projets });
    } catch (e) { reponse(res, e, 'GET'); }
  });

  app.post(base, async (req: any, res: any) => {
    try {
      const tenantId = await contexte(req);
      const projet = await affaire(req.body?.project_id, tenantId);
      const ligne = { statut: 'prevu', ...corps(req.body || {}, false), tenant_id: tenantId, project_id: projet.id };
      const { data, error } = await supabaseAdmin.from('honoraires_echeances').insert(ligne).select(COLONNES).single();
      if (error) throw error;
      res.status(201).json(data);
    } catch (e) { reponse(res, e, 'POST'); }
  });

  app.put(`${base}/:id`, async (req: any, res: any) => {
    try {
      const tenantId = await contexte(req);
      const patch = corps(req.body || {}, true);
      if (!Object.keys(patch).length) throw new Refus(400, 'Rien à modifier.');
      const { data, error } = await supabaseAdmin.from('honoraires_echeances').update(patch).eq('id', req.params.id).eq('tenant_id', tenantId).select(COLONNES).maybeSingle();
      if (error) throw error;
      if (!data) throw new Refus(404, 'Échéance introuvable.');
      res.json(data);
    } catch (e) { reponse(res, e, 'PUT'); }
  });

  app.delete(`${base}/:id`, async (req: any, res: any) => {
    try {
      const tenantId = await contexte(req);
      const { data: existante } = await supabaseAdmin.from('honoraires_echeances').select('id').eq('id', req.params.id).eq('tenant_id', tenantId).maybeSingle();
      if (!existante) throw new Refus(404, 'Échéance introuvable.');
      const { error } = await supabaseAdmin.from('honoraires_echeances').delete().eq('id', req.params.id).eq('tenant_id', tenantId);
      if (error) throw error;
      res.json({ success: true });
    } catch (e) { reponse(res, e, 'DELETE'); }
  });

  // ── Import du classeur ───────────────────────────────────────────────

  /** Affaire du cabinet qui correspond à un « 17011 - Nom » du classeur : par numéro, sinon par nom identique. */
  function rapprocher(code: string, nom: string, projets: Row[]): Row | null {
    const parCode = projets.filter(p => [p.project_code, p.reference].some((v: unknown) => texte(v) === code));
    if (parCode.length === 1) return parCode[0];
    if (parCode.length > 1) return null;
    const n = normaliser(nom);
    const parNom = projets.filter(p => normaliser(String(p.name ?? '')) === n);
    return parNom.length === 1 ? parNom[0] : null;
  }

  function lireAffaires(body: Row): Row[] {
    const affaires = Array.isArray(body?.affaires) ? body.affaires : null;
    if (!affaires) throw new Refus(400, 'Contenu du classeur manquant.');
    const total = affaires.reduce((s: number, a: Row) => s + (Array.isArray(a?.echeances) ? a.echeances.length : 0), 0);
    if (total > MAX_LIGNES_IMPORT) throw new Refus(400, `Trop de lignes (${MAX_LIGNES_IMPORT} au plus).`);
    return affaires;
  }

  app.post(`${base}/import/preview`, async (req: any, res: any) => {
    try {
      const tenantId = await contexte(req);
      const affaires = lireAffaires(req.body);
      const { data: projets } = await supabaseAdmin.from('projects').select('id, name, project_code, reference').eq('tenant_id', tenantId);
      const liste: Row[] = projets || [];
      res.json({
        affaires: affaires.map((a: Row) => {
          const trouve = rapprocher(String(a.code ?? ''), String(a.nom ?? ''), liste);
          const echeances: Row[] = Array.isArray(a.echeances) ? a.echeances : [];
          return {
            code: a.code, nom: a.nom, feuille: a.feuille ?? null,
            nb: echeances.length,
            total: Math.round(echeances.reduce((s, e) => s + Number(e.montant || 0), 0) * 100) / 100,
            project_id: trouve?.id ?? null,
          };
        }),
        projets: liste.map(p => ({ id: p.id, name: p.name, project_code: p.project_code ?? null, reference: p.reference ?? null })),
      });
    } catch (e) { reponse(res, e, 'import/preview'); }
  });

  app.post(`${base}/import/commit`, async (req: any, res: any) => {
    try {
      const tenantId = await contexte(req);
      const affaires = lireAffaires(req.body);
      const choix: Record<string, string | null> = req.body?.choix && typeof req.body.choix === 'object' ? req.body.choix : {};
      const lignes: Row[] = [];
      const ignorees: string[] = [];
      for (const [i, a] of affaires.entries()) {
        const cle = `${a.feuille ?? ''}|${a.code}|${i}`;
        const idChoisi = choix[cle] ?? choix[String(i)];
        if (!idChoisi) { ignorees.push(`${a.code} ${a.nom}`); continue; }
        const projet = await affaire(idChoisi, tenantId);
        const compteur = new Map<string, number>();
        for (const e of Array.isArray(a.echeances) ? a.echeances : []) {
          const date = dateMois(e.date, `Date (${a.code})`);
          const m = montant(e.montant);
          const statut = estStatutEcheance(e.statut) ? e.statut : 'prevu';
          const brut = `${a.code}|${date}|${m}`;
          const n = (compteur.get(brut) ?? 0) + 1;
          compteur.set(brut, n);
          lignes.push({
            tenant_id: tenantId, project_id: projet.id, montant_ht: m, date_prevue: date, statut,
            numero_note: texte(e.note, 60),
            import_key: createHash('sha1').update(`${brut}|${n}`).digest('hex'),
          });
        }
      }
      // Les empreintes déjà écrites sont écartées avant l'écriture : le décompte ne dépend pas de ce que
      // renvoie le serveur de base pour un doublon ignoré.
      const projets = [...new Set(lignes.map(l => l.project_id))];
      const existantes = new Set<string>();
      if (projets.length) {
        const { data } = await supabaseAdmin.from('honoraires_echeances').select('import_key').eq('tenant_id', tenantId).in('project_id', projets).not('import_key', 'is', null).limit(50000);
        for (const r of data || []) existantes.add(r.import_key);
      }
      const nouvelles = lignes.filter(l => !existantes.has(l.import_key));
      for (let i = 0; i < nouvelles.length; i += 500) {
        const { error } = await supabaseAdmin.from('honoraires_echeances')
          .upsert(nouvelles.slice(i, i + 500), { onConflict: 'tenant_id,project_id,import_key', ignoreDuplicates: true });
        if (error) throw error;
      }
      const crees = nouvelles.length;
      res.json({ crees, dejaPresentes: lignes.length - crees, ignorees });
    } catch (e) { reponse(res, e, 'import/commit'); }
  });
}
