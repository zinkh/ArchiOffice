// Atelier DOE : propositions de l'IA relues par une personne (jamais enregistrées d'office).
//   - composition d'un fichier (fiches, plans, notices réunis) : proposée, enregistrée par l'écran ;
//   - ouvrages exécutés : extraits d'un document visé, validés un par un, puis liés à la bibliothèque d'ouvrages.
import crypto from 'node:crypto';
import type { Express } from 'express';
import { aiGenerationLimiter } from '../rateLimit';
import { assertTenantEntity } from '../assertTenantEntity';
import { indexableDoe } from '../doe/ragIndex';
import { appelerModele, extraireJson, lireParPages, ErreurIA, type DepsIA } from '../doe/lectureIA';
import {
  composerProposition, extraitsPourPrompt, normaliserOuvrages, rapprocherArticles, type OuvrageExecute,
} from '../../src/lib/doeOuvrages';

const BUDGET_COMPOSITION = 50_000;
const BUDGET_OUVRAGES = 70_000;
const MIGRATION_ABSENTE = "L'extraction des ouvrages n'est pas disponible sur cette instance (migration non jouée).";
const CHAMPS_EDITABLES = ['designation', 'unite', 'localisation', 'marque', 'reference', 'caracteristiques', 'garantie', 'source_page'] as const;

const SYSTEM_COMPOSITION = `Tu aides un maître d'œuvre à lire un dossier des ouvrages exécutés (DOE). Un même fichier PDF réunit souvent plusieurs fiches techniques, notices, plans ou certificats. À partir des extraits de pages, liste les pièces distinctes du fichier. Ne déduis que ce qui est lisible : n'invente ni désignation, ni référence, ni page. Réponds uniquement par un JSON valide, sans markdown.`;

const SYSTEM_OUVRAGES = `Tu aides un maître d'œuvre à relever les ouvrages exécutés décrits dans un document de DOE remis par une entreprise (fiche technique, notice, PV, plan annoté). Relève uniquement les ouvrages, produits ou équipements réellement mis en œuvre et décrits dans le texte. Ne reprends pas les généralités ni les clauses. N'invente rien : une unité, une quantité, une marque, une référence ou une garantie absentes du texte restent vides. Indique la page source. Réponds uniquement par un JSON valide, sans markdown.`;

const tableAbsente = (e: any) => e?.code === '42P01' || e?.code === 'PGRST205' || /doe_ouvrages/.test(String(e?.message));

export function registerDoeIARoutes(app: Express, deps: DepsIA) {
  const { supabaseAdmin, getTenantId } = deps;

  const erreur = (res: any, e: any, contexte: string) => {
    if (e instanceof ErreurIA) return res.status(e.status).json({ error: e.message, code: e.code });
    console.error(`[${contexte}]`, e?.message);
    return res.status(500).json({ error: "L'analyse par l'IA a échoué." });
  };

  async function documentDoe(req: any, tenantId: string): Promise<any | null> {
    const { data } = await supabaseAdmin.from('documents').select('*')
      .eq('id', req.params.id ?? req.body?.document_id).eq('tenant_id', tenantId).eq('doc_type', 'DOE').maybeSingle();
    return data ?? null;
  }

  // ── Composition proposée ─────────────────────────────────────────────────
  app.post('/api/doe/documents/:id/composition/proposer', aiGenerationLimiter, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const doc = await documentDoe(req, tenantId);
      if (!doc) return res.status(404).json({ error: 'Document introuvable.' });
      const lecture = await lireParPages(supabaseAdmin, tenantId, doc);
      if (!lecture) return res.status(422).json({ error: "Ce document n'a pas pu être lu (fichier introuvable, trop volumineux ou sans texte)." });
      const prompt = `Fichier : ${doc.name} (${lecture.pages.length} page(s))

Extraits des pages :
${extraitsPourPrompt(lecture.pages, BUDGET_COMPOSITION)}

Réponds avec ce JSON : {"composition":[{"type":"fiche|plan|notice|autre","designation":"intitulé de la pièce","reference":"référence si lisible","pages":"3-5"}]}
Une ligne par pièce distincte, dans l'ordre du fichier. Un fichier d'une seule pièce donne une seule ligne.`;
      const json = extraireJson(await appelerModele(deps, tenantId, req.user.id, SYSTEM_COMPOSITION, prompt));
      if (!json) return res.status(502).json({ error: 'Réponse IA invalide.' });
      const composition = composerProposition(json, () => crypto.randomUUID());
      res.json({ composition, pages: lecture.pages.length, lecture: lecture.ocr ? 'ocr' : 'texte' });
    } catch (e: any) { erreur(res, e, 'POST doe/composition/proposer'); }
  });

  // ── Ouvrages exécutés : extraction ───────────────────────────────────────
  app.post('/api/projects/:projectId/doe/ouvrages/extraire', aiGenerationLimiter, async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: projet } = await supabaseAdmin.from('projects').select('id').eq('id', req.params.projectId).eq('tenant_id', tenantId).maybeSingle();
      if (!projet) return res.status(404).json({ error: 'Opération introuvable.' });
      const doc = await documentDoe(req, tenantId);
      if (!doc || doc.project_id !== projet.id) return res.status(404).json({ error: 'Document introuvable.' });
      // Comme l'indexation : seuls les documents d'un dossier visé alimentent la base.
      if (!(await indexableDoe(supabaseAdmin, tenantId, doc))) {
        return res.status(409).json({ error: "Le dossier de l'entreprise n'est pas visé, ou ce document n'a pas reçu un avis favorable : visez-le d'abord.", code: 'dossier_non_vise' });
      }
      const lecture = await lireParPages(supabaseAdmin, tenantId, doc);
      if (!lecture) return res.status(422).json({ error: "Ce document n'a pas pu être lu (fichier introuvable, trop volumineux ou sans texte)." });
      const prompt = `Fichier : ${doc.name} (${lecture.pages.length} page(s))
Entreprise : ${doc.contact_name ?? ''}

Texte du document :
${extraitsPourPrompt(lecture.pages, BUDGET_OUVRAGES)}

Réponds avec ce JSON : {"ouvrages":[{"designation":"","unite":"","quantite":null,"localisation":"","marque":"","reference":"","caracteristiques":"","garantie":"","source_page":"4"}]}
Au plus 80 ouvrages.`;
      const json = extraireJson(await appelerModele(deps, tenantId, req.user.id, SYSTEM_OUVRAGES, prompt));
      if (!json) return res.status(502).json({ error: 'Réponse IA invalide.' });
      const ouvrages: OuvrageExecute[] = normaliserOuvrages(Array.isArray(json) ? json : json.ouvrages).slice(0, 80);

      // Les propositions non traitées de ce document sont remplacées ; les ouvrages validés ou rejetés restent.
      const retire = await supabaseAdmin.from('doe_ouvrages').delete().eq('tenant_id', tenantId).eq('document_id', doc.id).eq('statut', 'propose');
      if (retire.error) {
        if (tableAbsente(retire.error)) return res.status(503).json({ error: MIGRATION_ABSENTE });
        throw retire.error;
      }
      const cle = String(doc.contact_id || doc.contact_name || '').trim();
      const lignes = ouvrages.map(o => ({
        tenant_id: tenantId, project_id: projet.id, document_id: doc.id, entreprise_key: cle, entreprise_nom: doc.contact_name ?? null,
        designation: o.designation, unite: o.unite || null, quantite: o.quantite, localisation: o.localisation || null,
        marque: o.marque || null, reference: o.reference || null, caracteristiques: o.caracteristiques || null,
        garantie: o.garantie || null, source_page: o.source_page || null, statut: 'propose',
      }));
      if (lignes.length) {
        const { error } = await supabaseAdmin.from('doe_ouvrages').insert(lignes);
        if (error) throw error;
      }
      res.json({ propose: lignes.length, pages: lecture.pages.length, lecture: lecture.ocr ? 'ocr' : 'texte' });
    } catch (e: any) { erreur(res, e, 'POST doe/ouvrages/extraire'); }
  });

  // ── Ouvrages exécutés : liste, relecture, validation ─────────────────────
  app.get('/api/projects/:projectId/doe/ouvrages', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data, error } = await supabaseAdmin.from('doe_ouvrages').select('*')
        .eq('tenant_id', tenantId).eq('project_id', req.params.projectId).neq('statut', 'rejete').order('created_at', { ascending: true });
      if (error) {
        if (tableAbsente(error)) return res.json({ disponible: false, ouvrages: [] });
        throw error;
      }
      const ouvrages = (data as any[]) || [];
      const { data: arts } = await supabaseAdmin.from('articles_type').select('id, designation, unite').eq('tenant_id', tenantId).limit(5000);
      const articles = (arts as any[]) || [];
      const nomArticle = new Map(articles.map(a => [a.id, a.designation]));
      res.json({
        disponible: true,
        ouvrages: ouvrages.map(o => ({
          ...o,
          article_designation: o.article_id ? nomArticle.get(o.article_id) ?? null : null,
          suggestions: o.statut === 'propose' ? rapprocherArticles(o.designation, articles) : [],
        })),
      });
    } catch (e: any) { erreur(res, e, 'GET doe/ouvrages'); }
  });

  async function ouvrageDuCabinet(req: any, res: any, tenantId: string) {
    const { data } = await supabaseAdmin.from('doe_ouvrages').select('*').eq('id', req.params.id).eq('tenant_id', tenantId).maybeSingle();
    if (!data) { res.status(404).json({ error: 'Ouvrage introuvable.' }); return null; }
    return data as any;
  }

  app.put('/api/doe/ouvrages/:id', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const o = await ouvrageDuCabinet(req, res, tenantId);
      if (!o) return;
      const maj: Record<string, any> = {};
      for (const c of CHAMPS_EDITABLES) {
        if (typeof req.body?.[c] === 'string') maj[c] = req.body[c].trim().slice(0, c === 'caracteristiques' ? 1000 : 300) || null;
      }
      if (req.body?.quantite !== undefined) {
        const q = parseFloat(String(req.body.quantite).replace(',', '.'));
        maj.quantite = Number.isFinite(q) && q > 0 ? q : null;
      }
      if ('designation' in maj && !maj.designation) return res.status(400).json({ error: 'La désignation est obligatoire.' });
      if (!Object.keys(maj).length) return res.status(400).json({ error: 'Rien à modifier.' });
      const { data, error } = await supabaseAdmin.from('doe_ouvrages').update(maj).eq('id', o.id).eq('tenant_id', tenantId).select().single();
      if (error) throw error;
      res.json(data);
    } catch (e: any) { erreur(res, e, 'PUT doe/ouvrages/:id'); }
  });

  // Valider : seul, lié à un article existant ou en créant un dans la bibliothèque (provenance : DOE de l'affaire).
  app.post('/api/doe/ouvrages/:id/valider', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const o = await ouvrageDuCabinet(req, res, tenantId);
      if (!o) return;
      const mode = req.body?.mode;
      if (!['seul', 'lier', 'creer'].includes(mode)) return res.status(400).json({ error: 'Choisissez : valider seul, lier à un article ou créer un article.' });
      let articleId: string | null = null;
      if (mode === 'lier') {
        articleId = String(req.body?.article_id ?? '');
        if (!articleId || !(await assertTenantEntity(supabaseAdmin, 'articles_type', articleId, tenantId))) {
          return res.status(400).json({ error: 'Article introuvable dans la bibliothèque.' });
        }
      } else if (mode === 'creer') {
        articleId = crypto.randomUUID();
        const { error } = await supabaseAdmin.from('articles_type').insert({
          id: articleId, tenant_id: tenantId, designation: o.designation, unite: o.unite ?? '', prix_unitaire: 0,
          description: o.caracteristiques ?? null, source: `doe:${o.project_id}`, origine: 'import',
          date_prix: new Date().toISOString().slice(0, 10), created_by: req.user.id, usage_count: 0, associes: [],
        });
        if (error) throw error;
      }
      const { data, error } = await supabaseAdmin.from('doe_ouvrages')
        .update({ statut: 'valide', article_id: articleId, validated_by: req.user.id, validated_at: new Date().toISOString() })
        .eq('id', o.id).eq('tenant_id', tenantId).select().single();
      if (error) throw error;
      res.json(data);
    } catch (e: any) { erreur(res, e, 'POST doe/ouvrages/:id/valider'); }
  });

  app.post('/api/doe/ouvrages/:id/rejeter', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const o = await ouvrageDuCabinet(req, res, tenantId);
      if (!o) return;
      const { error } = await supabaseAdmin.from('doe_ouvrages').update({ statut: 'rejete', validated_by: req.user.id, validated_at: new Date().toISOString() })
        .eq('id', o.id).eq('tenant_id', tenantId);
      if (error) throw error;
      res.json({ ok: true });
    } catch (e: any) { erreur(res, e, 'POST doe/ouvrages/:id/rejeter'); }
  });
}
