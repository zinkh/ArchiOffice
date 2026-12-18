// Reprise de l'historique des avis de résultats (maîtrise d'œuvre) depuis l'API ouverte du BOAMP (France)
// ou de TED (autres pays, `source: 'ted'` et `country`).
// Plan Enterprise, côté serveur. Les avis sont lus par le serveur à la source officielle puis enregistrés
// en PUBLIC (partagés entre cabinets) : rien de ce que le corps de la requête contient n'est enregistré.
// Une année au plus par appel, une page de 100 avis par appel : le navigateur ou l'agent reprend avec
// `next_offset` jusqu'à `done`. Rejouable sans doublon (un numéro déjà public est ignoré).
import type { Express } from 'express';
import { boampRecordToNotice, fetchBoampHistoryPage, BOAMP_PAGE_SIZE, type BoampHttpGet } from '../awardNoticeBoamp';
import { fetchTedHistoryPage, tedNoticeToNotice, TED_PAGE_SIZE, type TedHttpPost } from '../awardNoticeTed';
import { AwardNoticeError, savePublicAwardNotice } from '../awardNoticeStore';
import { requireEnterprise } from '../requireEnterprise';
import type { RouteDeps } from './awardNotices';

const MAX_RANGE_DAYS = 366;
const EARLIEST = '2015-01-01';
/** Enregistrements traités en parallèle : assez pour tenir une page, pas assez pour saturer la base. */
const SAVE_CONCURRENCY = 5;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DEPARTMENT = /^(\d{2,3}|2A|2B)$/i;

function isoToday(): string {
  return new Date().toISOString().slice(0, 10);
}

function parseDate(value: unknown, label: string): string {
  if (typeof value !== 'string' || !ISO_DATE.test(value) || Number.isNaN(new Date(`${value}T00:00:00Z`).getTime())) {
    throw new AwardNoticeError(`Date « ${label} » invalide : AAAA-MM-JJ attendu.`);
  }
  return value;
}

export interface HistoryResult {
  total: number;
  offset: number;
  next_offset: number | null;
  done: boolean;
  dry_run: boolean;
  created: number;
  existing: number;
  skipped: Array<{ idweb: string | null; reason: string }>;
}

export function registerAwardBoampRoutes(app: Express, { supabaseAdmin, getTenantId, getTenantPlan }: RouteDeps, opts: { get?: BoampHttpGet; post?: TedHttpPost } = {}) {
  // Un seul import d'historique à la fois par cabinet : deux onglets ne doivent pas doubler les appels au BOAMP.
  const running = new Set<string>();

  app.post('/api/award-notices/history', async (req: any, res: any) => {
    let tenantId = '';
    try {
      tenantId = await getTenantId(req.user.id);
      if (!(await requireEnterprise(getTenantPlan, tenantId, res))) return;

      const from = parseDate(req.body?.from, 'du');
      const to = parseDate(req.body?.to, 'au');
      if (from < EARLIEST) throw new AwardNoticeError(`Le BOAMP n'est repris qu'à partir du ${EARLIEST}.`);
      if (from > to) throw new AwardNoticeError('La date de début est postérieure à la date de fin.');
      if (to > isoToday()) throw new AwardNoticeError('La date de fin est dans le futur.');
      const days = (new Date(`${to}T00:00:00Z`).getTime() - new Date(`${from}T00:00:00Z`).getTime()) / 86_400_000;
      if (days > MAX_RANGE_DAYS) throw new AwardNoticeError("Une année au plus par appel : reprenez l'historique année par année.");
      const departmentRaw = req.body?.department;
      const codes = typeof departmentRaw === 'string' && departmentRaw.trim()
        ? [...new Set(departmentRaw.trim().toUpperCase().split(/[,;\s]+/))] : [];
      if ((departmentRaw != null && typeof departmentRaw !== 'string') || codes.length > 101 || codes.some(code => !DEPARTMENT.test(code))) {
        throw new AwardNoticeError('Département invalide (ex. 54, 2A, 971).');
      }
      const department = codes.join(',') || null;
      const source = req.body?.source === 'ted' ? 'ted' : 'boamp';
      const country = typeof req.body?.country === 'string' ? req.body.country.trim().toUpperCase() : '';
      if (source === 'ted' && !/^[A-Z]{3}$/.test(country)) throw new AwardNoticeError('Source TED : indiquez le pays de l\'acheteur (code à trois lettres : LUX, BEL, DEU...).');
      if (source === 'ted' && country === 'FRA') throw new AwardNoticeError('La France est couverte par le BOAMP : choisissez la source BOAMP.');
      const offset = Math.max(Math.floor(Number(req.body?.offset) || 0), 0);
      const dryRun = req.body?.dry_run === true;

      if (running.has(tenantId)) return res.status(409).json({ error: "Une reprise d'historique est déjà en cours pour ce cabinet." });
      running.add(tenantId);
      try {
        // Un aperçu ne lit qu'un avis : il sert à annoncer le nombre d'avis à reprendre.
        const page = source === 'ted'
          ? await fetchTedHistoryPage({ from, to, country, offset, limit: dryRun ? 1 : TED_PAGE_SIZE }, opts.post)
          : await fetchBoampHistoryPage({ from, to, department, offset, limit: dryRun ? 1 : BOAMP_PAGE_SIZE }, opts.get);
        const result: HistoryResult = { total: page.total, offset, next_offset: null, done: true, dry_run: dryRun, created: 0, existing: 0, skipped: [] };
        if (dryRun) return res.json(result);

        const queue = [...page.records];
        const worker = async () => {
          for (let record = queue.shift(); record; record = queue.shift()) {
            const idweb = typeof record.idweb === 'string' ? record.idweb : typeof record['publication-number'] === 'string' ? record['publication-number'] : null;
            try {
              const parsed = source === 'ted' ? tedNoticeToNotice(record) : boampRecordToNotice(record);
              const saved = await savePublicAwardNotice(supabaseAdmin, parsed, source);
              if (saved.created) result.created += 1; else result.existing += 1;
            } catch (e) {
              if (e instanceof AwardNoticeError) result.skipped.push({ idweb, reason: e.message });
              else { console.error('award-notices history save', idweb, e); result.skipped.push({ idweb, reason: "Erreur interne à l'enregistrement." }); }
            }
          }
        };
        await Promise.all(Array.from({ length: SAVE_CONCURRENCY }, worker));

        const nextOffset = offset + page.records.length;
        result.done = page.records.length === 0 || nextOffset >= page.total;
        result.next_offset = result.done ? null : nextOffset;
        res.json(result);
      } finally {
        running.delete(tenantId);
      }
    } catch (e) {
      if (e instanceof AwardNoticeError) return res.status(e.status).json({ error: e.message });
      console.error('award-notices history', e);
      res.status(500).json({ error: 'Erreur interne sur les avis de résultats.' });
    }
  });
}
