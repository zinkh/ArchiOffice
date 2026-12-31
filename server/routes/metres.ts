// Métrés sur plans PDF d'une affaire : pages calées, postes, formes. Les quantités ne sont jamais
// stockées, elles sont recalculées à chaque lecture (src/lib/metreGeometrie.ts).
// Tout vit sous /api/projects/:projectId/metres : le garde d'affaire archivée
// (server/archivedProjectGuard.ts) couvre donc les écritures sans rien ajouter.
import type { Express } from 'express';
import {
  calculerForme, metresParUnite, totauxPoste, validerForme, COEFFICIENT_MAX, COULEURS_POSTES as COULEURS, HAUTEUR_MAX,
  type Calage, type FormeMetre, type PosteMetre, type TypePoste,
} from '../../src/lib/metreGeometrie';
import { pointsAnnotation, COULEUR_ANNOTATION, TEXTE_MAX, TYPES_ANNOTATION } from '../../src/lib/metreAnnotations';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

type Row = Record<string, any>;

const TYPES: readonly TypePoste[] = ['surface', 'lineaire', 'comptage'];

const PAGE_LECTURE = 1000;
const ESSAIS_NUMERO = 6;
const DIMENSION_MAX = 100_000;
const PAGE_COLONNES = 'id, project_id, source_type, source_id, page_number, nom, largeur, hauteur, calage, metres_par_unite, updated_at';
const POSTE_COLONNES = 'id, project_id, numero, nom, type, couleur, hauteur, coefficient, lot_id, updated_at';
const FORME_COLONNES = 'id, project_id, poste_id, page_id, nature, points, hauteur, libelle, updated_at';
const ANNOTATION_COLONNES = 'id, project_id, page_id, type, points, texte, couleur, updated_at';

class Refus extends Error {
  constructor(public status: number, message: string, public extra: Row = {}) { super(message); }
}

/** Table ou colonne absente : les migrations supabase/migrate_metres*.sql n'ont pas été jouées. */
const tableAbsente = (e: any) => e?.code === '42P01' || e?.code === 'PGRST205'
  || ((e?.code === '42703' || e?.code === 'PGRST204') && String(e?.message ?? '').includes('lot_id'));

const texte = (v: unknown, max: number): string | null => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s ? s.slice(0, max) : null;
};

function nombre(v: unknown, max: number, message: string): number {
  const n = typeof v === 'number' ? v : Number.NaN;
  if (!Number.isFinite(n) || n <= 0 || n > max) throw new Refus(400, message);
  return n;
}

const repere = (numero: number) => `M${String(numero).padStart(2, '0')}`;
const enPoste = (p: Row): PosteMetre => ({ id: p.id, type: p.type, hauteur: p.hauteur, coefficient: p.coefficient });
const enForme = (f: Row): FormeMetre => ({
  id: f.id, posteId: f.poste_id, pageId: f.page_id, nature: f.nature, points: f.points, hauteur: f.hauteur,
});

function lirePoints(v: unknown): { x: number; y: number }[] {
  if (!Array.isArray(v)) throw new Refus(400, 'Points manquants.');
  return v.map((p: any) => ({ x: Number(p?.x), y: Number(p?.y) }));
}

function lireCalage(v: any): Calage {
  const point = (p: any) => ({ x: Number(p?.x), y: Number(p?.y) });
  return { a: point(v?.a), b: point(v?.b), distanceM: Number(v?.distanceM) };
}

export function registerMetreRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  const base = '/api/projects/:projectId/metres';

  /** Enveloppe commune : cabinet, affaire, puis les refus et les erreurs au même format. */
  const route = (handler: (ctx: { req: any; res: any; tenantId: string; projectId: string }) => Promise<unknown>) =>
    async (req: any, res: any) => {
      try {
        const tenantId = await getTenantId(req.user.id);
        const { projectId } = req.params;
        const { data: affaire, error } = await supabaseAdmin.from('projects').select('id').eq('id', projectId).eq('tenant_id', tenantId).maybeSingle();
        if (error) throw error;
        if (!affaire) throw new Refus(404, 'Affaire introuvable pour ce cabinet.');
        await handler({ req, res, tenantId, projectId });
      } catch (e: any) {
        if (e instanceof Refus) return res.status(e.status).json({ error: e.message, ...e.extra });
        if (tableAbsente(e)) return res.status(503).json({ error: 'Les métrés sur plan ne sont pas encore activés sur cette instance.', code: 'METRES_UNAVAILABLE' });
        console.error(`[${req.method} ${req.path}]`, e);
        res.status(500).json({ error: 'Erreur lors du traitement du métré.' });
      }
    };

  /** Toutes les lignes, par tranches : PostgREST en coupe une lecture à 1000. Un échec remonte, jamais de vide. */
  async function lireTout(table: string, colonnes: string, tenantId: string, projectId: string): Promise<Row[]> {
    const lignes: Row[] = [];
    for (let debut = 0; ; debut += PAGE_LECTURE) {
      const { data, error } = await supabaseAdmin.from(table).select(colonnes)
        .eq('tenant_id', tenantId).eq('project_id', projectId).order('id').range(debut, debut + PAGE_LECTURE - 1);
      if (error) throw error;
      lignes.push(...(data ?? []));
      if ((data ?? []).length < PAGE_LECTURE) return lignes;
    }
  }

  async function chercher(table: string, colonnes: string, id: unknown, tenantId: string, projectId: string): Promise<Row | null> {
    if (typeof id !== 'string' || !id) return null;
    const { data, error } = await supabaseAdmin.from(table).select(colonnes)
      .eq('id', id).eq('tenant_id', tenantId).eq('project_id', projectId).maybeSingle();
    if (error) throw error;
    return data;
  }

  /** 404 pour l'identifiant de l'URL, 400 pour un identifiant du corps ; même message qu'il soit étranger ou inconnu. */
  async function charger(table: string, colonnes: string, id: unknown, tenantId: string, projectId: string, quoi: string, status = 404): Promise<Row> {
    const ligne = await chercher(table, colonnes, id, tenantId, projectId);
    if (!ligne) throw new Refus(status, `${quoi} introuvable pour cette affaire.`);
    return ligne;
  }

  async function inserer(table: string, colonnes: string, valeurs: Row): Promise<Row> {
    const { data, error } = await supabaseAdmin.from(table).insert(valeurs).select(colonnes).single();
    if (error) throw error;
    return data;
  }

  /** Écriture conditionnelle : avec `base_updated_at`, une ligne changée depuis sa lecture n'est pas écrasée. */
  async function modifier(table: string, colonnes: string, id: string, tenantId: string, patch: Row, baseDe: unknown): Promise<Row> {
    let q = supabaseAdmin.from(table).update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).eq('tenant_id', tenantId);
    if (typeof baseDe === 'string' && baseDe) q = q.eq('updated_at', baseDe);
    const { data, error } = await q.select(colonnes);
    if (error) throw error;
    if (!data?.length) throw new Refus(409, 'Modifié ailleurs depuis sa lecture : rien n’a été enregistré.', { code: 'DOC_STALE' });
    return data[0];
  }

  async function formesLiees(colonne: 'poste_id' | 'page_id', id: string, tenantId: string): Promise<number> {
    const { data, error } = await supabaseAdmin.from('metre_formes').select('id').eq('tenant_id', tenantId).eq(colonne, id);
    if (error) throw error;
    return (data ?? []).length;
  }

  async function annotationsDe(pageId: string, tenantId: string): Promise<number> {
    const { data, error } = await supabaseAdmin.from('metre_annotations').select('id').eq('tenant_id', tenantId).eq('page_id', pageId);
    if (error && !tableAbsente(error)) throw error;
    return (data ?? []).length;
  }

  async function supprimer(table: 'metre_pages' | 'metre_postes', colonne: 'poste_id' | 'page_id', id: string, tenantId: string, confirme: boolean) {
    const formes = await formesLiees(colonne, id, tenantId);
    const annotations = table === 'metre_pages' ? await annotationsDe(id, tenantId) : 0;
    if (formes + annotations > 0 && !confirme) {
      throw new Refus(409, `La suppression emporte ${formes} forme(s) mesurée(s) et ${annotations} annotation(s).`, { code: 'CONFIRM_REQUIRED', formes, annotations });
    }
    if (annotations) {
      const { error } = await supabaseAdmin.from('metre_annotations').delete().eq('tenant_id', tenantId).eq('page_id', id);
      if (error) throw error;
    }
    // Les formes d'abord : en base elles suivraient en cascade, on ne s'en remet pas à elle seule.
    const enfants = await supabaseAdmin.from('metre_formes').delete().eq('tenant_id', tenantId).eq(colonne, id);
    if (enfants.error) throw enfants.error;
    const { error } = await supabaseAdmin.from(table).delete().eq('id', id).eq('tenant_id', tenantId);
    if (error) throw error;
  }

  /** Le fichier d'une page : un plan ou un document PDF de CETTE affaire. */
  async function lireSource(type: unknown, id: unknown, tenantId: string, projectId: string): Promise<Row> {
    if (type !== 'plan' && type !== 'document') throw new Refus(400, 'Origine du plan inconnue.');
    const source = await charger(type === 'plan' ? 'plans' : 'documents', 'id, name, file_url', id, tenantId, projectId, 'Plan', 400);
    const url = String(source.file_url ?? '');
    const estPdf = /\.pdf(\?|$)/i.test(url) || /\.pdf$/i.test(source.name ?? '') || url.includes('application/pdf');
    if (!estPdf) throw new Refus(400, 'Seuls les plans au format PDF peuvent être mesurés.');
    return source;
  }

  /** Valeurs d'un poste ; `existant` fournit celles d'une modification partielle. */
  function lirePoste(body: Row, existant?: Row) {
    const m = (k: string) => (body[k] !== undefined ? body[k] : existant?.[k]);
    const nom = texte(m('nom'), 200);
    if (!nom) throw new Refus(400, 'Le nom du poste est obligatoire.');
    const type = m('type');
    if (!TYPES.includes(type)) throw new Refus(400, `Type invalide : ${TYPES.join(', ')}.`);
    const couleur = m('couleur');
    if (typeof couleur !== 'string' || !/^#[0-9a-f]{6}$/i.test(couleur)) throw new Refus(400, 'Couleur invalide.');
    const hauteurBrute = m('hauteur');
    const hauteur = hauteurBrute == null ? null : nombre(hauteurBrute, HAUTEUR_MAX, 'Hauteur invalide.');
    if (hauteur !== null && type !== 'lineaire') throw new Refus(400, 'La hauteur ne vaut que pour un poste linéaire.');
    const coefficient = nombre(m('coefficient') ?? 1, COEFFICIENT_MAX, 'Coefficient invalide.');
    return { nom, type: type as TypePoste, couleur, hauteur, coefficient, lot_id: texte(m('lot_id'), 200) };
  }

  /** Le lot d'un poste doit être un lot de CETTE affaire. */
  async function verifierLot(lotId: string | null, tenantId: string, projectId: string) {
    if (lotId) await charger('project_lots', 'id', lotId, tenantId, projectId, 'Lot', 400);
  }

  // ── Lecture ────────────────────────────────────────────────────────────────
  app.get(base, route(async ({ res, tenantId, projectId }) => {
    let pages: Row[];
    let postes: Row[];
    let formes: Row[];
    try {
      [pages, postes, formes] = await Promise.all([
        lireTout('metre_pages', PAGE_COLONNES, tenantId, projectId),
        lireTout('metre_postes', POSTE_COLONNES, tenantId, projectId),
        lireTout('metre_formes', FORME_COLONNES, tenantId, projectId),
      ]);
    } catch (e) {
      if (!tableAbsente(e)) throw e;
      return res.json({ disponible: false, pages: [], postes: [], formes: [] });
    }
    // La table des annotations est arrivée après : son absence ne bloque pas les métrés.
    const annotations = await lireTout('metre_annotations', ANNOTATION_COLONNES, tenantId, projectId)
      .catch(e => { if (!tableAbsente(e)) throw e; return [] as Row[]; });
    const [plans, documents] = await Promise.all(['plan', 'document'].map(async type => {
      const ids = pages.filter(p => p.source_type === type).map(p => p.source_id);
      if (!ids.length) return [] as Row[];
      const { data, error } = await supabaseAdmin.from(`${type}s`).select('id, name, file_url')
        .eq('tenant_id', tenantId).eq('project_id', projectId).in('id', ids);
      if (error) throw error;
      return (data ?? []) as Row[];
    }));
    const fichier = (p: Row) => (p.source_type === 'plan' ? plans : documents).find(f => f.id === p.source_id);
    const echelles = pages.map(p => ({ id: p.id, metresParUnite: p.metres_par_unite }));
    const formesMetre = formes.map(enForme);
    res.json({
      disponible: true,
      annotations,
      pages: pages
        .map(p => ({ ...p, file_url: fichier(p)?.file_url ?? null, source_disponible: !!fichier(p) }))
        .sort((a: Row, b: Row) => a.nom.localeCompare(b.nom, 'fr', { numeric: true }) || a.page_number - b.page_number),
      postes: [...postes].sort((a, b) => a.numero - b.numero)
        .map(p => ({ ...p, repere: repere(p.numero), ...totauxPoste(enPoste(p), formesMetre, echelles) })),
      formes: formes.map(f => {
        const poste = postes.find(p => p.id === f.poste_id);
        const echelle = pages.find(p => p.id === f.page_id)?.metres_par_unite ?? null;
        const mesure = poste ? calculerForme(enPoste(poste), enForme(f), echelle) : null;
        return { ...f, valeur: mesure?.valeur ?? null, longueur: mesure?.longueur ?? null };
      }),
    });
  }));

  // ── Pages ──────────────────────────────────────────────────────────────────
  app.post(`${base}/pages`, route(async ({ req, res, tenantId, projectId }) => {
    const body = req.body ?? {};
    const source = await lireSource(body.source_type, body.source_id, tenantId, projectId);
    const page = body.page_number ?? 1;
    if (!Number.isInteger(page) || page < 1 || page > 10_000) throw new Refus(400, 'Numéro de page invalide.');
    const { data: existante, error } = await supabaseAdmin.from('metre_pages').select(PAGE_COLONNES)
      .eq('tenant_id', tenantId).eq('project_id', projectId).eq('source_type', body.source_type)
      .eq('source_id', source.id).eq('page_number', page).maybeSingle();
    if (error) throw error;
    if (existante) return res.json(existante);
    const cree = await inserer('metre_pages', PAGE_COLONNES, {
      tenant_id: tenantId, project_id: projectId, source_type: body.source_type, source_id: source.id, page_number: page,
      nom: texte(body.nom, 200) ?? texte(source.name, 200) ?? 'Plan',
      largeur: nombre(body.largeur, DIMENSION_MAX, 'Largeur de page invalide.'),
      hauteur: nombre(body.hauteur, DIMENSION_MAX, 'Hauteur de page invalide.'),
      calage: null, metres_par_unite: null, updated_at: new Date().toISOString(),
    });
    res.status(201).json(cree);
  }));

  app.put(`${base}/pages/:pageId`, route(async ({ req, res, tenantId, projectId }) => {
    const page = await charger('metre_pages', PAGE_COLONNES, req.params.pageId, tenantId, projectId, 'Page');
    const body = req.body ?? {};
    const patch: Row = {};
    if (body.nom !== undefined) {
      patch.nom = texte(body.nom, 200);
      if (!patch.nom) throw new Refus(400, 'Le nom de la page est obligatoire.');
    }
    if (body.calage === null) Object.assign(patch, { calage: null, metres_par_unite: null });
    else if (body.calage !== undefined) {
      const calage = lireCalage(body.calage);
      const echelle = metresParUnite(calage);
      const dedans = [calage.a, calage.b].every(p => p.x >= 0 && p.y >= 0 && p.x <= page.largeur && p.y <= page.hauteur);
      if (!echelle || !dedans) throw new Refus(400, 'Calage impossible : deux points distincts de la page et une distance positive.');
      Object.assign(patch, { calage, metres_par_unite: echelle });
    }
    res.json(await modifier('metre_pages', PAGE_COLONNES, page.id, tenantId, patch, body.base_updated_at));
  }));

  app.delete(`${base}/pages/:pageId`, route(async ({ req, res, tenantId, projectId }) => {
    const page = await charger('metre_pages', 'id', req.params.pageId, tenantId, projectId, 'Page');
    await supprimer('metre_pages', 'page_id', page.id, tenantId, req.query.confirm === '1');
    res.json({ success: true });
  }));

  // ── Postes ─────────────────────────────────────────────────────────────────
  app.post(`${base}/postes`, route(async ({ req, res, tenantId, projectId }) => {
    const body = req.body ?? {};
    for (let essai = 0; ; essai += 1) {
      const postes = await lireTout('metre_postes', 'id, numero', tenantId, projectId);
      const numero = Math.max(0, ...postes.map(p => p.numero)) + 1;
      const valeurs = lirePoste({ ...body, couleur: body.couleur ?? COULEURS[(numero - 1) % COULEURS.length] });
      await verifierLot(valeurs.lot_id, tenantId, projectId);
      try {
        const cree = await inserer('metre_postes', POSTE_COLONNES, {
          ...valeurs, numero, tenant_id: tenantId, project_id: projectId, updated_at: new Date().toISOString(),
        });
        return res.status(201).json({ ...cree, repere: repere(cree.numero) });
      } catch (e: any) {
        // Deux créations simultanées : l'index unique refuse le numéro, on reprend le suivant.
        if (e?.code !== '23505' || essai >= ESSAIS_NUMERO) throw e;
      }
    }
  }));

  app.put(`${base}/postes/:posteId`, route(async ({ req, res, tenantId, projectId }) => {
    const poste = await charger('metre_postes', POSTE_COLONNES, req.params.posteId, tenantId, projectId, 'Poste');
    const valeurs = lirePoste(req.body ?? {}, poste);
    if (valeurs.type !== poste.type && await formesLiees('poste_id', poste.id, tenantId) > 0) {
      throw new Refus(409, 'Le type d’un poste déjà mesuré ne change pas : créez un autre poste.', { code: 'TYPE_LOCKED' });
    }
    if (valeurs.lot_id !== poste.lot_id) await verifierLot(valeurs.lot_id, tenantId, projectId);
    res.json(await modifier('metre_postes', POSTE_COLONNES, poste.id, tenantId, valeurs, req.body?.base_updated_at));
  }));

  app.delete(`${base}/postes/:posteId`, route(async ({ req, res, tenantId, projectId }) => {
    const poste = await charger('metre_postes', 'id', req.params.posteId, tenantId, projectId, 'Poste');
    await supprimer('metre_postes', 'poste_id', poste.id, tenantId, req.query.confirm === '1');
    res.json({ success: true });
  }));

  // ── Formes ─────────────────────────────────────────────────────────────────
  /** Contrôle une forme contre son poste et sa page, et rend les colonnes à écrire. */
  function lireForme(body: Row, poste: Row, page: Row, existante?: Row) {
    const m = (k: string) => (body[k] !== undefined ? body[k] : existante?.[k]);
    const hauteur = m('hauteur') == null ? null : nombre(m('hauteur'), HAUTEUR_MAX, 'Hauteur invalide.');
    const forme = {
      nature: m('nature') ?? 'ajout',
      points: lirePoints(m('points')),
      hauteur: poste.type === 'lineaire' ? hauteur : null,
    };
    const verdict = validerForme(enPoste(poste), { ...forme, id: '', posteId: poste.id, pageId: page.id }, page as any);
    if (verdict.ok === false) throw new Refus(400, verdict.raison);
    return { ...forme, libelle: texte(m('libelle'), 200) };
  }

  app.post(`${base}/formes`, route(async ({ req, res, tenantId, projectId }) => {
    const body = req.body ?? {};
    const poste = await charger('metre_postes', POSTE_COLONNES, body.poste_id, tenantId, projectId, 'Poste', 400);
    const page = await charger('metre_pages', PAGE_COLONNES, body.page_id, tenantId, projectId, 'Page', 400);
    const cree = await inserer('metre_formes', FORME_COLONNES, {
      ...lireForme(body, poste, page), poste_id: poste.id, page_id: page.id,
      tenant_id: tenantId, project_id: projectId, updated_at: new Date().toISOString(),
    });
    res.status(201).json(cree);
  }));

  app.put(`${base}/formes/:formeId`, route(async ({ req, res, tenantId, projectId }) => {
    const forme = await charger('metre_formes', FORME_COLONNES, req.params.formeId, tenantId, projectId, 'Forme');
    const poste = await charger('metre_postes', POSTE_COLONNES, forme.poste_id, tenantId, projectId, 'Poste');
    const page = await charger('metre_pages', PAGE_COLONNES, forme.page_id, tenantId, projectId, 'Page');
    const patch = lireForme(req.body ?? {}, poste, page, forme);
    res.json(await modifier('metre_formes', FORME_COLONNES, forme.id, tenantId, patch, req.body?.base_updated_at));
  }));

  app.delete(`${base}/formes/:formeId`, route(async ({ req, res, tenantId, projectId }) => {
    const forme = await charger('metre_formes', 'id', req.params.formeId, tenantId, projectId, 'Forme');
    const { error } = await supabaseAdmin.from('metre_formes').delete().eq('id', forme.id).eq('tenant_id', tenantId);
    if (error) throw error;
    res.json({ success: true });
  }));

  // ── Annotations ────────────────────────────────────────────────────────────
  function lireAnnotation(body: Row, page: Row, existante?: Row) {
    const m = (k: string) => (body[k] !== undefined ? body[k] : existante?.[k]);
    const type = m('type');
    if (!TYPES_ANNOTATION.includes(type)) throw new Refus(400, `Type invalide : ${TYPES_ANNOTATION.join(', ')}.`);
    const points = lirePoints(m('points'));
    if (points.length !== pointsAnnotation(type)) throw new Refus(400, `Il faut ${pointsAnnotation(type)} point(s).`);
    if (!points.every(p => Number.isFinite(p.x) && Number.isFinite(p.y) && p.x >= 0 && p.y >= 0 && p.x <= page.largeur && p.y <= page.hauteur)) {
      throw new Refus(400, 'Un point est hors de la page.');
    }
    const contenu = texte(m('texte'), TEXTE_MAX);
    if (type === 'texte' && !contenu) throw new Refus(400, 'Le texte est obligatoire.');
    const couleur = m('couleur') ?? COULEUR_ANNOTATION;
    if (typeof couleur !== 'string' || !/^#[0-9a-f]{6}$/i.test(couleur)) throw new Refus(400, 'Couleur invalide.');
    return { type, points, texte: contenu, couleur };
  }

  app.post(`${base}/annotations`, route(async ({ req, res, tenantId, projectId }) => {
    const body = req.body ?? {};
    const page = await charger('metre_pages', PAGE_COLONNES, body.page_id, tenantId, projectId, 'Page', 400);
    const cree = await inserer('metre_annotations', ANNOTATION_COLONNES, {
      ...lireAnnotation(body, page), page_id: page.id, tenant_id: tenantId, project_id: projectId, updated_at: new Date().toISOString(),
    });
    res.status(201).json(cree);
  }));

  app.put(`${base}/annotations/:annotationId`, route(async ({ req, res, tenantId, projectId }) => {
    const a = await charger('metre_annotations', ANNOTATION_COLONNES, req.params.annotationId, tenantId, projectId, 'Annotation');
    const page = await charger('metre_pages', PAGE_COLONNES, a.page_id, tenantId, projectId, 'Page');
    const patch = lireAnnotation({ ...req.body, type: a.type }, page, a);
    res.json(await modifier('metre_annotations', ANNOTATION_COLONNES, a.id, tenantId, patch, req.body?.base_updated_at));
  }));

  app.delete(`${base}/annotations/:annotationId`, route(async ({ req, res, tenantId, projectId }) => {
    const a = await charger('metre_annotations', 'id', req.params.annotationId, tenantId, projectId, 'Annotation');
    const { error } = await supabaseAdmin.from('metre_annotations').delete().eq('id', a.id).eq('tenant_id', tenantId);
    if (error) throw error;
    res.json({ success: true });
  }));
}
