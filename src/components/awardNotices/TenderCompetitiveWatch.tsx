import { FacetFields } from '../TenderAnalysis';
import type { Facets } from '../../../shared/tenderFacets';
import { ProjectCategorySelect } from '../ProjectCategorySelect';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { IconLock, IconUpload, IconX, IconCheck, IconEyeOff, IconEye, IconSparkles, IconCopy } from '@tabler/icons-react';
import { useTranslation } from 'react-i18next';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fetchJson } from '../../lib/api';
import { useUser } from '../../UserContext';
import { Toast } from '../ui/Toast';
import { RejectionLetterAnalysis, type RejectionTender } from '../RejectionLetterAnalysis';
import type { ParsedRejectionLetter } from '../../../shared/rejectionLetter';
import { useToastWithUndo } from '../../hooks/useToastWithUndo';

interface StatRow { key: string; label: string; count: number }
interface StatLink { buyer: string; winner: string; count: number }
interface AwardStats {
  profile?: { partners: StatRow[]; awards: Array<{id: string; title: string; date: string; buyer: string; category: string; department: string; tender?: string}> };
  totals: { notices: number; withGroup: number; averageOffers: number | null; smeShare: number | null; averageTechnicalWeight: number | null };
  coverage: number | null;
  byYear: StatRow[];
  topWinners: StatRow[];
  topBuyers: StatRow[];
  byCategory: StatRow[];
  byDepartment: StatRow[];
  byCity: StatRow[];
  betByRole: Record<string, StatRow[]>;
  links: StatLink[];
}
interface NoticeRow {
  project_facets?: Facets;
  procedure_type?: string;
  category: string; project_category?: string | null;
  id: string; title: string | null; notice_date: string | null; buyer_name: string | null;
  department: string | null; place_city: string | null; tenant_id: string | null;
}
interface GroupMember { name: string; role: string; isMandataire: boolean }
interface Preview {
  /** Courrier de non-retenue reconnu : lu à part, pas d'avis. */
  kind?: 'rejection_letter';
  letter?: ParsedRejectionLetter;
  notice: null | {
    idweb: string | null; title: string | null; noticeDate: string | null; offersReceived: number | null;
    buyer: { name: string | null }; winners: Array<{ name: string }>; groupMembers: GroupMember[]; warnings: string[];
  };
  existing: { id: string; visibility: string } | null;
}
interface NoticeDetail {
  notice: NoticeRow; visibility: string;
  winners: Array<{ id?: string; name: string }>;
  members: Array<{ name: string; role: string; is_mandataire: boolean }>;
  link: { status: string } | null;
  suggestions: Array<{ tender_id: string; title: string; client: string; score: number }>;
}

interface GroupCandidate { key: string; name: string; total: number; atBuyer: number; inDepartment: number; recent: number; score: number; contact: { id: string; name: string } | null }
interface GroupProposal {
  basis: { notices: number; noticesWithGroup: number; matchingBuyer: number; matchingDepartment: number };
  roles: Array<{ role: string; presence: number; suggested: boolean; candidates: GroupCandidate[] }>;
  pairs: Array<{ a: string; b: string; count: number }>;
}

type View = 'stats' | 'notices' | 'group' | 'import';

const ROLES = ['architecte', 'bet', 'structure', 'fluides', 'acoustique', 'economie', 'paysage', 'autre'];
const CARD = { background: 'var(--tblr-bg-surface)', borderColor: 'var(--tblr-border)' } as const;

/** Tableau de classement : libellé et nombre de marchés remportés. */
function RankingCard({ title, rows, choose }: { title: string; rows: StatRow[]; choose?: (row: StatRow) => void }) {
  const { t } = useTranslation();
  return (
    <div className="card p-4 border rounded-lg" style={CARD}>
      <h4 className="subheader mb-2">{title}</h4>
      {rows.length === 0 ? (
        <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('award_no_data')}</p>
      ) : (
        <ol className="space-y-1">
          {rows.slice(0, 10).map((row, i) => (
            <li key={row.key} className="flex items-center justify-between gap-2 text-sm">
              <span className="truncate"><span style={{ color: 'var(--tblr-muted)' }}>{i + 1}. </span>{choose ? <button className="text-blue-600 hover:underline" onClick={() => choose(row)}>{row.label}</button> : row.label}</span>
              <span className="font-semibold">{row.count}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Schéma deux colonnes : maîtres d'ouvrage à gauche, titulaires à droite, épaisseur = nombre de marchés. */
function BuyerWinnerSchema({ links }: { links: StatLink[] }) {
  const { t } = useTranslation();
  const top = links.slice(0, 14);
  const buyers = [...new Set(top.map(l => l.buyer))];
  const winners = [...new Set(top.map(l => l.winner))];
  if (!top.length) return <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('award_no_data')}</p>;
  const rowH = 26;
  const height = Math.max(buyers.length, winners.length) * rowH + 16;
  const max = Math.max(...top.map(l => l.count));
  const yOf = (list: string[], name: string) => list.indexOf(name) * rowH + rowH / 2 + 8;
  const trunc = (s: string) => (s.length > 34 ? `${s.slice(0, 33)}…` : s);
  return (
    <div className="overflow-x-auto">
      <svg width="100%" viewBox={`0 0 900 ${height}`} role="img" aria-label={t('award_schema_title')} style={{ minWidth: 640 }}>
        {top.map((l, i) => {
          const y1 = yOf(buyers, l.buyer);
          const y2 = yOf(winners, l.winner);
          return (
            <path key={i} d={`M300 ${y1} C 450 ${y1}, 450 ${y2}, 600 ${y2}`} fill="none"
              stroke="var(--tblr-primary)" strokeOpacity={0.45} strokeWidth={1 + (l.count / max) * 5}>
              <title>{`${l.buyer} → ${l.winner} : ${l.count}`}</title>
            </path>
          );
        })}
        {buyers.map(b => (
          <text key={b} x={292} y={yOf(buyers, b) + 4} textAnchor="end" fontSize={12} fill="var(--tblr-body-color)">{trunc(b)}</text>
        ))}
        {winners.map(w => (
          <text key={w} x={608} y={yOf(winners, w) + 4} textAnchor="start" fontSize={12} fill="var(--tblr-body-color)">{trunc(w)}</text>
        ))}
      </svg>
    </div>
  );
}

function StatsView() {
  const [search, setSearch] = useState('');
  const [winner, setWinner] = useState<StatRow | null>(null);
  const [facets, setFacets] = useState<Facets>({});
  const [category, setCategory] = useState('');
  const { t } = useTranslation();
  const { toast, showToast } = useToastWithUndo();
  const [stats, setStats] = useState<AwardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [department, setDepartment] = useState('');

  useEffect(() => {
    const qs = new URLSearchParams();
    if (winner) qs.set('winner', winner.key);
    qs.set('facets', JSON.stringify(facets));
    if (category) qs.set('category', category);
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    if (department.trim()) qs.set('department', department.trim());
    setLoading(true);
    let active = true;
    setStats(null);
    fetchJson<AwardStats>(`/api/award-notices/stats?${qs.toString()}`)
      .then(data => { if (active) setStats(data); })
      .catch((e: any) => showToast(e?.message || t('award_load_error'), 'error'))
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, department, category, facets, winner]);

  const roles = useMemo(() => Object.entries(stats?.betByRole || {}).filter(([, rows]) => rows.length > 0), [stats]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <ProjectCategorySelect value={category} onChange={setCategory} />
        <label className="text-sm">{t('award_filter_from')}
          <input type="date" className="tblr-input block mt-1" value={from} onChange={e => setFrom(e.target.value)} />
        </label>
        <label className="text-sm">{t('award_filter_to')}
          <input type="date" className="tblr-input block mt-1" value={to} onChange={e => setTo(e.target.value)} />
        </label>
        <label className="text-sm">{t('award_filter_department')}
          <input className="tblr-input block mt-1 w-28" value={department} onChange={e => setDepartment(e.target.value)} placeholder="54" />
        </label>
      </div>

      <FacetFields value={facets} change={setFacets} />
      {!winner && stats && <div className="text-sm"><label htmlFor="winner-search">{t('ta_search')}</label>
        <input id="winner-search" type="search" className="tblr-input mt-1 block w-full sm:max-w-sm" value={search}
          onChange={event => setSearch(event.target.value)} />
        {search.trim() && <div className="max-h-60 overflow-auto">
          {stats.topWinners.filter(r => r.label.toLowerCase().includes(search.trim().toLowerCase())).map(r =>
            <button type="button" className="block py-1 text-blue-600 hover:underline" key={r.key}
              onClick={() => { setWinner(r); setSearch(''); }}>{r.label} · {r.count}</button>)}
        </div>}
      </div>}
      {winner && <div className="card border p-4 rounded-lg space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold">{winner.label}</h3>
          <button className="btn btn-sm" onClick={() => setWinner(null)}>{t('ta_back')}</button>
        </div>
        {stats?.profile && <>
          <p className="text-xs text-muted">{t('ta_scope')}</p>
          <RankingCard title={t('ta_partners')} rows={stats.profile.partners} />
          <div className="max-h-80 overflow-y-auto divide-y">
            {stats.profile.awards.map(a => <div key={a.id} className="py-2 text-sm">
              <strong>{a.title}</strong>
              <p>{[a.date,a.buyer,a.department,t('award_cat_' + a.category)].filter(Boolean).join(' · ')}</p>
              {a.tender && <a className="text-blue-600 underline" href={`/tenders/${encodeURIComponent(a.tender)}`}>{t('ta_link')}</a>}
            </div>)}
          </div>
        </>}
      </div>}
      {loading && <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('award_loading')}</p>}
      {!loading && stats && stats.totals.notices === 0 && (
        <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('award_empty')}</p>
      )}

      {!loading && stats && stats.totals.notices > 0 && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              [t('award_kpi_notices'), String(stats.totals.notices)],
              [t('award_kpi_offers'), stats.totals.averageOffers == null ? '-' : stats.totals.averageOffers.toFixed(1)],
              [t('award_kpi_sme'), stats.totals.smeShare == null ? '-' : `${Math.round(stats.totals.smeShare * 100)} %`],
              [t('award_kpi_technical'), stats.totals.averageTechnicalWeight == null ? '-' : `${Math.round(stats.totals.averageTechnicalWeight)} %`],
            ].map(([label, value]) => (
              <div key={label} className="card p-4 border rounded-lg" style={CARD}>
                <div className="subheader">{label}</div>
                <div className="text-2xl font-bold">{value}</div>
              </div>
            ))}
          </div>

          <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>
            {t('award_coverage_note', { percent: stats.coverage == null ? 0 : Math.round(stats.coverage * 100) })}
          </p>

          <div className="card p-4 border rounded-lg" style={CARD}>
            <h4 className="subheader mb-2">{t('award_schema_title')}</h4>
            <BuyerWinnerSchema links={stats.links} />
          </div>

          <div className="card p-4 border rounded-lg" style={CARD}>
            <h4 className="subheader mb-2">{t('award_by_year')}</h4>
            <div style={{ height: 200 }}>
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={stats.byYear}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--tblr-border)" />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Bar dataKey="count" fill="var(--tblr-primary)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <RankingCard title={t('award_category')} rows={stats.byCategory.map(row => ({ ...row, label: t(`award_cat_${row.key}`) }))} />
            {!winner && <RankingCard title={t('award_top_winners')} rows={stats.topWinners} choose={setWinner} />}
            <RankingCard title={t('award_top_buyers')} rows={stats.topBuyers} />
            <RankingCard title={t('award_by_department')} rows={stats.byDepartment} />
            <RankingCard title={t('award_by_city')} rows={stats.byCity} />
          </div>

          <h3 className="font-semibold">{t('award_bet_title')}</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {roles.map(([role, rows]) => <RankingCard key={role} title={t(`award_role_${role}`)} rows={rows} />)}
          </div>
        </>
      )}
      <Toast toast={toast} />
    </div>
  );
}

function ImportView({ onImported }: { onImported: () => void }) {
  const { t } = useTranslation();
  const { toast, showToast } = useToastWithUndo();
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState('');
  const [link, setLink] = useState('');
  const [fromLink, setFromLink] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [busy, setBusy] = useState(false);
  const [tenders, setTenders] = useState<RejectionTender[] | null>(null);

  const send = async (path: 'preview' | 'import', viaLink = fromLink) => {
    const body = new FormData();
    if (file) body.append('file', file);
    else if (viaLink) body.append('url', link.trim());
    else body.append('text', text);
    if (path === 'import' && !viaLink) body.append('group_members', JSON.stringify(members));
    // Multipart : fetch direct, l'intercepteur ajoute le jeton et le cabinet, sans forcer le type JSON.
    const res = await fetch(`/api/award-notices/${path}`, { method: 'POST', body });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error || t('award_load_error'));
    return data;
  };

  const analyse = async (viaLink = false) => {
    setBusy(true);
    try {
      setFromLink(viaLink);
      const data: Preview = await send('preview', viaLink);
      setPreview(data);
      setMembers(data.notice?.groupMembers || []);
      if (data.kind === 'rejection_letter' && tenders === null) {
        fetchJson<RejectionTender[]>('/api/tenders').then(list => setTenders((list || []).filter((x: any) => !x.archived))).catch(() => setTenders([]));
      }
    } catch (e: any) { showToast(e?.message || t('award_load_error'), 'error'); }
    finally { setBusy(false); }
  };

  const save = async () => {
    setBusy(true);
    try {
      await send('import');
      showToast(t('award_imported'), 'success');
      setPreview(null); setFile(null); setText(''); setLink(''); setFromLink(false); setMembers([]);
      onImported();
    } catch (e: any) { showToast(e?.message || t('award_load_error'), 'error'); }
    finally { setBusy(false); }
  };

  const setMember = (i: number, patch: Partial<GroupMember>) =>
    setMembers(prev => prev.map((m, idx) => (idx === i ? { ...m, ...patch } : patch.isMandataire ? { ...m, isMandataire: false } : m)));

  return (
    <div className="space-y-4">
      <div className="card p-4 border rounded-lg space-y-3" style={CARD}>
        <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('award_import_help')}</p>
        <label className="btn btn-secondary inline-flex items-center gap-2 cursor-pointer">
          <IconUpload size={16} />{file ? file.name : t('award_choose_file')}
          <input type="file" accept=".pdf,.txt" className="hidden" onChange={e => { setFile(e.target.files?.[0] ?? null); setPreview(null); setFromLink(false); }} />
        </label>
        <textarea className="tblr-input w-full" rows={4} value={text} placeholder={t('award_paste_text')}
          onChange={e => { setText(e.target.value); setPreview(null); }} disabled={!!file} />
        <button className="btn btn-primary" disabled={busy || (!file && text.trim().length < 50)} onClick={() => analyse(false)}>{t('award_analyse')}</button>
      </div>

      <div className="card p-4 border rounded-lg space-y-3" style={CARD}>
        <label className="subheader" htmlFor="award-boamp-link">{t('award_link_label')}</label>
        <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('award_link_help')}</p>
        <div className="flex flex-wrap gap-2">
          <input id="award-boamp-link" className="tblr-input flex-1 min-w-[16rem]" value={link} placeholder={t('award_link_placeholder')}
            onChange={e => { setLink(e.target.value); setPreview(null); }} />
          <button className="btn btn-primary" disabled={busy || link.trim().length < 5} onClick={() => analyse(true)}>{t('award_link_analyse')}</button>
        </div>
      </div>

      <HistoryImport onImported={onImported} />

      {preview?.kind === 'rejection_letter' && preview.letter && (
        <div className="space-y-3">
          <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('rejection_detected')}</p>
          <RejectionLetterAnalysis initialLetter={preview.letter} tenders={tenders ?? []} />
        </div>
      )}
      {preview && preview.notice && (
        <div className="card p-4 border rounded-lg space-y-3" style={CARD}>
          <h4 className="font-semibold">{preview.notice.title || t('award_untitled')}</h4>
          <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>
            {preview.notice.buyer.name} · {preview.notice.noticeDate} · {t('award_offers_count', { count: preview.notice.offersReceived ?? 0 })}
          </p>
          <p className="text-sm"><strong>{t('award_winner')} :</strong> {preview.notice.winners.map(w => w.name).join(', ') || '-'}</p>
          {preview.existing && (
            <p className="text-sm" style={{ color: 'var(--tblr-warning)' }}>{t('award_already_known')}</p>
          )}
          {preview.notice.warnings.map(w => <p key={w} className="text-sm" style={{ color: 'var(--tblr-warning)' }}>{w}</p>)}

          <h5 className="subheader">{t('award_group_title')}</h5>
          {members.length === 0 && <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('award_group_none')}</p>}
          {fromLink && members.length > 0 && <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('award_link_group_note')}</p>}
          {fromLink && (
            <ul className="space-y-1 text-sm">
              {members.map((m, i) => <li key={`${m.name}-${i}`}>{m.name} · {t(`award_role_${m.role}`)}{m.isMandataire ? ` · ${t('award_mandataire')}` : ''}</li>)}
            </ul>
          )}
          <ul className="space-y-2" hidden={fromLink}>
            {members.map((m, i) => (
              <li key={`${m.name}-${i}`} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="flex-1 min-w-[12rem]">{m.name}</span>
                <select className="tblr-input" value={m.role} onChange={e => setMember(i, { role: e.target.value })}>
                  {ROLES.map(r => <option key={r} value={r}>{t(`award_role_${r}`)}</option>)}
                </select>
                <label className="flex items-center gap-1">
                  <input type="checkbox" checked={m.isMandataire} onChange={e => setMember(i, { isMandataire: e.target.checked })} />
                  {t('award_mandataire')}
                </label>
                <button className="btn btn-ghost" aria-label={t('award_remove_member')} onClick={() => setMembers(prev => prev.filter((_, idx) => idx !== i))}><IconX size={14} /></button>
              </li>
            ))}
          </ul>
          <button className="btn btn-primary" disabled={busy} onClick={save}><IconCheck size={16} />{t('award_save')}</button>
        </div>
      )}
      <Toast toast={toast} />
    </div>
  );
}

interface HistoryProgress { total: number; done: number; created: number; existing: number; skipped: number }

/** Reprise de l'historique du BOAMP, une année à la fois, page après page jusqu'à la fin ou l'arrêt demandé. */
function HistoryImport({ onImported }: { onImported: () => void }) {
  const { t } = useTranslation();
  const { toast, showToast } = useToastWithUndo();
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [department, setDepartment] = useState('');
  const [source, setSource] = useState<'boamp' | 'ted'>('boamp');
  const [country, setCountry] = useState('');
  const [found, setFound] = useState<number | null>(null);
  const [progress, setProgress] = useState<HistoryProgress | null>(null);
  const [running, setRunning] = useState(false);
  const stopRef = useRef(false);

  const payload = () => {
    const today = new Date().toISOString().slice(0, 10);
    const end = `${year}-12-31`;
    return { from: `${year}-01-01`, to: end > today ? today : end, department: source === 'boamp' ? department.trim() || undefined : undefined, ...(source === 'ted' ? { source, country: country.trim().toUpperCase() } : {}) };
  };
  const call = (extra: Record<string, unknown>) => fetchJson<any>('/api/award-notices/history', { method: 'POST', body: JSON.stringify({ ...payload(), ...extra }) });

  const count = async () => {
    setRunning(true);
    try { setFound((await call({ dry_run: true })).total); }
    catch (e: any) { showToast(e?.message || t('award_load_error'), 'error'); }
    finally { setRunning(false); }
  };

  const run = async () => {
    stopRef.current = false;
    setRunning(true);
    const total: HistoryProgress = { total: 0, done: 0, created: 0, existing: 0, skipped: 0 };
    try {
      let offset = 0;
      for (;;) {
        const page = await call({ offset });
        total.total = page.total;
        total.created += page.created;
        total.existing += page.existing;
        total.skipped += page.skipped.length;
        total.done = offset + page.created + page.existing + page.skipped.length;
        setProgress({ ...total });
        if (page.done || stopRef.current) break;
        offset = page.next_offset;
      }
      if (!stopRef.current) showToast(t('award_history_done', { created: total.created, skipped: total.skipped }), 'success');
      onImported();
    } catch (e: any) { showToast(e?.message || t('award_load_error'), 'error'); }
    finally { setRunning(false); }
  };

  const years = Array.from({ length: thisYear - 2014 }, (_, i) => thisYear - i);
  return (
    <div className="card p-4 border rounded-lg space-y-3" style={CARD}>
      <h5 className="subheader">{t('award_history_title')}</h5>
      <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('award_history_help')}</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">{t('award_history_source')}
          <select className="tblr-input block" value={source} disabled={running} onChange={e => { setSource(e.target.value as 'boamp' | 'ted'); setFound(null); }}>
            <option value="boamp">{t('award_history_source_boamp')}</option>
            <option value="ted">{t('award_history_source_ted')}</option>
          </select>
        </label>
        <label className="text-sm">{t('award_history_year')}
          <select className="tblr-input block" value={year} disabled={running} onChange={e => { setYear(Number(e.target.value)); setFound(null); }}>
            {years.map(y => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        {source === 'boamp' ? (
          <label className="text-sm">{t('award_history_department')}
            <input className="tblr-input block w-56" value={department} disabled={running} placeholder="54, 57, 67, 68" onChange={e => { setDepartment(e.target.value); setFound(null); }} />
          </label>
        ) : (
          <label className="text-sm">{t('award_history_country')}
            <input className="tblr-input block w-28" value={country} disabled={running} maxLength={3} placeholder="DEU" onChange={e => { setCountry(e.target.value); setFound(null); }} />
          </label>
        )}
        <button className="btn btn-secondary" disabled={running || (source === 'ted' && country.trim().length !== 3)} onClick={count}>{t('award_history_count')}</button>
        <button className="btn btn-primary" disabled={running || (source === 'ted' && country.trim().length !== 3)} onClick={run}>{t('award_history_run')}</button>
        {running && progress && <button className="btn btn-ghost" onClick={() => { stopRef.current = true; }}>{t('award_history_stop')}</button>}
      </div>
      {found !== null && <p className="text-sm">{t('award_history_found', { count: found })}</p>}
      {progress && <p className="text-sm" role="status">{t('award_history_progress', { ...progress })}</p>}
      <Toast toast={toast} />
    </div>
  );
}

function NoticeDetailPanel({ id, row, onClose, onChanged }: { id: string; row: NoticeRow; onClose: () => void; onChanged: () => void }) {
  const { t } = useTranslation();
  const { toast, showToast } = useToastWithUndo();
  const [detail, setDetail] = useState<NoticeDetail | null>(null);

  const load = useCallback(() => {
    fetchJson<NoticeDetail>(`/api/award-notices/${id}`).then(setDetail).catch((e: any) => showToast(e?.message || t('award_load_error'), 'error'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const addCompetitors = async (tenderId: string) => {
    try {
      await fetchJson(`/api/award-notices/${id}/competitors`, { method: 'POST', body: JSON.stringify({ tender_id: tenderId }) });
      showToast(t('award_competitors_added'), 'success');
      load(); onChanged();
    } catch (e: any) { showToast(e?.message || t('award_load_error'), 'error'); }
  };

  const setStatus = async (status: 'nouveau' | 'ignore') => {
    try {
      await fetchJson(`/api/award-notices/${id}/status`, { method: 'PUT', body: JSON.stringify({ status }) });
      load(); onChanged();
    } catch (e: any) { showToast(e?.message || t('award_load_error'), 'error'); }
  };

  if (!detail) return <div className="card p-4 border rounded-lg" style={CARD}>{t('award_loading')}<Toast toast={toast} /></div>;
  const ignored = detail.link?.status === 'ignore';
  return (
    <div className="card p-4 border rounded-lg space-y-3" style={CARD}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h4 className="font-semibold">{detail.notice.title}</h4>
          <FacetFields value={row.project_facets || {}} row={row} endpoint={`/api/award-notices/${id}/category`} change={onChanged} />
          <ProjectCategorySelect endpoint={`/api/award-notices/${id}/category`} title={row.title}
            value={row.project_category} onChange={onChanged} />
          <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{detail.notice.buyer_name} · {detail.notice.notice_date}</p>
        </div>
        <button className="btn btn-ghost" onClick={onClose} aria-label={t('award_close')}><IconX size={16} /></button>
      </div>
      <p className="text-sm"><strong>{t('award_winner')} :</strong> {detail.winners.map(w => w.name).join(', ')}</p>
      {detail.members.length > 0 && (
        <ul className="text-sm space-y-1">
          {detail.members.map(m => (
            <li key={`${m.name}-${m.role}`}>{m.name} <span style={{ color: 'var(--tblr-muted)' }}>({t(`award_role_${m.role}`)}{m.is_mandataire ? `, ${t('award_mandataire')}` : ''})</span></li>
          ))}
        </ul>
      )}
      <h5 className="subheader">{t('award_suggestions')}</h5>
      {detail.suggestions.length === 0 && <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('award_no_suggestion')}</p>}
      <ul className="space-y-2">
        {detail.suggestions.map(s => (
          <li key={s.tender_id} className="flex items-center justify-between gap-2 text-sm">
            <span className="truncate">{s.title} <span style={{ color: 'var(--tblr-muted)' }}>({s.client}, {s.score})</span></span>
            <button className="btn btn-secondary" onClick={() => addCompetitors(s.tender_id)}>{t('award_add_competitors')}</button>
          </li>
        ))}
      </ul>
      <button className="btn btn-ghost" onClick={() => setStatus(ignored ? 'nouveau' : 'ignore')}>
        {ignored ? <IconEye size={16} /> : <IconEyeOff size={16} />}{ignored ? t('award_restore') : t('award_ignore')}
      </button>
      <Toast toast={toast} />
    </div>
  );
}

function NoticesView({ refreshKey, onChanged }: { refreshKey: number; onChanged: () => void }) {
  const { t } = useTranslation();
  const { toast, showToast } = useToastWithUndo();
  const [facets, setFacets] = useState<Facets>({});
  const [category, setCategory] = useState('');
  const [rows, setRows] = useState<NoticeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    let active = true;
    fetchJson<NoticeRow[]>(`/api/award-notices?limit=1000&facets=${encodeURIComponent(JSON.stringify(facets))}${category ? '&category=' + category : ''}`)
      .then(data => { if (active) setRows(data); })
      .catch((e: any) => showToast(e?.message || t('award_load_error'), 'error'))
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey, category, facets]);

  const selectedRow = rows.find(row => row.id === selected);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <div className="card border rounded-lg overflow-x-auto" style={CARD}>
        <div className="px-3"><FacetFields value={facets} change={next => { setSelected(null); setFacets(next); }} /></div>
        <div className="p-3"><ProjectCategorySelect value={category} onChange={next => { setSelected(null); setCategory(next); }} /></div>
        {loading ? <p className="p-4 text-sm">{t('award_loading')}</p> : rows.length === 0 ? (
          <p className="p-4 text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('award_empty')}</p>
        ) : (
          <table className="min-w-full text-sm">
            <thead>
              <tr className="text-left">
                <th className="px-3 py-2 subheader">{t('award_col_date')}</th>
                <th className="px-3 py-2 subheader">{t('award_col_buyer')}</th>
                <th className="px-3 py-2 subheader">{t('award_col_title')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.id} className="cursor-pointer" style={selected === r.id ? { background: 'var(--tblr-primary-lt)' } : undefined} onClick={() => setSelected(r.id)}>
                  <td className="px-3 py-2 whitespace-nowrap">{r.notice_date}</td>
                  <td className="px-3 py-2">{r.buyer_name}</td>
                  <td className="px-3 py-2">{r.title}<span className="block text-xs text-muted">{t(`award_cat_${r.category}`)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {selectedRow && <NoticeDetailPanel key={selectedRow.id} row={selectedRow} id={selectedRow.id} onClose={() => setSelected(null)} onChanged={onChanged} />}
      <Toast toast={toast} />
    </div>
  );
}

/**
 * Composition de groupement proposée à partir de l'historique des avis : pour chaque
 * spécialité, les bureaux d'études les plus souvent retenus, avec le poids du maître
 * d'ouvrage et du département visés. Une aide à la décision, calculée sans IA.
 */
function GroupProposalView() {
  const { t } = useTranslation();
  const { toast, showToast } = useToastWithUndo();
  const [buyer, setBuyer] = useState('');
  const [department, setDepartment] = useState('');
  const [proposal, setProposal] = useState<GroupProposal | null>(null);
  const [loading, setLoading] = useState(true);
  const [argument, setArgument] = useState('');
  const [writing, setWriting] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      const qs = new URLSearchParams();
      if (buyer.trim()) qs.set('buyer', buyer.trim());
      if (department.trim()) qs.set('department', department.trim());
      setLoading(true);
      fetchJson<GroupProposal>(`/api/award-notices/group-proposal?${qs.toString()}`)
        .then(setProposal)
        .catch((e: any) => showToast(e?.message || t('award_load_error'), 'error'))
        .finally(() => setLoading(false));
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [buyer, department]);

  // Geste explicite : l'argumentaire consomme des crédits IA, il n'est jamais lancé seul.
  const writeArgument = async () => {
    setWriting(true);
    try {
      const data = await fetchJson<{ text: string }>('/api/award-notices/group-proposal/argument', {
        method: 'POST',
        body: JSON.stringify({ buyer: buyer.trim() || undefined, department: department.trim() || undefined }),
      });
      setArgument(data.text);
    } catch (e: any) { showToast(e?.message || t('award_load_error'), 'error'); }
    finally { setWriting(false); }
  };

  const copyArgument = async () => {
    try { await navigator.clipboard.writeText(argument); showToast(t('award_argument_copied'), 'success'); }
    catch { showToast(t('award_load_error'), 'error'); }
  };

  // Un nouveau critère rend l'argumentaire affiché obsolète : on l'efface plutôt que de le laisser mentir.
  useEffect(() => { setArgument(''); }, [buyer, department]);

  return (
    <div className="space-y-4">
      <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('award_group_intro')}</p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm">{t('award_group_buyer')}
          <input className="tblr-input block mt-1 w-72" value={buyer} onChange={e => setBuyer(e.target.value)} placeholder={t('award_group_buyer_placeholder')} />
        </label>
        <label className="text-sm">{t('award_filter_department')}
          <input className="tblr-input block mt-1 w-28" value={department} onChange={e => setDepartment(e.target.value)} placeholder="54" />
        </label>
      </div>

      {loading && <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('award_loading')}</p>}
      {!loading && proposal && proposal.basis.noticesWithGroup === 0 && (
        <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('award_group_no_history')}</p>
      )}
      {!loading && proposal && proposal.basis.noticesWithGroup > 0 && (
        <>
          <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>
            {t('award_group_basis', { groups: proposal.basis.noticesWithGroup, notices: proposal.basis.notices, buyer: proposal.basis.matchingBuyer, department: proposal.basis.matchingDepartment })}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {proposal.roles.map(r => (
              <div key={r.role} className="card p-4 border rounded-lg" style={CARD}>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <h4 className="subheader">{t(`award_role_${r.role}`)}</h4>
                  <span className="text-xs" style={{ color: r.suggested ? 'var(--tblr-success)' : 'var(--tblr-muted)' }}>
                    {r.suggested ? t('award_group_suggested', { percent: Math.round(r.presence * 100) }) : t('award_group_optional', { percent: Math.round(r.presence * 100) })}
                  </span>
                </div>
                {r.candidates.length === 0 ? (
                  <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('award_no_data')}</p>
                ) : (
                  <ol className="space-y-2">
                    {r.candidates.map((c, i) => (
                      <li key={c.key} className="text-sm">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium truncate"><span style={{ color: 'var(--tblr-muted)' }}>{i + 1}. </span>{c.name}</span>
                          <span className="font-semibold">{c.total}</span>
                        </div>
                        <div className="text-xs" style={{ color: 'var(--tblr-muted)' }}>
                          {t('award_group_reasons', { buyer: c.atBuyer, department: c.inDepartment, recent: c.recent })}
                          {' · '}
                          {c.contact ? t('award_group_in_contacts', { name: c.contact.name }) : t('award_group_not_in_contacts')}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            ))}
          </div>
          <div className="card p-4 border rounded-lg space-y-3" style={CARD}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="subheader">{t('award_argument_title')}</h4>
              <button className="btn btn-secondary inline-flex items-center gap-2" disabled={writing} onClick={writeArgument}>
                <IconSparkles size={16} />{writing ? t('award_argument_writing') : argument ? t('award_argument_rewrite') : t('award_argument_write')}
              </button>
            </div>
            <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('award_argument_cost_note')}</p>
            {argument && (
              <>
                <p className="text-sm whitespace-pre-line">{argument}</p>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('award_argument_review_note')}</span>
                  <button className="btn btn-ghost inline-flex items-center gap-1" onClick={copyArgument}><IconCopy size={14} />{t('award_argument_copy')}</button>
                </div>
              </>
            )}
          </div>
          {proposal.pairs.length > 0 && (
            <div className="card p-4 border rounded-lg" style={CARD}>
              <h4 className="subheader mb-2">{t('award_group_pairs')}</h4>
              <ul className="space-y-1 text-sm">
                {proposal.pairs.map(p => (
                  <li key={`${p.a}|${p.b}`} className="flex justify-between gap-2"><span>{p.a} + {p.b}</span><span className="font-semibold">{p.count}</span></li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      <Toast toast={toast} />
    </div>
  );
}

/**
 * Veille concurrentielle par les avis de résultats : statistiques pluriannuelles,
 * liste des avis et import d'un avis. Réservée au plan Enterprise (le serveur
 * refuse aussi les autres plans).
 */
export function TenderCompetitiveWatch() {
  const { t } = useTranslation();
  const { tenantPlan } = useUser();
  const [view, setView] = useState<View>('stats');
  const [refreshKey, setRefreshKey] = useState(0);

  if (tenantPlan !== 'enterprise') {
    return (
      <div className="card p-6 border rounded-lg flex items-center gap-3" style={CARD}>
        <IconLock size={20} style={{ color: 'var(--tblr-muted)' }} />
        <p className="text-sm">{t('award_enterprise_only')}</p>
      </div>
    );
  }

  const tabs: Array<[View, string]> = [['stats', t('award_view_stats')], ['notices', t('award_view_notices')], ['group', t('award_view_group')], ['import', t('award_view_import')]];
  return (
    <div className="space-y-4">
      <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('award_subtitle')}</p>
      <div className="inline-flex gap-1 p-1 rounded-lg" style={{ background: 'var(--tblr-bg-surface-secondary)' }}>
        {tabs.map(([key, label]) => (
          <button key={key} onClick={() => setView(key)} className="px-4 py-2 text-sm font-medium rounded-md"
            style={view === key ? { background: 'var(--tblr-bg-surface)', color: 'var(--tblr-body-color)' } : { color: 'var(--tblr-muted)' }}>
            {label}
          </button>
        ))}
      </div>
      {view === 'stats' && <StatsView key={refreshKey} />}
      {view === 'notices' && <NoticesView refreshKey={refreshKey} onChanged={() => setRefreshKey(k => k + 1)} />}
      {view === 'group' && <GroupProposalView />}
      {view === 'import' && <ImportView onImported={() => { setRefreshKey(k => k + 1); setView('notices'); }} />}
    </div>
  );
}
