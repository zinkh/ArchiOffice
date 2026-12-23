// Prévisionnel d'honoraires calculé depuis le planning et la répartition par mission de chaque affaire.
// Lecture seule : rien n'est enregistré, donc déplacer une mission au planning déplace son règlement.
// Mêmes droits que l'échéancier : un rôle limité (chef de projet) n'y a pas accès.
import type { Express } from 'express';
import { getCallerRole, isRestrictedRole } from '../invoiceAccess';
import { selectAllPages } from '../selectAllPages';
import { contratDeReference, previsionAffaire } from '../../src/lib/previsionnelMissions';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

type Row = Record<string, any>;

/** `milestones.dependencies` est une colonne texte : la liste y est enregistrée en JSON. */
function dependances(v: unknown): string[] {
  if (Array.isArray(v)) return v;
  if (typeof v !== 'string' || !v) return [];
  try {
    const liste = JSON.parse(v);
    return Array.isArray(liste) ? liste : [];
  } catch { return []; }
}

function parAffaire(lignes: Row[]): Map<string, Row[]> {
  const groupes = new Map<string, Row[]>();
  for (const l of lignes) {
    if (!l.project_id) continue;
    const liste = groupes.get(l.project_id);
    if (liste) liste.push(l); else groupes.set(l.project_id, [l]);
  }
  return groupes;
}

export function registerHonorairesPrevisionnelRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  app.get('/api/honoraires-previsionnel', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (isRestrictedRole(await getCallerRole(supabaseAdmin, tenantId, req.user.id))) {
        return res.status(403).json({ error: "Votre rôle ne donne pas accès aux honoraires de l'agence." });
      }
      const lire = async (table: string, colonnes: string): Promise<Row[]> => {
        const { data, error } = await selectAllPages<Row>(() => supabaseAdmin.from(table).select(colonnes).eq('tenant_id', tenantId));
        if (error) throw error;
        return data;
      };
      const [projets, contrats, avenants, jalons, factures, echeances] = await Promise.all([
        lire('projects', 'id, name, project_code, reference, remuneration, archived_at'),
        lire('contrats_moe', 'id, project_id, status, missions_list, cotraitants, created_at'),
        lire('avenants_moe', 'id, project_id, contrat_moe_id, status, montant_devis_accepte, montant_devis_presente'),
        lire('milestones', 'id, project_id, title, due_date, duration_days, dependencies'),
        lire('invoices', 'id, project_id, status, amount, issue_date, invoice_type, corrects_invoice_id, mission_id, mission_name, phases'),
        lire('honoraires_echeances', 'id, project_id, mission, libelle, montant_ht, date_prevue, statut'),
      ]);

      const affaireDuContrat = new Map(contrats.map(c => [c.id, c.project_id]));
      const contratsPar = parAffaire([...contrats].sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''))));
      const avenantsPar = parAffaire(avenants.filter(a => a.status === 'approved')
        .map(a => ({ ...a, project_id: a.project_id || affaireDuContrat.get(a.contrat_moe_id) })));
      const jalonsPar = parAffaire(jalons.map(j => ({ ...j, dependencies: dependances(j.dependencies) })));
      const facturesPar = parAffaire(factures);
      const echeancesPar = parAffaire(echeances);

      const actifs = projets.filter(p => !p.archived_at);
      const affaires = actifs.map(p => previsionAffaire({
        project_id: p.id,
        honoraires: (Number(p.remuneration) || 0)
          + (avenantsPar.get(p.id) ?? []).reduce((s, a) => s + (Number(a.montant_devis_accepte ?? a.montant_devis_presente) || 0), 0),
        contrat: contratDeReference(contratsPar.get(p.id) ?? []),
        jalons: (jalonsPar.get(p.id) ?? []) as any[],
        factures: (facturesPar.get(p.id) ?? []) as any[],
        echeances: (echeancesPar.get(p.id) ?? []) as any[],
      })).filter(a => a.aCompleter || a.missions.some(m => m.reglements.length));
      const utiles = new Set(affaires.map(a => a.project_id));
      res.json({
        affaires,
        projets: actifs.filter(p => utiles.has(p.id)).map(p => ({ id: p.id, name: p.name, project_code: p.project_code ?? null, reference: p.reference ?? null })),
      });
    } catch (e) {
      console.error('[honoraires-previsionnel] GET', e);
      res.status(500).json({ error: "Impossible de calculer le prévisionnel d'honoraires." });
    }
  });
}
