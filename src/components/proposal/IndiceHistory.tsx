// Historique des indices d'une proposition ou de son étude de faisabilité : liste des indices quittés (copie
// complète prise par le serveur à chaque changement), ouverture en lecture seule, réexport du PDF de l'étude
// et « Restaurer cet indice », qui crée un NOUVEL indice sans effacer l'actuel.
// Routes : server/routes/proposalRevisions.ts. Résumé et indice suivant : src/lib/proposalRevisions.ts.
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconFileTypePdf, IconHistory, IconLoader2, IconRestore, IconX } from '@tabler/icons-react';
import { apiFetch } from '../../lib/api';
import { useSettings } from '../../hooks/useSettings';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import type { RevisionChange, RevisionKind } from '../../lib/proposalRevisions';
import type { FeasibilitySection } from '../../lib/feasibilityBlocks';

interface RevisionRow {
  id: string;
  kind: RevisionKind;
  indice: string;
  issued_at: string | null;
  summary: RevisionChange[];
  reason: 'changement_indice' | 'restauration';
  note: string | null;
  created_at: string;
}

interface RevisionDetail extends RevisionRow {
  snapshot: any;
}

interface IndiceHistoryProps {
  proposalId: string;
  kind: RevisionKind;
  currentIndice: string;
  /** Proposition pour l'en-tête du PDF de l'étude (référence, client, adresse...). */
  proposal: Record<string, any>;
  /** Appelé une fois l'indice restauré (le nouvel indice est rendu) : l'écran relit ses données. */
  onRestored: (newIndice: string) => void;
}

const box = { border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface)', color: 'var(--tblr-text)' } as const;

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function IndiceHistory({ proposalId, kind, currentIndice, proposal, onRestored }: IndiceHistoryProps) {
  const { t } = useTranslation();
  const { settings } = useSettings();
  const { confirm, dialog } = useConfirmDialog();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [available, setAvailable] = useState(true);
  const [rows, setRows] = useState<RevisionRow[]>([]);
  const [selected, setSelected] = useState<RevisionDetail | null>(null);
  const [busy, setBusy] = useState<'open' | 'pdf' | 'restore' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const res = await apiFetch<{ available: boolean; revisions: RevisionRow[] }>(`/api/proposals/${proposalId}/revisions?kind=${kind}`);
      setAvailable(res.available !== false);
      setRows(res.revisions ?? []);
    } catch (err: any) {
      setLoadFailed(true);
      setError(err?.message || (t('indice_history_error') as string));
    } finally {
      setLoading(false);
    }
  }, [proposalId, kind, t]);

  useEffect(() => {
    if (open) { setError(null); setSelected(null); void load(); }
  }, [open, load]);

  const openRevision = async (row: RevisionRow) => {
    setBusy('open');
    setError(null);
    try {
      setSelected(await apiFetch<RevisionDetail>(`/api/proposals/${proposalId}/revisions/${row.id}`));
    } catch (err: any) {
      setError(err?.message || (t('indice_history_error') as string));
    } finally {
      setBusy(null);
    }
  };

  const saveNote = async (note: string) => {
    if (!selected || note === (selected.note ?? '')) return;
    try {
      await apiFetch(`/api/proposals/${proposalId}/revisions/${selected.id}`, { method: 'PUT', body: JSON.stringify({ note }) });
      setSelected({ ...selected, note: note || null });
      setRows(list => list.map(r => (r.id === selected.id ? { ...r, note: note || null } : r)));
    } catch (err: any) {
      setError(err?.message || (t('indice_history_error') as string));
    }
  };

  const exportPdf = async () => {
    if (!selected || kind !== 'faisabilite') return;
    setBusy('pdf');
    setError(null);
    try {
      const { exportFeasibilityPdf } = await import('../../lib/feasibilityExport');
      const sections = (selected.snapshot?.sections ?? []) as FeasibilitySection[];
      await exportFeasibilityPdf(
        { ...proposal, feasibility_indice: selected.indice, feasibility_issue_date: selected.issued_at ?? undefined } as any,
        sections, (settings || {}) as any,
        { indice: selected.indice, issueDate: selected.issued_at?.slice(0, 10) },
      );
    } catch (err: any) {
      setError(err?.message || (t('indice_history_error') as string));
    } finally {
      setBusy(null);
    }
  };

  const restore = async () => {
    if (!selected) return;
    const ok = await confirm({
      title: t('indice_history_restore_title', { indice: selected.indice }) as string,
      message: t('indice_history_restore_message', { current: currentIndice, indice: selected.indice }) as string,
      confirmLabel: t('indice_history_restore') as string,
      cancelLabel: t('feas_cancel') as string,
      tone: 'primary',
    });
    if (!ok) return;
    setBusy('restore');
    setError(null);
    try {
      const res = await apiFetch<{ restored: boolean; indice: string }>(`/api/proposals/${proposalId}/revisions/${selected.id}/restore`, { method: 'POST' });
      setOpen(false);
      onRestored(res.indice);
    } catch (err: any) {
      setError(err?.message || (t('indice_history_error') as string));
      void load();
    } finally {
      setBusy(null);
    }
  };

  const sections = (selected?.snapshot?.sections ?? []) as FeasibilitySection[];
  const proposalSnapshot = selected?.snapshot?.proposal as Record<string, any> | undefined;
  const FIELDS: ReadonlyArray<readonly [string, string]> = [
    ['title', 'Intitulé'], ['reference', 'Référence'], ['amount', 'Honoraires nets HT'], ['vat_rate', 'TVA (%)'],
    ['mission_scope', 'Périmètre'], ['adresse_terrain', 'Adresse du terrain'], ['construction_cost', 'Montant des travaux'],
  ];

  return (
    <>
      <button type="button" onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 text-xs font-bold uppercase px-3 py-1.5 rounded-lg"
        style={{ background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' }}>
        <IconHistory size={14} /> {t('indice_history_button')}
      </button>
      {open && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-3" style={{ background: 'rgba(0,0,0,0.4)' }} role="dialog" aria-modal="true" aria-label={t('indice_history_title') as string}>
          <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-lg" style={box}>
            <div className="flex items-center justify-between gap-2 px-4 py-3" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
              <h3 className="text-sm font-bold">{t('indice_history_title')} <span style={{ color: 'var(--tblr-muted)' }}>({t('indice_history_current', { indice: currentIndice })})</span></h3>
              <button type="button" onClick={() => setOpen(false)} aria-label={t('feas_cancel') as string}><IconX size={18} /></button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-3 text-sm">
              {error && <div className="p-2.5 rounded-lg text-sm" style={{ background: 'var(--tblr-danger-lt)', color: 'var(--tblr-danger)' }} role="alert">{error}</div>}
              {loading && <div className="flex items-center gap-2" style={{ color: 'var(--tblr-muted)' }}><IconLoader2 size={16} className="animate-spin" /> {t('indice_history_loading')}</div>}
              {loadFailed && <button type="button" onClick={() => void load()} className="text-xs font-bold underline">{t('indice_history_retry')}</button>}
              {!loading && !loadFailed && !available && <p style={{ color: 'var(--tblr-muted)' }}>{t('indice_history_unavailable')}</p>}
              {!loading && !loadFailed && available && rows.length === 0 && <p style={{ color: 'var(--tblr-muted)' }}>{t('indice_history_empty')}</p>}

              {!selected && rows.map(row => (
                <button key={row.id} type="button" onClick={() => void openRevision(row)} disabled={busy === 'open'}
                  className="w-full text-left p-3 rounded-lg disabled:opacity-60" style={box}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">{t('indice_history_row', { indice: row.indice })}</span>
                    <span className="text-xs" style={{ color: 'var(--tblr-muted)' }}>
                      {formatDate(row.created_at)}{row.reason === 'restauration' ? ` · ${t('indice_history_before_restore')}` : ''}
                    </span>
                  </div>
                  <p className="text-xs mt-1" style={{ color: 'var(--tblr-muted)' }}>
                    {row.summary?.length ? row.summary.slice(0, 3).map(c => c.label).join(', ') + (row.summary.length > 3 ? '…' : '') : t('indice_history_no_diff')}
                  </p>
                  {row.note && <p className="text-xs mt-1 italic">{row.note}</p>}
                </button>
              ))}

              {selected && (
                <div className="space-y-3">
                  <button type="button" onClick={() => setSelected(null)} className="text-xs font-bold underline">{t('indice_history_back')}</button>
                  <h4 className="font-bold">{t('indice_history_row', { indice: selected.indice })} <span className="font-normal text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('indice_history_readonly')}</span></h4>
                  <label className="block text-xs" style={{ color: 'var(--tblr-muted)' }}>
                    {t('indice_history_note')}
                    <input type="text" defaultValue={selected.note ?? ''} maxLength={500} onBlur={e => void saveNote(e.target.value.trim())}
                      className="mt-1 w-full px-2 py-1.5 rounded-lg text-sm" style={box} />
                  </label>
                  {selected.summary?.length > 0 && (
                    <table className="w-full text-xs" style={{ borderCollapse: 'collapse' }}>
                      <thead><tr style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                        <th className="text-left py-1">{t('indice_history_field')}</th><th className="text-left py-1">{t('indice_history_before')}</th><th className="text-left py-1">{t('indice_history_after')}</th>
                      </tr></thead>
                      <tbody>{selected.summary.map((c, i) => (
                        <tr key={i} style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                          <td className="py-1 pr-2 font-bold">{c.label}</td><td className="py-1 pr-2">{c.before || '—'}</td><td className="py-1">{c.after || '—'}</td>
                        </tr>
                      ))}</tbody>
                    </table>
                  )}
                  {kind === 'faisabilite' && sections.map(s => (
                    <div key={s.id} className="p-3 rounded-lg" style={box}>
                      <p className="font-bold text-xs uppercase">{s.title}</p>
                      <p className="text-sm whitespace-pre-wrap mt-1">{s.content || t('indice_history_empty_section')}</p>
                    </div>
                  ))}
                  {kind === 'proposition' && proposalSnapshot && (
                    <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs">
                      {FIELDS
                        .filter(([key]) => proposalSnapshot[key] !== undefined && proposalSnapshot[key] !== null && proposalSnapshot[key] !== '')
                        .map(([key, label]) => (<div key={key} className="flex gap-2"><dt style={{ color: 'var(--tblr-muted)' }}>{label}</dt><dd className="font-bold">{String(proposalSnapshot[key])}</dd></div>))}
                    </dl>
                  )}
                  <div className="flex flex-wrap justify-end gap-2 pt-2">
                    {kind === 'faisabilite' && (
                      <button type="button" onClick={() => void exportPdf()} disabled={busy !== null || sections.length === 0}
                        className="flex items-center gap-1.5 text-xs font-bold uppercase px-3 py-1.5 rounded-lg disabled:opacity-50" style={box}>
                        {busy === 'pdf' ? <IconLoader2 size={14} className="animate-spin" /> : <IconFileTypePdf size={14} />} {t('indice_history_export')}
                      </button>
                    )}
                    <button type="button" onClick={() => void restore()} disabled={busy !== null}
                      className="flex items-center gap-1.5 text-xs font-bold uppercase px-3 py-1.5 rounded-lg disabled:opacity-60"
                      style={{ background: 'var(--tblr-primary)', color: '#fff' }}>
                      {busy === 'restore' ? <IconLoader2 size={14} className="animate-spin" /> : <IconRestore size={14} />} {t('indice_history_restore')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
      {dialog}
    </>
  );
}
