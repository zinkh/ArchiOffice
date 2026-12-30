// TVA mensuelle à verser : /api/tva (écran /invoices/tva).
// Le calcul est dans src/lib/tvaMensuelle.ts ; ici, la lecture des données du
// cabinet, les encaissements, les achats, les réglages et les mois déclarés.
// Données financières : un rôle limité (chef de projet) n'y a pas accès.
import type { Express } from 'express';
import { getCallerRole, isRestrictedRole } from '../invoiceAccess';
import { fetchAllRows } from '../paginatedRead';
import { aujourdhuiParis } from '../encaissements';
import { arrondiCentime } from '../../src/lib/invoiceTotals';
import {
  alertesTva, avecRemboursement, deductionProposee, estMois, moisTva,
  type AchatTva, type Declaration, type DonneesTva, type EncaissementTva, type FactureTva,
} from '../../src/lib/tvaMensuelle';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
  requireTenantAdmin: (userId: string) => Promise<string>;
  getUserName: (tenantId: string, userId: string, email?: string) => Promise<string>;
  logActivity: (tenantId: string, userId: string, userName: string, action: string, target: string, targetId: string, targetType: string, category: string) => void;
}

type Row = Record<string, any>;
const COL_ACHAT = 'id, date_piece, date_deduction, fournisseur, libelle, categorie, montant_ht, montant_tva, taux_deduction, immobilisation, source, modifie';
const COL_PAIEMENT = 'id, invoice_id, date_encaissement, montant_ttc, montant_tva, source';
const COL_FACTURE = 'id, invoice_number, affaire_invoice_number, status, invoice_type, issue_date, amount, tax_amount, total_amount, vat_rate, corrects_invoice_id, project_id, description';

export class Refus extends Error {
  constructor(public status: number, message: string, public code?: string) { super(message); }
}

/** Table absente : la migration n'a pas été appliquée sur cette instance. */
const migrationAbsente = (e: any) => ['42P01', 'PGRST205'].includes(e?.code);

export function repondreErreur(res: any, e: any, route: string) {
  if (e instanceof Refus) return res.status(e.status).json({ error: e.message, code: e.code });
  if (migrationAbsente(e)) return res.status(503).json({ error: "Le calcul de la TVA n'est pas encore activé sur cette instance : la migration migrate_tva_mensuelle.sql est à appliquer.", code: 'TVA_NOT_MIGRATED' });
  if (e?.status && e.status < 500) return res.status(e.status).json({ error: e.message });
  console.error(`[tva] ${route}`, e);
  return res.status(500).json({ error: 'Erreur lors du traitement de la TVA.' });
}

const texte = (v: unknown, max = 300): string | null => {
  const s = String(v ?? '').trim();
  return s ? s.slice(0, max) : null;
};
function date(v: unknown, nom: string): string {
  const s = String(v ?? '');
  const d = new Date(`${s}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new Refus(400, `${nom} invalide (AAAA-MM-JJ attendu).`);
  return s;
}
function montant(v: unknown, nom: string): number {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/\s/g, '').replace(',', '.') || NaN);
  if (!Number.isFinite(n) || Math.abs(n) > 1e9) throw new Refus(400, `${nom} invalide.`);
  return arrondiCentime(n);
}

/** Refuse un rôle limité et rend le cabinet servi. */
export async function contexteTva(deps: Pick<RouteDeps, 'supabaseAdmin' | 'getTenantId'>, req: any): Promise<string> {
  const tenantId = await deps.getTenantId(req.user.id);
  const role = await getCallerRole(deps.supabaseAdmin, tenantId, req.user.id);
  if (isRestrictedRole(role)) throw new Refus(403, "Votre rôle ne donne pas accès à la TVA de l'agence.");
  return tenantId;
}

function corpsAchat(b: Row, partiel: boolean): Row {
  const out: Row = {};
  const present = (k: string) => !partiel || b[k] !== undefined;
  if (present('date_piece')) out.date_piece = date(b.date_piece, 'Date de la pièce');
  if (b.date_deduction || !partiel) out.date_deduction = b.date_deduction ? date(b.date_deduction, 'Date de déduction') : out.date_piece;
  for (const k of ['fournisseur', 'libelle', 'categorie'] as const) if (b[k] !== undefined) out[k] = texte(b[k]);
  if (present('montant_ht')) out.montant_ht = montant(b.montant_ht, 'Montant HT');
  if (present('montant_tva')) out.montant_tva = montant(b.montant_tva, 'Montant de TVA');
  if (b.taux_deduction !== undefined) {
    out.taux_deduction = montant(b.taux_deduction, 'Part déductible');
    if (out.taux_deduction < 0 || out.taux_deduction > 100) throw new Refus(400, 'La part déductible est comprise entre 0 et 100 %.');
  } else if (!partiel) out.taux_deduction = deductionProposee(b.categorie);
  if (b.immobilisation !== undefined) out.immobilisation = b.immobilisation === true;
  return out;
}

export function registerTvaRoutes(app: Express, deps: RouteDeps) {
  const { supabaseAdmin, requireTenantAdmin, getUserName, logActivity } = deps;
  const contexte = (req: any) => contexteTva(deps, req);

  async function reglages(tenantId: string): Promise<Row> {
    const { data, error } = await supabaseAdmin.from('tva_reglages').select('*').eq('tenant_id', tenantId).maybeSingle();
    if (error) throw error;
    return data || {};
  }

  async function lireDonnees(tenantId: string): Promise<{ donnees: DonneesTva; reglages: Row }> {
    const table = (nom: string, colonnes: string) => fetchAllRows(() => supabaseAdmin.from(nom).select(colonnes).eq('tenant_id', tenantId).order('id'));
    const [r, factures, items, projets, encaissements, achats, declarations] = await Promise.all([
      reglages(tenantId),
      table('invoices', COL_FACTURE),
      table('invoice_items', 'id, invoice_id, quantity, unit_price, vat_rate'),
      table('projects', 'id, name'),
      table('invoice_payments', COL_PAIEMENT),
      table('tva_achats', COL_ACHAT),
      table('tva_declarations', 'id, mois, chiffres, declared_at'),
    ]);
    const noms = new Map(projets.map(p => [p.id, p.name]));
    const lignes = new Map<string, Row[]>();
    for (const it of items) { const l = lignes.get(it.invoice_id); if (l) l.push(it); else lignes.set(it.invoice_id, [it]); }
    return {
      reglages: r,
      donnees: {
        regime: r.regime === 'debits' ? 'debits' : 'encaissements',
        moisDebut: r.mois_debut || null, creditInitial: Number(r.credit_initial) || 0,
        factures: factures.map(f => ({ ...f, project_name: noms.get(f.project_id) || null, items: lignes.get(f.id) || [] })) as FactureTva[],
        // Postgres rend les NUMERIC en nombre ou en texte selon le client.
        encaissements: encaissements.map(e => ({ ...e, montant_ttc: Number(e.montant_ttc), montant_tva: e.montant_tva == null ? null : Number(e.montant_tva) })) as EncaissementTva[],
        achats: achats.map(a => ({ ...a, montant_ht: Number(a.montant_ht), montant_tva: Number(a.montant_tva), taux_deduction: Number(a.taux_deduction ?? 100), immobilisation: !!a.immobilisation })) as AchatTva[],
        declarations: declarations as unknown as Declaration[],
      },
    };
  }

  app.get('/api/tva', async (req: any, res: any) => {
    try {
      const tenantId = await contexte(req);
      const annee = String(req.query.annee || aujourdhuiParis().slice(0, 4));
      if (!/^\d{4}$/.test(annee)) throw new Refus(400, 'Année invalide.');
      const { donnees, reglages: r } = await lireDonnees(tenantId);
      const tous = moisTva(donnees, `${annee}-12`);
      res.json({
        annee: Number(annee),
        mois: tous.filter(m => m.mois.startsWith(annee)),
        alertes: alertesTva(donnees),
        reglages: { regime: donnees.regime, mois_debut: r.mois_debut || null, credit_initial: donnees.creditInitial },
        zoho: { connecte: !!r.zoho_expense_refresh_token, org_id: r.zoho_expense_org_id || null, synced_at: r.zoho_expense_synced_at || null },
      });
    } catch (e) { repondreErreur(res, e, 'GET'); }
  });

  app.put('/api/tva/reglages', async (req: any, res: any) => {
    try {
      const tenantId = await requireTenantAdmin(req.user.id);
      const { regime, mois_debut, credit_initial } = req.body || {};
      if (!['encaissements', 'debits'].includes(regime)) throw new Refus(400, 'Régime inconnu (encaissements ou debits).');
      if (mois_debut && !estMois(mois_debut)) throw new Refus(400, 'Premier mois invalide (AAAA-MM attendu).');
      const credit = montant(credit_initial ?? 0, 'Crédit de départ');
      if (credit < 0) throw new Refus(400, 'Le crédit de départ est positif ou nul.');
      const { error } = await supabaseAdmin.from('tva_reglages').upsert({
        tenant_id: tenantId, regime, mois_debut: mois_debut || null, credit_initial: credit, updated_at: new Date().toISOString(),
      }, { onConflict: 'tenant_id' });
      if (error) throw error;
      res.json({ success: true });
    } catch (e) { repondreErreur(res, e, 'PUT reglages'); }
  });

  // ── Encaissements ──────────────────────────────────────────────────────────
  app.post('/api/tva/encaissements', async (req: any, res: any) => {
    try {
      const tenantId = await contexte(req);
      const b = req.body || {};
      const { data: facture, error: lectErr } = await supabaseAdmin.from('invoices').select('id, status').eq('id', String(b.invoice_id || '')).eq('tenant_id', tenantId).maybeSingle();
      if (lectErr) throw lectErr;
      if (!facture) throw new Refus(400, 'Facture introuvable pour ce cabinet.');
      if (['Draft', 'Cancelled'].includes(facture.status)) throw new Refus(409, "Une facture en brouillon ou annulée ne s'encaisse pas.");
      const ttc = montant(b.montant_ttc, 'Montant encaissé');
      if (!ttc) throw new Refus(400, 'Le montant encaissé ne peut pas être nul.');
      const { data, error } = await supabaseAdmin.from('invoice_payments').insert({
        tenant_id: tenantId, invoice_id: facture.id, date_encaissement: date(b.date_encaissement, "Date d'encaissement"),
        montant_ttc: ttc, montant_tva: b.montant_tva === undefined || b.montant_tva === null || b.montant_tva === '' ? null : montant(b.montant_tva, 'TVA'), source: 'manuel',
      }).select(COL_PAIEMENT).single();
      if (error) throw error;
      res.status(201).json(data);
    } catch (e) { repondreErreur(res, e, 'POST encaissements'); }
  });

  app.put('/api/tva/encaissements/:id', async (req: any, res: any) => {
    try {
      const tenantId = await contexte(req);
      const b = req.body || {};
      const patch: Row = { source: 'manuel' };
      if (b.date_encaissement !== undefined) patch.date_encaissement = date(b.date_encaissement, "Date d'encaissement");
      if (b.montant_ttc !== undefined) {
        patch.montant_ttc = montant(b.montant_ttc, 'Montant encaissé');
        if (!patch.montant_ttc) throw new Refus(400, 'Le montant encaissé ne peut pas être nul.');
      }
      if (b.montant_tva !== undefined) patch.montant_tva = b.montant_tva === null || b.montant_tva === '' ? null : montant(b.montant_tva, 'TVA');
      const { data, error } = await supabaseAdmin.from('invoice_payments').update(patch).eq('id', req.params.id).eq('tenant_id', tenantId).select(COL_PAIEMENT).maybeSingle();
      if (error) throw error;
      if (!data) throw new Refus(404, 'Encaissement introuvable.');
      res.json(data);
    } catch (e) { repondreErreur(res, e, 'PUT encaissements'); }
  });

  // ── Achats ─────────────────────────────────────────────────────────────────
  app.post('/api/tva/achats', async (req: any, res: any) => {
    try {
      const tenantId = await contexte(req);
      const { data, error } = await supabaseAdmin.from('tva_achats').insert({ ...corpsAchat(req.body || {}, false), tenant_id: tenantId, source: 'manuel' }).select(COL_ACHAT).single();
      if (error) throw error;
      res.status(201).json(data);
    } catch (e) { repondreErreur(res, e, 'POST achats'); }
  });

  app.put('/api/tva/achats/:id', async (req: any, res: any) => {
    try {
      const tenantId = await contexte(req);
      const patch = corpsAchat(req.body || {}, true);
      if (!Object.keys(patch).length) throw new Refus(400, 'Rien à modifier.');
      const { data, error } = await supabaseAdmin.from('tva_achats').update({ ...patch, modifie: true }).eq('id', req.params.id).eq('tenant_id', tenantId).select(COL_ACHAT).maybeSingle();
      if (error) throw error;
      if (!data) throw new Refus(404, 'Achat introuvable.');
      res.json(data);
    } catch (e) { repondreErreur(res, e, 'PUT achats'); }
  });

  const supprimer = (table: 'invoice_payments' | 'tva_achats', nom: string) => async (req: any, res: any) => {
    try {
      const tenantId = await contexte(req);
      const { data, error } = await supabaseAdmin.from(table).select('id, source').eq('id', req.params.id).eq('tenant_id', tenantId).maybeSingle();
      if (error) throw error;
      if (!data) throw new Refus(404, `${nom} introuvable.`);
      // Supprimée ici, une dépense Zoho reviendrait à la synchronisation suivante.
      if (data.source === 'zoho_expense') throw new Refus(409, 'Cette dépense vient de Zoho Expense : supprimez-la dans Zoho, ou mettez sa part déductible à 0 %.');
      const { error: delErr } = await supabaseAdmin.from(table).delete().eq('id', req.params.id).eq('tenant_id', tenantId);
      if (delErr) throw delErr;
      res.json({ success: true });
    } catch (e) { repondreErreur(res, e, `DELETE ${table}`); }
  };
  app.delete('/api/tva/encaissements/:id', supprimer('invoice_payments', 'Encaissement'));
  app.delete('/api/tva/achats/:id', supprimer('tva_achats', 'Achat'));

  // ── Mois déclarés ──────────────────────────────────────────────────────────
  // Les chiffres figés viennent du calcul du serveur, jamais du navigateur.
  app.post('/api/tva/declarations/:mois', async (req: any, res: any) => {
    try {
      const tenantId = await contexte(req);
      const mois = String(req.params.mois);
      if (!estMois(mois)) throw new Refus(400, 'Mois invalide (AAAA-MM attendu).');
      if (mois >= aujourdhuiParis().slice(0, 7)) throw new Refus(409, "Ce mois n'est pas terminé : il se déclare le mois suivant.");
      const { donnees } = await lireDonnees(tenantId);
      if (donnees.declarations.some(d => d.mois === mois)) throw new Refus(409, 'Ce mois est déjà déclaré.');
      const calcul = moisTva(donnees, mois).find(m => m.mois === mois)?.calcul;
      if (!calcul) throw new Refus(409, 'Ce mois précède le premier mois calculé.');
      const chiffres = avecRemboursement(calcul, montant(req.body?.remboursement || 0, 'Remboursement demandé'));
      const nom = await getUserName(tenantId, req.user.id, req.user.email);
      const { error } = await supabaseAdmin.from('tva_declarations').insert({ tenant_id: tenantId, mois, chiffres, declared_by: nom });
      if (error?.code === '23505') throw new Refus(409, 'Ce mois est déjà déclaré.');
      if (error) throw error;
      logActivity(tenantId, req.user.id, nom, `TVA de ${mois} marquée comme déclarée`, '', mois, 'tva', 'Factures');
      res.status(201).json({ mois, chiffres });
    } catch (e) { repondreErreur(res, e, 'POST declarations'); }
  });

  app.delete('/api/tva/declarations/:mois', async (req: any, res: any) => {
    try {
      const tenantId = await contexte(req);
      const { data, error } = await supabaseAdmin.from('tva_declarations').select('mois').eq('tenant_id', tenantId).eq('mois', String(req.params.mois)).maybeSingle();
      if (error) throw error;
      if (!data) throw new Refus(404, "Ce mois n'est pas déclaré.");
      const { error: delErr } = await supabaseAdmin.from('tva_declarations').delete().eq('tenant_id', tenantId).eq('mois', data.mois);
      if (delErr) throw delErr;
      const nom = await getUserName(tenantId, req.user.id, req.user.email);
      logActivity(tenantId, req.user.id, nom, `Déclaration de TVA de ${data.mois} rouverte`, '', data.mois, 'tva', 'Factures');
      res.json({ success: true });
    } catch (e) { repondreErreur(res, e, 'DELETE declarations'); }
  });
}
