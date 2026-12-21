// Courrier de non-retenue d'un appel d'offres du cabinet : lecture (rang,
// notes par critère, attributaire), estimation des honoraires des concurrents
// d'après leur note de prix, puis enregistrement sur l'appel d'offres
// (`tenders.resultat_consultation`, supabase/migrate_tender_resultat_consultation.sql).
// Logique pure : shared/rejectionLetter.ts et shared/competitorFees.ts.
import type { Express } from 'express';
import multer from 'multer';
import { randomUUID } from 'crypto';
import { tenantScopedFrom } from '../tenantScopedFrom';
import { normalizeCompanyName } from '../awardNoticeParser';
import { isRejectionLetter, parseRejectionLetter, sanitizeRejectionLetter } from '../../shared/rejectionLetter';
import { compareCompetitorFees, PRICE_FORMULAS, type PriceFormula } from '../../shared/competitorFees';
import { detectPriceRule } from '../../shared/priceRuleFromRc';

const MAX_DCE_DOCS = 25;
const MAX_DCE_CHARS = 400_000;

export interface RouteDeps {
  supabaseAdmin: any;
  getTenantId: (userId: string) => Promise<string>;
}

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_TEXT_CHARS = 100_000;
const upload = multer({ storage: multer.memoryStorage(), defParamCharset: 'utf8', limits: { fileSize: MAX_FILE_BYTES, files: 1 } });

class LetterError extends Error { constructor(message: string, public status = 400) { super(message); } }

/** Texte du courrier : fichier déposé (PDF, OCR si scanné) ou texte collé. */
export async function letterTextOf(req: any): Promise<string> {
  if (req.file) {
    const { extractDocumentText } = await import('@zinkh/archioffice-agents/server');
    const { text, note } = await extractDocumentText(req.file.originalname || 'courrier.pdf', req.file.mimetype || 'application/pdf', req.file.buffer);
    if (!text) throw new LetterError(note?.trim() || "Le texte de ce fichier n'a pas pu être lu.");
    return text;
  }
  const text = req.body?.text;
  if (typeof text !== 'string' || !text.trim()) throw new LetterError('Déposez le PDF du courrier ou collez son texte.');
  if (text.length > MAX_TEXT_CHARS) throw new LetterError('Le texte du courrier est trop long.');
  return text;
}

function fail(res: any, e: unknown, context: string) {
  if (e instanceof LetterError) return res.status(e.status).json({ error: e.message });
  if ((e as any)?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Le fichier dépasse 5 Mo.' });
  console.error(context, e);
  return res.status(500).json({ error: 'Erreur interne sur le courrier de non-retenue.' });
}

function isMissingColumn(e: any): boolean {
  return e?.code === '42703' || e?.code === 'PGRST204' || /resultat_consultation/.test(String(e?.message || ''));
}

const positive = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v.replace(',', '.')) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

export function registerTenderRejectionLetterRoutes(app: Express, { supabaseAdmin, getTenantId }: RouteDeps) {
  // Lecture seule : rien n'est enregistré.
  app.post('/api/tenders/rejection-letter/parse', upload.single('file'), async (req: any, res: any) => {
    try {
      await getTenantId(req.user.id);
      const text = await letterTextOf(req);
      const letter = parseRejectionLetter(text);
      if (!isRejectionLetter(text)) letter.warnings.unshift("Ce texte ne ressemble pas à un courrier de non-retenue : vérifiez les notes lues.");
      res.json({ letter });
    } catch (e) { fail(res, e, 'tender rejection-letter parse'); }
  });

  // Formule de notation du prix et pondération, lues dans le règlement de consultation : fichier déposé,
  // sinon les pièces du DCE rattachées à l'appel d'offres (le règlement d'abord). Rien n'est écrit.
  app.post('/api/tenders/rejection-letter/price-rule', upload.single('file'), async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      if (req.file) {
        const text = await letterTextOf(req);
        return res.json({ rule: detectPriceRule(text), source: 'fichier', documents: [req.file.originalname || 'règlement'] });
      }
      const tenderId = typeof req.body?.tender_id === 'string' ? req.body.tender_id : null;
      if (!tenderId) throw new LetterError("Choisissez l'appel d'offres ou déposez le règlement de consultation.");
      const { data: tender } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders').select('id').eq('id', tenderId).maybeSingle();
      if (!tender) return res.status(404).json({ error: "Appel d'offres introuvable." });
      const { data: docs, error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'documents')
        .select('name, file_url, mime_type, storage_backend').eq('resource_type', 'tenders').eq('resource_id', tenderId);
      if (error) throw error;
      const files = (docs || []).filter((d: any) => d.storage_backend !== 'link' && d.file_url);
      // Le règlement de consultation (RC) est lu en premier : c'est lui qui fixe la notation.
      const isRc = (n: string) => /r[eè]glement|\brc\b|_rc[_.]|consultation/i.test(n || '');
      files.sort((a: any, b: any) => Number(isRc(b.name)) - Number(isRc(a.name)));
      if (files.length === 0) return res.json({ rule: null, source: 'dce', documents: [], reason: 'NO_DCE' });
      const { extractKnowledgeDocText } = await import('@zinkh/archioffice-agents/server');
      const read: string[] = [];
      let total = 0;
      let weightOnly: { rule: ReturnType<typeof detectPriceRule>; doc: string } | null = null;
      for (const doc of files.slice(0, MAX_DCE_DOCS)) {
        if (total >= MAX_DCE_CHARS) break;
        const text: string | null = await extractKnowledgeDocText(supabaseAdmin, tenantId, doc as any).catch(() => null);
        if (!text) continue;
        read.push(doc.name);
        total += text.length;
        const rule = detectPriceRule(text);
        if (rule.formula || rule.unsupported) {
          return res.json({ rule: rule.weight === null && weightOnly ? { ...rule, weight: weightOnly.rule.weight, weightExcerpt: weightOnly.rule.weightExcerpt } : rule, source: 'dce', documents: [doc.name] });
        }
        if (rule.weight !== null && !weightOnly) weightOnly = { rule, doc: doc.name };
      }
      if (weightOnly) return res.json({ rule: weightOnly.rule, source: 'dce', documents: [weightOnly.doc], reason: 'FORMULA_NOT_FOUND' });
      res.json({ rule: null, source: 'dce', documents: read, reason: 'NOT_FOUND' });
    } catch (e) { fail(res, e, 'tender rejection-letter price-rule'); }
  });

  app.put('/api/tenders/:id/rejection-letter', async (req: any, res: any) => {
    try {
      const tenantId = await getTenantId(req.user.id);
      const { data: tender, error: tErr } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders')
        .select('id, value, construction_cost, status').eq('id', req.params.id).maybeSingle();
      if (tErr) throw tErr;
      if (!tender) return res.status(404).json({ error: "Appel d'offres introuvable." });

      const letter = sanitizeRejectionLetter(req.body?.letter);
      if (!letter) return res.status(400).json({ error: 'Courrier illisible : relancez la lecture.' });
      const ourFee = positive(req.body?.our_fee) ?? positive(tender.value);
      const weight = positive(req.body?.price_weight);
      const formula: PriceFormula = PRICE_FORMULAS.includes(req.body?.formula) ? req.body.formula : 'proportionnelle';
      if (!weight || weight > 100) return res.status(400).json({ error: 'Note maximale du critère prix invalide (entre 0 et 100).' });

      // Le serveur recalcule : rien de ce que le navigateur a calculé n'est repris tel quel.
      const comparison = compareCompetitorFees({ letter, ourFee: ourFee ?? 0, weight, formula, constructionCost: positive(tender.construction_cost) });
      const resultat = {
        letter, our_fee: ourFee, price_weight: weight, price_weight_source: typeof req.body?.price_weight_source === 'string' ? req.body.price_weight_source.slice(0, 20) : null,
        formula, comparison, saved_at: new Date().toISOString(),
        formula_source: ['dce', 'fichier', 'saisie'].includes(req.body?.formula_source) ? req.body.formula_source : 'saisie',
        formula_excerpt: typeof req.body?.formula_excerpt === 'string' ? req.body.formula_excerpt.slice(0, 400) : null,
      };
      const patch: Record<string, unknown> = { resultat_consultation: resultat };
      if (req.body?.mark_lost !== false && tender.status !== 'Won') patch.status = 'Lost';
      let stored = true;
      const { error: uErr } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders').update(patch).eq('id', tender.id);
      if (uErr && isMissingColumn(uErr)) {
        // Instance non migrée (supabase/migrate_tender_resultat_consultation.sql) : le reste est enregistré, le détail du courrier non.
        stored = false;
        const { resultat_consultation: _omit, ...rest } = patch;
        if (Object.keys(rest).length) {
          const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tenders').update(rest).eq('id', tender.id);
          if (error) throw error;
        }
      } else if (uErr) throw uErr;

      // L'attributaire rejoint l'analyse concurrentielle, avec ses notes et ses honoraires estimés (rejouable sans doublon).
      const winner = letter.candidates.find(c => c.isWinner && c.name);
      let competitor: 'created' | 'updated' | null = null;
      if (winner?.name) {
        const row = comparison.rows.find(r => r.isWinner);
        const scores = winner.scores.map(s => `${s.criterion} ${String(s.points).replace('.', ',')}`).join(', ');
        const info = [
          `Attributaire${letter.buyer ? ` (${letter.buyer})` : ''}${letter.letterDate ? `, courrier du ${letter.letterDate.split('-').reverse().join('/')}` : ''}`,
          scores ? `Notes : ${scores}${winner.total !== null ? `, total ${String(winner.total).replace('.', ',')}` : ''}` : null,
          row?.fee ? `Honoraires estimés : ${row.fee.toLocaleString('fr-FR')} € HT (formule ${formula}, prix sur ${weight})` : null,
        ].filter(Boolean).join('. ');
        const { data: existing } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_competitors').select('id, name').eq('tender_id', tender.id);
        const same = (existing || []).find((c: any) => normalizeCompanyName(c.name || '') === normalizeCompanyName(winner.name!));
        if (same) {
          const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_competitors').update({ info, outcome: 'laureat', risk_level: 'eleve' }).eq('id', same.id);
          if (error) throw error;
          competitor = 'updated';
        } else {
          const { error } = await tenantScopedFrom(supabaseAdmin, tenantId, 'tender_competitors').insert({
            id: randomUUID(), tender_id: tender.id, name: winner.name.slice(0, 200), info, risk_level: 'eleve', outcome: 'laureat', role: 'laureat',
          });
          if (error) throw error;
          competitor = 'created';
        }
      }
      res.json({ resultat_consultation: resultat, stored, status: patch.status ?? tender.status, competitor });
    } catch (e) { fail(res, e, 'tender rejection-letter save'); }
  });
}
