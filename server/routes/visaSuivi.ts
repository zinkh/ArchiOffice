// Suivi des VISA d'une affaire : fiches (un envoi d'une entreprise pour un lot), lignes de
// documents (un indice = une ligne), documents à fournir par lot, récapitulatif.
// Tout vit sous /api/projects/:projectId/visa-suivi : le garde d'affaire archivée
// (server/archivedProjectGuard.ts) couvre donc les écritures sans rien ajouter.
// Les fiches d'avant le suivi (sans entreprise ni ligne) restent lisibles et modifiables
// par /api/visas, rien n'y est touché.
import type { Express } from 'express';
import { assertTenantEntity } from '../assertTenantEntity';
import {
  VISA_ETATS, VISA_TYPES, estEtat, estType, dateIso, entrepriseKey, normaliserIndice, suiteKey,
  statutFiche, recapitulatif, type VisaEtat, type VisaDocType, type VisaLigne,
} from '../../src/lib/visaSuivi';

import { registerVisaSuiviImportRoutes } from './visaSuiviImport';

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

type Row = Record<string, any>;

const MAX_LIGNES_PAR_APPEL = 200;
const ESSAIS_NUMERO = 6;
const FICHE_COLONNES = 'id, project_id, title, date, status, comments, lot_id, entreprise_nom, entreprise_key, contact_id, numero_envoi, date_reception, date_visa, document_url';
const LIGNE_COLONNES = 'id, visa_id, project_id, type, designation, emetteur, indice, date_document, date_reception, nb_exemplaires, etat, observations, document_id, suite_key, position, created_at';

export class Refus extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function texte(v: unknown, max = 500): string | null {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  return s ? s.slice(0, max) : null;
}

/** Date facultative : absente = null, présente mais invalide = refus (jamais ignorée en silence). */
function dateFacultative(v: unknown, label: string): string | null {
  if (v === undefined || v === null || v === '') return null;
  const d = dateIso(v);
  if (!d) throw new Refus(400, `${label} invalide : format attendu AAAA-MM-JJ.`);
  return d;
}

export function registerVisaSuiviRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  const base = '/api/projects/:projectId/visa-suivi';

  async function chargerAffaire(projectId: string, tenantId: string): Promise<Row> {
    const { data } = await supabaseAdmin.from('projects').select('id').eq('id', projectId).eq('tenant_id', tenantId).maybeSingle();
    if (!data) throw new Refus(404, 'Affaire introuvable pour ce cabinet.');
    return data;
  }

  async function chargerLot(lotId: string, projectId: string, tenantId: string): Promise<Row> {
    const { data } = await supabaseAdmin.from('project_lots').select('id, lot_number, lot_title, contact_id')
      .eq('id', lotId).eq('tenant_id', tenantId).eq('project_id', projectId).maybeSingle();
    if (!data) throw new Refus(400, 'Lot introuvable pour cette affaire.');
    return data;
  }

  async function chargerFiche(ficheId: string, projectId: string, tenantId: string): Promise<Row> {
    const { data } = await supabaseAdmin.from('visas').select(FICHE_COLONNES)
      .eq('id', ficheId).eq('tenant_id', tenantId).eq('project_id', projectId).maybeSingle();
    if (!data) throw new Refus(404, 'Fiche VISA introuvable pour ce cabinet.');
    return data;
  }

  async function chargerLignes(ficheIds: string[], tenantId: string): Promise<Row[]> {
    if (ficheIds.length === 0) return [];
    const { data, error } = await supabaseAdmin.from('visa_documents').select(LIGNE_COLONNES)
      .eq('tenant_id', tenantId).in('visa_id', ficheIds);
    if (error) throw error;
    return ((data ?? []) as Row[]).sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  }

  /** L'entreprise se fige sur la fiche : contact choisi (nom lu sur sa fiche) ou nom saisi. */
  async function resoudreEntreprise(body: Row, tenantId: string, lot: Row | null) {
    let contactId: string | null = texte(body.contact_id, 100);
    let nom = texte(body.entreprise_nom, 200);
    if (!contactId && !nom && lot?.contact_id) contactId = lot.contact_id;
    if (contactId) {
      const { data } = await supabaseAdmin.from('contacts')
        .select('id, company_name, first_name, last_name').eq('id', contactId).eq('tenant_id', tenantId).maybeSingle();
      if (!data) throw new Refus(400, 'Contact introuvable pour ce cabinet.');
      nom = nom || texte(data.company_name, 200) || texte([data.first_name, data.last_name].filter(Boolean).join(' '), 200);
    }
    if (!contactId && !nom) throw new Refus(400, "L'entreprise est obligatoire : choisissez un contact ou saisissez un nom.");
    return { contact_id: contactId, entreprise_nom: nom, entreprise_key: entrepriseKey(contactId, nom) || null };
  }

  /** Valide une ligne de document ; `existante` fournit les valeurs d'une modification partielle. */
  function lireLigne(body: Row, existante?: Row) {
    const m = (k: string) => (body[k] !== undefined ? body[k] : existante?.[k]);
    const type = m('type') ?? 'dossier_technique';
    if (!estType(type)) throw new Refus(400, `Type invalide : ${VISA_TYPES.join(', ')}.`);
    const designation = texte(m('designation'), 500);
    if (!designation) throw new Refus(400, 'La désignation du document est obligatoire.');
    const etat = m('etat') ?? 'en_attente';
    if (!estEtat(etat)) throw new Refus(400, `État invalide : ${VISA_ETATS.join(', ')}.`);
    let nb: number | null = null;
    const nbBrut = m('nb_exemplaires');
    if (nbBrut !== undefined && nbBrut !== null && nbBrut !== '') {
      nb = Number(nbBrut);
      if (!Number.isInteger(nb) || nb < 0 || nb > 10000) throw new Refus(400, "Nombre d'exemplaires invalide.");
    }
    return {
      type: type as VisaDocType,
      designation,
      emetteur: texte(m('emetteur'), 300),
      indice: normaliserIndice(m('indice')),
      date_document: dateFacultative(m('date_document'), 'Date du document'),
      date_reception: dateFacultative(m('date_reception'), 'Date de réception'),
      nb_exemplaires: nb,
      etat: etat as VisaEtat,
      observations: texte(m('observations'), 4000),
    };
  }

  /** Le statut d'une fiche suit ses lignes ; une fiche sans ligne garde le sien. */
  async function recalculerStatut(fiche: Row, tenantId: string): Promise<string> {
    const lignes = await chargerLignes([fiche.id], tenantId);
    const statut = statutFiche(lignes.map(l => l.etat as VisaEtat), fiche.status);
    if (statut !== fiche.status) {
      const { error } = await supabaseAdmin.from('visas').update({ status: statut }).eq('id', fiche.id).eq('tenant_id', tenantId);
      if (error) throw error;
    }
    return statut;
  }

  async function prochainePosition(ficheId: string, tenantId: string): Promise<number> {
    const lignes = await chargerLignes([ficheId], tenantId);
    return lignes.reduce((max, l) => Math.max(max, Number(l.position ?? 0)), -1) + 1;
  }

  /** `cles` (import Excel seulement) : empreinte de chaque ligne, dans le même ordre que `entrees`. */
  async function insererLignes(fiche: Row, entrees: Row[], tenantId: string, cles?: (string | null)[]): Promise<Row[]> {
    if (entrees.length === 0) return [];
    if (entrees.length > MAX_LIGNES_PAR_APPEL) throw new Refus(400, `${MAX_LIGNES_PAR_APPEL} lignes au plus par appel.`);
    const valides = entrees.map(e => lireLigne(e ?? {}));
    let position = await prochainePosition(fiche.id, tenantId);
    const rows = valides.map((v, i) => ({
      id: crypto.randomUUID(), tenant_id: tenantId, project_id: fiche.project_id, visa_id: fiche.id,
      ...v,
      suite_key: suiteKey({ lotId: fiche.lot_id, entrepriseKey: fiche.entreprise_key, type: v.type, designation: v.designation, emetteur: v.emetteur }),
      position: position++,
      ...(cles?.[i] ? { import_key: cles[i] } : {}),
    }));
    const { data, error } = await supabaseAdmin.from('visa_documents').insert(rows).select(LIGNE_COLONNES);
    if (error) throw error;
    return (data ?? rows) as Row[];
  }

  /** Réserve le numéro d'envoi en insérant la fiche (index unique + nouvel essai sur 23505). */
  async function creerFiche(tenantId: string, projectId: string, lot: Row, ent: Row, corps: Row): Promise<Row> {
    const dateReception = dateFacultative(corps.date_reception, 'Date de réception');
    const dateVisa = dateFacultative(corps.date_visa, 'Date du visa');
    for (let essai = 0; essai < ESSAIS_NUMERO; essai++) {
      let q = supabaseAdmin.from('visas').select('numero_envoi')
        .eq('tenant_id', tenantId).eq('project_id', projectId).eq('lot_id', lot.id).not('numero_envoi', 'is', null);
      q = ent.entreprise_key ? q.eq('entreprise_key', ent.entreprise_key) : q.is('entreprise_key', null);
      const { data: existants, error: errLecture } = await q;
      if (errLecture) throw errLecture;
      const numero = ((existants ?? []) as Row[]).reduce((max, r) => Math.max(max, Number(r.numero_envoi ?? 0)), 0) + 1;
      const titre = texte(corps.title, 300) || `VISA lot ${lot.lot_number} - ${ent.entreprise_nom} - envoi n°${numero}`;
      const row = {
        id: crypto.randomUUID(), tenant_id: tenantId, project_id: projectId,
        title: titre, date: dateReception || new Date().toISOString().slice(0, 10),
        status: 'pending', comments: texte(corps.comments, 4000), document_url: null,
        lot_id: lot.id, ...ent, numero_envoi: numero,
        date_reception: dateReception, date_visa: dateVisa,
        ...(corps.import_key ? { import_key: String(corps.import_key) } : {}),
      };
      const { data, error } = await supabaseAdmin.from('visas').insert(row).select(FICHE_COLONNES).single();
      if (!error) return data ?? row;
      if (error.code !== '23505') throw error;
    }
    throw new Refus(409, "Numéro d'envoi indisponible, réessayez.");
  }

  const gerer = (res: any, e: any, defaut: string) => {
    if (e instanceof Refus) return res.status(e.status).json({ error: e.message });
    console.error(e);
    return res.status(500).json({ error: defaut });
  };

  // L'import Excel (server/routes/visaSuiviImport.ts) écrit par les mêmes fonctions que l'écran :
  // mêmes validations, même numérotation des envois, même calcul du statut.
  registerVisaSuiviImportRoutes(app, { supabaseAdmin, getTenantId }, {
    chargerAffaire, creerFiche, insererLignes, recalculerStatut, lireLigne, gerer, Refus,
  });

  // Liste : fiches (avec leurs lignes) et documents à fournir, pour l'écran.
  app.get(base, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      await chargerAffaire(projectId, tenantId);
      const { data: fiches, error } = await supabaseAdmin.from('visas').select(FICHE_COLONNES)
        .eq('tenant_id', tenantId).eq('project_id', projectId);
      if (error) throw error;
      const lignes = await chargerLignes(((fiches ?? []) as Row[]).map(f => f.id), tenantId);
      const parFiche = new Map<string, Row[]>();
      for (const l of lignes) parFiche.set(l.visa_id, [...(parFiche.get(l.visa_id) ?? []), l]);
      const { data: aFournir, error: errAf } = await supabaseAdmin.from('visa_a_fournir').select('*')
        .eq('tenant_id', tenantId).eq('project_id', projectId);
      if (errAf) throw errAf;
      res.json({
        fiches: ((fiches ?? []) as Row[]).map(f => ({ ...f, lignes: parFiche.get(f.id) ?? [] })),
        a_fournir: ((aFournir ?? []) as Row[]).sort((a, b) => (a.position ?? 0) - (b.position ?? 0)),
      });
    } catch (e) { gerer(res, e, 'Failed to fetch visa tracking'); }
  });

  app.post(`${base}/fiches`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      await chargerAffaire(projectId, tenantId);
      const corps = req.body ?? {};
      if (!texte(corps.lot_id, 100)) throw new Refus(400, 'Le lot est obligatoire.');
      const lot = await chargerLot(corps.lot_id, projectId, tenantId);
      const ent = await resoudreEntreprise(corps, tenantId, lot);
      if (corps.lignes !== undefined && !Array.isArray(corps.lignes)) throw new Refus(400, 'lignes doit être une liste.');
      const entrees: Row[] = corps.lignes ?? [];
      if (entrees.length > MAX_LIGNES_PAR_APPEL) throw new Refus(400, `${MAX_LIGNES_PAR_APPEL} lignes au plus par appel.`);
      // Validation complète AVANT toute écriture : une ligne refusée ne laisse pas de fiche vide.
      entrees.forEach(l => lireLigne(l ?? {}));
      const fiche = await creerFiche(tenantId, projectId, lot, ent, corps);
      const lignes = await insererLignes(fiche, entrees, tenantId);
      const statut = await recalculerStatut(fiche, tenantId);
      res.status(201).json({ ...fiche, status: statut, lignes });
    } catch (e) { gerer(res, e, 'Failed to create visa'); }
  });

  app.get(`${base}/fiches/:id`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const fiche = await chargerFiche(req.params.id, req.params.projectId, tenantId);
      res.json({ ...fiche, lignes: await chargerLignes([fiche.id], tenantId) });
    } catch (e) { gerer(res, e, 'Failed to fetch visa'); }
  });

  // Le lot, l'entreprise et le numéro d'envoi ne se changent pas : ils fondent la numérotation.
  app.put(`${base}/fiches/:id`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const fiche = await chargerFiche(req.params.id, req.params.projectId, tenantId);
      const corps = req.body ?? {};
      const maj: Row = {};
      if (corps.title !== undefined) {
        const t = texte(corps.title, 300);
        if (!t) throw new Refus(400, 'Le titre ne peut pas être vide.');
        maj.title = t;
      }
      if (corps.comments !== undefined) maj.comments = texte(corps.comments, 4000);
      if (corps.date_reception !== undefined) {
        maj.date_reception = dateFacultative(corps.date_reception, 'Date de réception');
        if (maj.date_reception) maj.date = maj.date_reception;
      }
      if (corps.date_visa !== undefined) maj.date_visa = dateFacultative(corps.date_visa, 'Date du visa');
      if (Object.keys(maj).length > 0) {
        const { error } = await supabaseAdmin.from('visas').update(maj).eq('id', fiche.id).eq('tenant_id', tenantId);
        if (error) throw error;
      }
      const maintenant = await chargerFiche(fiche.id, req.params.projectId, tenantId);
      res.json({ ...maintenant, lignes: await chargerLignes([fiche.id], tenantId) });
    } catch (e) { gerer(res, e, 'Failed to update visa'); }
  });

  app.delete(`${base}/fiches/:id`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const fiche = await chargerFiche(req.params.id, req.params.projectId, tenantId);
      // Les lignes partent avec la fiche (clé étrangère en cascade) ; on les retire aussi ici pour
      // ne rien laisser derrière sur une base sans la cascade.
      await supabaseAdmin.from('visa_documents').delete().eq('visa_id', fiche.id).eq('tenant_id', tenantId);
      const { error } = await supabaseAdmin.from('visas').delete().eq('id', fiche.id).eq('tenant_id', tenantId);
      if (error) throw error;
      res.json({ success: true });
    } catch (e) { gerer(res, e, 'Failed to delete visa'); }
  });

  // Ajout de plusieurs lignes d'un coup (saisie multi-lignes, import, MCP).
  app.post(`${base}/fiches/:id/lignes`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const fiche = await chargerFiche(req.params.id, req.params.projectId, tenantId);
      const entrees = Array.isArray(req.body?.lignes) ? req.body.lignes : (req.body && req.body.designation !== undefined ? [req.body] : null);
      if (!entrees || entrees.length === 0) throw new Refus(400, 'Aucune ligne à ajouter.');
      const lignes = await insererLignes(fiche, entrees, tenantId);
      const statut = await recalculerStatut(fiche, tenantId);
      res.status(201).json({ lignes, status: statut });
    } catch (e) { gerer(res, e, 'Failed to add visa lines'); }
  });

  // Un nouvel indice d'un document : une NOUVELLE ligne de la même suite, l'ancienne est conservée.
  app.post(`${base}/lignes/:ligneId/indice`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: source } = await supabaseAdmin.from('visa_documents').select(LIGNE_COLONNES)
        .eq('id', req.params.ligneId).eq('tenant_id', tenantId).eq('project_id', req.params.projectId).maybeSingle();
      if (!source) throw new Refus(404, 'Ligne VISA introuvable pour ce cabinet.');
      const fiche = await chargerFiche(source.visa_id, req.params.projectId, tenantId);
      const corps = req.body ?? {};
      const [ligne] = await insererLignes(fiche, [{
        type: source.type, designation: source.designation, emetteur: source.emetteur,
        indice: corps.indice, nb_exemplaires: corps.nb_exemplaires ?? source.nb_exemplaires,
        date_document: corps.date_document, date_reception: corps.date_reception, observations: corps.observations,
        etat: 'en_attente',
      }], tenantId);
      const statut = await recalculerStatut(fiche, tenantId);
      res.status(201).json({ ligne, status: statut });
    } catch (e) { gerer(res, e, 'Failed to add visa index'); }
  });

  app.put(`${base}/lignes/:ligneId`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: existante } = await supabaseAdmin.from('visa_documents').select(LIGNE_COLONNES)
        .eq('id', req.params.ligneId).eq('tenant_id', tenantId).eq('project_id', req.params.projectId).maybeSingle();
      if (!existante) throw new Refus(404, 'Ligne VISA introuvable pour ce cabinet.');
      const fiche = await chargerFiche(existante.visa_id, req.params.projectId, tenantId);
      const v = lireLigne(req.body ?? {}, existante);
      const maj: Row = {
        ...v,
        suite_key: suiteKey({ lotId: fiche.lot_id, entrepriseKey: fiche.entreprise_key, type: v.type, designation: v.designation, emetteur: v.emetteur }),
      };
      if (req.body?.document_id !== undefined) {
        const docId = texte(req.body.document_id, 100);
        if (docId && !(await assertTenantEntity(supabaseAdmin, 'documents', docId, tenantId))) {
          throw new Refus(400, 'Document introuvable pour ce cabinet.');
        }
        maj.document_id = docId;
      }
      const { data, error } = await supabaseAdmin.from('visa_documents').update(maj)
        .eq('id', existante.id).eq('tenant_id', tenantId).select(LIGNE_COLONNES).single();
      if (error) throw error;
      const statut = await recalculerStatut(fiche, tenantId);
      res.json({ ligne: data ?? { ...existante, ...maj }, status: statut });
    } catch (e) { gerer(res, e, 'Failed to update visa line'); }
  });

  app.delete(`${base}/lignes/:ligneId`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: existante } = await supabaseAdmin.from('visa_documents').select('id, visa_id')
        .eq('id', req.params.ligneId).eq('tenant_id', tenantId).eq('project_id', req.params.projectId).maybeSingle();
      if (!existante) throw new Refus(404, 'Ligne VISA introuvable pour ce cabinet.');
      const fiche = await chargerFiche(existante.visa_id, req.params.projectId, tenantId);
      const { error } = await supabaseAdmin.from('visa_documents').delete().eq('id', existante.id).eq('tenant_id', tenantId);
      if (error) throw error;
      res.json({ success: true, status: await recalculerStatut(fiche, tenantId) });
    } catch (e) { gerer(res, e, 'Failed to delete visa line'); }
  });

  // Applique un état à une sélection de lignes d'une même fiche.
  app.post(`${base}/fiches/:id/etat`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const fiche = await chargerFiche(req.params.id, req.params.projectId, tenantId);
      const { ligne_ids, etat } = req.body ?? {};
      if (!estEtat(etat)) throw new Refus(400, `État invalide : ${VISA_ETATS.join(', ')}.`);
      if (!Array.isArray(ligne_ids) || ligne_ids.length === 0 || ligne_ids.some((i: unknown) => typeof i !== 'string')) {
        throw new Refus(400, 'Sélectionnez au moins une ligne.');
      }
      const lignes = await chargerLignes([fiche.id], tenantId);
      const connues = new Set(lignes.map(l => l.id));
      if (ligne_ids.some((i: string) => !connues.has(i))) throw new Refus(404, 'Ligne VISA introuvable pour cette fiche.');
      const { error } = await supabaseAdmin.from('visa_documents').update({ etat })
        .eq('tenant_id', tenantId).eq('visa_id', fiche.id).in('id', ligne_ids);
      if (error) throw error;
      res.json({ success: true, mises_a_jour: ligne_ids.length, status: await recalculerStatut(fiche, tenantId) });
    } catch (e) { gerer(res, e, 'Failed to update visa states'); }
  });

  // Récapitulatif de tous les documents, toutes entreprises confondues.
  app.get(`${base}/recap`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      await chargerAffaire(projectId, tenantId);
      const q = req.query ?? {};
      if (q.etat && !estEtat(q.etat)) throw new Refus(400, `État invalide : ${VISA_ETATS.join(', ')}.`);
      const du = q.du ? dateFacultative(q.du, 'Date de début') : null;
      const au = q.au ? dateFacultative(q.au, 'Date de fin') : null;
      const { data: fiches, error } = await supabaseAdmin.from('visas').select(FICHE_COLONNES)
        .eq('tenant_id', tenantId).eq('project_id', projectId);
      if (error) throw error;
      const parId = new Map<string, Row>(((fiches ?? []) as Row[]).map(f => [f.id, f]));
      const lignes = await chargerLignes([...parId.keys()], tenantId);
      const enrichies = lignes.map(l => {
        const f = parId.get(l.visa_id)!;
        return {
          ...l,
          lot_id: f.lot_id ?? null, entreprise_key: f.entreprise_key ?? null,
          entreprise_nom: f.entreprise_nom ?? null, numero_envoi: f.numero_envoi ?? null,
          date_reception: l.date_reception ?? f.date_reception ?? null,
        };
      });
      const resultat = recapitulatif(enrichies as unknown as VisaLigne[], {
        lotId: texte(q.lot_id, 100), entrepriseKey: texte(q.entreprise_key, 300),
        etat: (q.etat as VisaEtat) || null, du, au, historique: q.historique === '1' || q.historique === 'true',
      });
      const { data: lots } = await supabaseAdmin.from('project_lots').select('id, lot_number, lot_title')
        .eq('tenant_id', tenantId).eq('project_id', projectId);
      const entreprises = new Map<string, string>();
      for (const f of parId.values()) if (f.entreprise_key) entreprises.set(f.entreprise_key, f.entreprise_nom ?? f.entreprise_key);
      res.json({
        ...resultat,
        lots: (lots ?? []),
        entreprises: [...entreprises.entries()].map(([key, nom]) => ({ key, nom })),
      });
    } catch (e) { gerer(res, e, 'Failed to build visa recap'); }
  });

  // Documents à fournir d'un lot.
  app.post(`${base}/a-fournir`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { projectId } = req.params;
      await chargerAffaire(projectId, tenantId);
      const c = req.body ?? {};
      if (!texte(c.lot_id, 100)) throw new Refus(400, 'Le lot est obligatoire.');
      await chargerLot(c.lot_id, projectId, tenantId);
      const designation = texte(c.designation, 500);
      if (!designation) throw new Refus(400, 'La désignation est obligatoire.');
      const type = c.type ?? 'dossier_technique';
      if (!estType(type)) throw new Refus(400, `Type invalide : ${VISA_TYPES.join(', ')}.`);
      const { data: existants } = await supabaseAdmin.from('visa_a_fournir').select('position')
        .eq('tenant_id', tenantId).eq('project_id', projectId).eq('lot_id', c.lot_id);
      const position = ((existants ?? []) as Row[]).reduce((m, r) => Math.max(m, Number(r.position ?? 0)), -1) + 1;
      const row = {
        id: crypto.randomUUID(), tenant_id: tenantId, project_id: projectId, lot_id: c.lot_id,
        designation, type, observations: texte(c.observations, 2000), position,
      };
      const { data, error } = await supabaseAdmin.from('visa_a_fournir').insert(row).select().single();
      if (error) throw error;
      res.status(201).json(data ?? row);
    } catch (e) { gerer(res, e, 'Failed to create expected document'); }
  });

  app.put(`${base}/a-fournir/:id`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: existant } = await supabaseAdmin.from('visa_a_fournir').select('*')
        .eq('id', req.params.id).eq('tenant_id', tenantId).eq('project_id', req.params.projectId).maybeSingle();
      if (!existant) throw new Refus(404, 'Document à fournir introuvable pour ce cabinet.');
      const c = req.body ?? {};
      const maj: Row = {};
      if (c.designation !== undefined) {
        const d = texte(c.designation, 500);
        if (!d) throw new Refus(400, 'La désignation est obligatoire.');
        maj.designation = d;
      }
      if (c.type !== undefined) {
        if (!estType(c.type)) throw new Refus(400, `Type invalide : ${VISA_TYPES.join(', ')}.`);
        maj.type = c.type;
      }
      if (c.observations !== undefined) maj.observations = texte(c.observations, 2000);
      if (c.visa_document_id !== undefined) {
        const lid = texte(c.visa_document_id, 100);
        if (lid && !(await assertTenantEntity(supabaseAdmin, 'visa_documents', lid, tenantId))) {
          throw new Refus(400, 'Ligne VISA introuvable pour ce cabinet.');
        }
        maj.visa_document_id = lid;
      }
      const { data, error } = await supabaseAdmin.from('visa_a_fournir').update(maj)
        .eq('id', existant.id).eq('tenant_id', tenantId).select().single();
      if (error) throw error;
      res.json(data ?? { ...existant, ...maj });
    } catch (e) { gerer(res, e, 'Failed to update expected document'); }
  });

  app.delete(`${base}/a-fournir/:id`, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: existant } = await supabaseAdmin.from('visa_a_fournir').select('id')
        .eq('id', req.params.id).eq('tenant_id', tenantId).eq('project_id', req.params.projectId).maybeSingle();
      if (!existant) throw new Refus(404, 'Document à fournir introuvable pour ce cabinet.');
      const { error } = await supabaseAdmin.from('visa_a_fournir').delete().eq('id', existant.id).eq('tenant_id', tenantId);
      if (error) throw error;
      res.json({ success: true });
    } catch (e) { gerer(res, e, 'Failed to delete expected document'); }
  });
}
