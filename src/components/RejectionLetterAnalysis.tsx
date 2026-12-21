// Analyse d'un courrier de non-retenue : notes de l'agence et de l'attributaire
// critère par critère, honoraires des concurrents estimés d'après leur note de
// prix, et ce qu'il aurait fallu pour gagner. Calcul dans shared/competitorFees.ts ;
// le serveur le refait à l'enregistrement (PUT /api/tenders/:id/rejection-letter).
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconCheck, IconUpload } from '@tabler/icons-react';
import type { ParsedRejectionLetter } from '../../shared/rejectionLetter';
import type { PriceRule } from '../../shared/priceRuleFromRc';
import {
  compareCompetitorFees, deducePriceWeight, nonPricePoints, PRICE_FORMULAS, type PriceFormula, type PriceWeightSource,
} from '../../shared/competitorFees';
import { formatCurrency } from '../lib/utils';
import { Toast } from './ui/Toast';
import { useToastWithUndo } from '../hooks/useToastWithUndo';

export interface RejectionTender {
  id: string;
  title: string;
  client?: string | null;
  value?: number | null;
  construction_cost?: number | null;
  evaluation_criteria_list?: Array<{ label: string; weight_pct: number }>;
  resultat_consultation?: SavedResult | null;
}
interface SavedResult { letter: ParsedRejectionLetter; our_fee: number | null; price_weight: number; formula: PriceFormula; price_weight_source?: string | null; formula_source?: string | null; formula_excerpt?: string | null }
interface RuleResult { rule: PriceRule | null; source: 'dce' | 'fichier'; documents: string[]; reason?: string }

interface Props {
  /** Courrier déjà lu (écran d'import de la veille) ; sinon l'écran propose de le déposer. */
  initialLetter?: ParsedRejectionLetter | null;
  /** Appel d'offres imposé (fiche détaillée). */
  tender?: RejectionTender | null;
  /** Appels d'offres proposés au choix quand aucun n'est imposé. */
  tenders?: RejectionTender[];
  onSaved?: (result: { status: string; resultat_consultation: SavedResult }) => void;
}

const CARD = { background: 'var(--tblr-bg-surface)', borderColor: 'var(--tblr-border)' } as const;
const MUTED = { color: 'var(--tblr-muted)' } as const;
const num = (n: number | null | undefined) => (n === null || n === undefined ? '-' : String(n).replace('.', ','));
const parseAmount = (s: string) => { const n = Number(s.replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : 0; };

export function RejectionLetterAnalysis({ initialLetter = null, tender = null, tenders = [], onSaved }: Props) {
  const { t } = useTranslation();
  const { toast, showToast } = useToastWithUndo();
  const saved = tender?.resultat_consultation ?? null;
  const [letter, setLetter] = useState<ParsedRejectionLetter | null>(initialLetter ?? saved?.letter ?? null);
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [tenderId, setTenderId] = useState(tender?.id ?? '');
  const current = tender ?? tenders.find(x => x.id === tenderId) ?? null;
  const [fee, setFee] = useState(saved?.our_fee != null ? String(saved.our_fee) : tender?.value ? String(tender.value) : '');
  const [formula, setFormula] = useState<PriceFormula>(saved?.formula ?? 'proportionnelle');
  const deduced = useMemo(() => (letter ? deducePriceWeight(letter, current?.evaluation_criteria_list ?? []) : null), [letter, current]);
  const [weight, setWeight] = useState(saved?.price_weight ? String(saved.price_weight) : '');
  const [weightSource, setWeightSource] = useState<PriceWeightSource | 'saisie' | 'rc'>((saved?.price_weight_source as PriceWeightSource) ?? 'defaut');
  const [ruleResult, setRuleResult] = useState<RuleResult | null>(saved?.formula_excerpt ? { rule: { formula: saved.formula, formulaExcerpt: saved.formula_excerpt, weight: null, weightExcerpt: null, unsupported: null }, source: 'dce', documents: [] } : null);
  const [ruleBusy, setRuleBusy] = useState(false);
  const [autoRead, setAutoRead] = useState<string | null>(null);

  useEffect(() => {
    if (deduced && !weight) { setWeight(String(deduced.weight)); setWeightSource(deduced.source); }
  }, [deduced, weight]);
  useEffect(() => {
    // Changer d'appel d'offres reprend son montant d'honoraires, sauf saisie déjà faite.
    if (!tender && current?.value && !fee) setFee(String(current.value));
  }, [current, tender, fee]);

  /** Formule et pondération du prix lues dans le règlement de consultation (DCE de l'appel d'offres, ou fichier déposé). */
  const readRule = async (rcFile?: File) => {
    if (!rcFile && !current) return;
    setRuleBusy(true);
    try {
      const body = new FormData();
      if (rcFile) body.append('file', rcFile); else body.append('tender_id', current!.id);
      const res = await fetch('/api/tenders/rejection-letter/price-rule', { method: 'POST', body });
      const data: RuleResult & { error?: string } = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t('rejection_rule_error'));
      setRuleResult(data);
      if (data.rule?.formula) setFormula(data.rule.formula);
      if (data.rule?.weight) { setWeight(String(data.rule.weight)); setWeightSource('rc'); }
    } catch (e: any) { showToast(e?.message || t('rejection_rule_error'), 'error'); }
    finally { setRuleBusy(false); }
  };
  useEffect(() => {
    // À la première ouverture d'un appel d'offres, la formule est cherchée d'office dans son DCE (lecture seule).
    if (letter && current && !saved && autoRead !== current.id) { setAutoRead(current.id); void readRule(); }
  }, [letter, current?.id]);

  const comparison = useMemo(() => {
    if (!letter) return null;
    const w = Number(weight.replace(',', '.'));
    if (!(w > 0)) return null;
    return compareCompetitorFees({ letter, ourFee: parseAmount(fee), weight: w, formula, constructionCost: current?.construction_cost ?? null });
  }, [letter, weight, fee, formula, current]);

  const read = async () => {
    setBusy(true);
    try {
      const body = new FormData();
      if (file) body.append('file', file); else body.append('text', text);
      // Multipart : fetch direct, l'intercepteur ajoute le jeton et le cabinet.
      const res = await fetch('/api/tenders/rejection-letter/parse', { method: 'POST', body });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t('rejection_read_error'));
      setLetter(data.letter); setWeight('');
    } catch (e: any) { showToast(e?.message || t('rejection_read_error'), 'error'); }
    finally { setBusy(false); }
  };

  const save = async () => {
    if (!letter || !current) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/tenders/${encodeURIComponent(current.id)}/rejection-letter`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          letter, our_fee: parseAmount(fee) || null, price_weight: Number(weight.replace(',', '.')), price_weight_source: weightSource, formula,
          formula_source: ruleResult?.rule?.formula === formula ? ruleResult.source : 'saisie', formula_excerpt: ruleResult?.rule?.formula === formula ? ruleResult.rule.formulaExcerpt : null,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t('rejection_save_error'));
      showToast(data.stored === false ? t('rejection_saved_partial') : t('rejection_saved'), data.stored === false ? 'error' : 'success');
      onSaved?.(data);
    } catch (e: any) { showToast(e?.message || t('rejection_save_error'), 'error'); }
    finally { setBusy(false); }
  };

  if (!letter) {
    return (
      <div className="card p-4 border rounded-lg space-y-3" style={CARD}>
        <p className="text-sm" style={MUTED}>{t('rejection_drop_help')}</p>
        <label className="btn btn-secondary inline-flex items-center gap-2 cursor-pointer">
          <IconUpload size={16} />{file ? file.name : t('rejection_choose_file')}
          <input type="file" accept=".pdf,.txt" className="hidden" onChange={e => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <textarea className="tblr-input w-full" rows={4} value={text} placeholder={t('rejection_paste')} onChange={e => setText(e.target.value)} disabled={!!file} />
        <button className="btn btn-primary" disabled={busy || (!file && text.trim().length < 50)} onClick={read}>{t('rejection_read')}</button>
        <Toast toast={toast} />
      </div>
    );
  }

  const self = letter.candidates.find(c => c.isSelf);
  const winner = letter.candidates.find(c => c.isWinner);
  const criteria = letter.criteria;
  const pointsOf = (c: typeof self, label: string) => c?.scores.find(s => s.criterion.toLowerCase() === label.toLowerCase())?.points ?? null;
  const gap = (a: number | null, b: number | null) => (a !== null && b !== null ? Math.round((a - b) * 100) / 100 : null);

  return (
    <div className="space-y-4">
      <div className="card p-4 border rounded-lg space-y-2" style={CARD}>
        <h4 className="font-semibold">{letter.operation || letter.subject || t('rejection_title')}</h4>
        <p className="text-sm" style={MUTED}>
          {[letter.subject && letter.operation ? letter.subject : null, letter.buyer, letter.letterDate?.split('-').reverse().join('/')].filter(Boolean).join(' · ')}
        </p>
        {letter.rank !== null && (
          <p className="text-sm"><strong>{t('rejection_rank', { rank: letter.rank, count: letter.offersCount ?? '?' })}</strong></p>
        )}
        {letter.signableFrom && <p className="text-sm" style={MUTED}>{t('rejection_signable', { date: letter.signableFrom.split('-').reverse().join('/'), days: letter.standstillDays ?? '-' })}</p>}
        {letter.warnings.map(w => <p key={w} className="text-sm" style={{ color: 'var(--tblr-warning)' }}>{w}</p>)}
      </div>

      <div className="card p-4 border rounded-lg space-y-2" style={CARD}>
        <h5 className="subheader">{t('rejection_scores_title')}</h5>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left" style={MUTED}>
                <th className="py-1 pr-3">{t('rejection_criterion')}</th>
                <th className="py-1 pr-3 text-right">{t('rejection_you')}</th>
                <th className="py-1 pr-3 text-right">{winner?.name || t('rejection_winner')}</th>
                <th className="py-1 text-right">{t('rejection_gap')}</th>
              </tr>
            </thead>
            <tbody>
              {criteria.map(c => {
                const a = pointsOf(self, c.label); const b = pointsOf(winner, c.label); const d = gap(a, b);
                return (
                  <tr key={c.label} className="border-t" style={{ borderColor: 'var(--tblr-border)' }}>
                    <td className="py-1 pr-3">{c.label}{c.max ? ` (/${num(c.max)})` : ''}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{num(a)}</td>
                    <td className="py-1 pr-3 text-right tabular-nums">{num(b)}</td>
                    <td className="py-1 text-right tabular-nums" style={{ color: d !== null && d < 0 ? 'var(--tblr-danger)' : d ? 'var(--tblr-success)' : undefined }}>{d !== null && d > 0 ? `+${num(d)}` : num(d)}</td>
                  </tr>
                );
              })}
              <tr className="border-t font-semibold" style={{ borderColor: 'var(--tblr-border)' }}>
                <td className="py-1 pr-3">{t('rejection_total')}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{num(self?.total)}</td>
                <td className="py-1 pr-3 text-right tabular-nums">{num(winner?.total)}</td>
                <td className="py-1 text-right tabular-nums">{num(gap(self?.total ?? null, winner?.total ?? null))}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="card p-4 border rounded-lg space-y-3" style={CARD}>
        <h5 className="subheader">{t('rejection_fees_title')}</h5>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {!tender && (
            <label className="text-sm space-y-1">
              <span className="block" style={MUTED}>{t('rejection_tender')}</span>
              <select className="tblr-input w-full" value={tenderId} onChange={e => { setTenderId(e.target.value); setFee(''); }}>
                <option value="">{t('rejection_tender_none')}</option>
                {tenders.map(x => <option key={x.id} value={x.id}>{x.title}{x.client ? ` (${x.client})` : ''}</option>)}
              </select>
            </label>
          )}
          <label className="text-sm space-y-1">
            <span className="block" style={MUTED}>{t('rejection_our_fee')}</span>
            <input className="tblr-input w-full" inputMode="decimal" value={fee} onChange={e => setFee(e.target.value)} placeholder="0" />
          </label>
          <label className="text-sm space-y-1">
            <span className="block" style={MUTED}>{t('rejection_price_weight')}</span>
            <input className="tblr-input w-full" inputMode="decimal" value={weight} onChange={e => { setWeight(e.target.value); setWeightSource('saisie'); }} />
            <span className="block text-[0.6875rem]" style={MUTED}>{t(`rejection_weight_source_${weightSource}`)}</span>
          </label>
          <label className="text-sm space-y-1">
            <span className="block" style={MUTED}>{t('rejection_formula')}</span>
            <select className="tblr-input w-full" value={formula} onChange={e => setFormula(e.target.value as PriceFormula)}>
              {PRICE_FORMULAS.map(f => <option key={f} value={f}>{t(`rejection_formula_${f}`)}</option>)}
            </select>
            <span className="block text-[0.6875rem]" style={MUTED}>{t(`rejection_formula_${formula}_help`)}</span>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn btn-secondary text-xs" disabled={ruleBusy || !current} onClick={() => readRule()}>{ruleBusy ? t('rejection_rule_reading') : t('rejection_rule_from_dce')}</button>
          <label className="btn btn-secondary text-xs inline-flex items-center gap-1 cursor-pointer">
            <IconUpload size={14} />{t('rejection_rule_upload')}
            <input type="file" accept=".pdf,.docx,.txt" className="hidden" onChange={e => { const f = e.target.files?.[0]; if (f) void readRule(f); e.target.value = ''; }} />
          </label>
        </div>
        {ruleResult && (
          <div className="text-sm space-y-1 border rounded p-2" style={{ borderColor: 'var(--tblr-border)' }}>
            {ruleResult.rule?.formula && <p>{t('rejection_rule_found', { formula: t(`rejection_formula_${ruleResult.rule.formula}`), doc: ruleResult.documents[0] ?? '' })}</p>}
            {ruleResult.rule?.formulaExcerpt && <blockquote className="text-[0.75rem] pl-2 border-l" style={{ ...MUTED, borderColor: 'var(--tblr-border)' }}>{ruleResult.rule.formulaExcerpt}</blockquote>}
            {ruleResult.rule?.unsupported && <p style={{ color: 'var(--tblr-warning)' }}>{t('rejection_rule_unsupported', { detail: ruleResult.rule.unsupported })}</p>}
            {ruleResult.rule?.weight && ruleResult.rule.weightExcerpt && <p className="text-[0.75rem]" style={MUTED}>{t('rejection_rule_weight', { weight: ruleResult.rule.weight, excerpt: ruleResult.rule.weightExcerpt })}</p>}
            {!ruleResult.rule?.formula && !ruleResult.rule?.unsupported && (
              <p style={MUTED}>{ruleResult.reason === 'NO_DCE' ? t('rejection_rule_no_dce') : t('rejection_rule_not_found', { count: ruleResult.documents.length })}</p>
            )}
          </div>
        )}
        <p className="text-[0.6875rem]" style={MUTED}>{t('rejection_estimate_notice')}</p>

        {comparison && (
          <>
            {comparison.warnings.map(w => <p key={w} className="text-sm" style={{ color: 'var(--tblr-warning)' }}>{w}</p>)}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left" style={MUTED}>
                    <th className="py-1 pr-3">{t('rejection_candidate')}</th>
                    <th className="py-1 pr-3 text-right">{t('rejection_other_points')}</th>
                    <th className="py-1 pr-3 text-right">{t('rejection_price_points')}</th>
                    <th className="py-1 pr-3 text-right">{t('rejection_fee')}</th>
                    <th className="py-1 pr-3 text-right">{t('rejection_vs_you')}</th>
                    <th className="py-1 text-right">{t('rejection_rate')}</th>
                  </tr>
                </thead>
                <tbody>
                  {comparison.rows.map((r, i) => (
                    <tr key={i} className="border-t" style={{ borderColor: 'var(--tblr-border)', fontWeight: r.isSelf ? 600 : undefined }}>
                      <td className="py-1 pr-3">
                        {r.isSelf ? t('rejection_you') : r.isLowestUnnamed ? t('rejection_lowest_unnamed') : r.name || t('rejection_winner')}
                        {r.isWinner && <span className="ml-1 text-[0.6875rem]" style={MUTED}>({t('rejection_winner')})</span>}
                      </td>
                      <td className="py-1 pr-3 text-right tabular-nums">{r.isLowestUnnamed ? '-' : num(r.otherPoints)}</td>
                      <td className="py-1 pr-3 text-right tabular-nums">{num(r.pricePoints)}</td>
                      <td className="py-1 pr-3 text-right tabular-nums whitespace-nowrap">{r.fee !== null ? `${r.isSelf ? '' : '≈ '}${formatCurrency(r.fee)}` : '-'}</td>
                      <td className="py-1 pr-3 text-right tabular-nums whitespace-nowrap">{r.deltaFee !== null ? `${r.deltaFee > 0 ? '+' : ''}${formatCurrency(r.deltaFee)} (${r.deltaPct! > 0 ? '+' : ''}${num(r.deltaPct)} %)` : '-'}</td>
                      <td className="py-1 text-right tabular-nums">{r.rate !== null ? `${num(r.rate)} %` : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {comparison.toWin && self && (
              <div className="text-sm space-y-1 border-t pt-2" style={{ borderColor: 'var(--tblr-border)' }}>
                <h6 className="font-semibold">{t('rejection_to_win_title')}</h6>
                <p>{t('rejection_tech_gap', { gap: num(comparison.toWin.techGap), ours: num(nonPricePoints(self)) })}</p>
                {comparison.toWin.reachableByPrice
                  ? <p>{t('rejection_to_win_reachable', { points: num(comparison.toWin.neededPricePoints), fee: comparison.toWin.neededFee !== null ? formatCurrency(comparison.toWin.neededFee) : '-', pct: num(comparison.toWin.neededDiscountPct) })}</p>
                  : <p>{t('rejection_to_win_unreachable', { points: num(comparison.toWin.neededPricePoints), weight: num(comparison.weight) })}</p>}
              </div>
            )}
          </>
        )}
        <div className="flex flex-wrap gap-2">
          <button className="btn btn-primary" disabled={busy || !current || !comparison} onClick={save}><IconCheck size={16} />{t('rejection_save')}</button>
          {!tender && <button className="btn btn-secondary" disabled={busy} onClick={() => { setLetter(null); setWeight(''); }}>{t('rejection_other_letter')}</button>}
        </div>
        {!current && <p className="text-[0.6875rem]" style={MUTED}>{t('rejection_save_needs_tender')}</p>}
      </div>
      <Toast toast={toast} />
    </div>
  );
}
