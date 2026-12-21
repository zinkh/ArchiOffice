// Facture annulée : bandeau (date, origine, motif), rectification proposée
// (avoir, facture rectificative) et historique des statuts. Utilisé par les
// notes d'honoraires (fiche affaire) et la page Factures.
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconAlertTriangle, IconHistory, IconReceiptRefund, IconFileInvoice } from '@tabler/icons-react';
import {
  createAvoir, createRectificative, fetchInvoiceHistory, sourceLabel,
  type InvoiceHistory,
} from '../../lib/invoiceCancellationApi';
import { statusLabel } from '../../lib/statusLabel';

export interface CancellableInvoice {
  id: string;
  invoice_number?: string | null;
  status: string;
  invoice_type?: string | null;
  cancelled_at?: string | null;
  cancelled_source?: string | null;
  cancellation_reason?: string | null;
}

interface Props {
  invoice: CancellableInvoice;
  canWrite: boolean;
  /** Après la création d'un avoir ou d'une rectificative : recharger les listes. */
  onChanged?: (createdInvoiceId: string) => void;
  onOpenInvoice?: (invoiceId: string) => void;
  onNotify?: (message: string, tone?: 'success' | 'error') => void;
  /** Montrer le lien « Historique » même sur une facture non annulée. */
  showHistoryToggle?: boolean;
}

const fmtDate = (value: string | null | undefined) => {
  if (!value) return '';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('fr-FR');
};

export function InvoiceCancellationPanel({ invoice, canWrite, onChanged, onOpenInvoice, onNotify, showHistoryToggle }: Props) {
  const { t } = useTranslation();
  const [history, setHistory] = useState<InvoiceHistory | null>(null);
  const [historyError, setHistoryError] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [busy, setBusy] = useState<'avoir' | 'rectificative' | null>(null);
  const cancelled = invoice.status === 'Cancelled';

  const loadHistory = useCallback(async () => {
    setHistoryError(false);
    try {
      setHistory(await fetchInvoiceHistory(invoice.id));
    } catch {
      setHistoryError(true);
    }
  }, [invoice.id]);

  // Une facture annulée charge sa chaîne d'emblée : c'est elle qui dit si un
  // avoir ou une rectificative existe déjà (et masque alors le bouton).
  useEffect(() => {
    if (cancelled || showHistory) void loadHistory();
  }, [cancelled, showHistory, loadHistory, invoice.status]);

  const related = (history?.chain || []).filter(c => c.corrects_invoice_id === invoice.id);
  const avoir = related.find(c => c.invoice_type === 'avoir');
  const rectificative = related.find(c => c.invoice_type !== 'avoir');

  const run = async (kind: 'avoir' | 'rectificative') => {
    setBusy(kind);
    try {
      const created = kind === 'avoir' ? await createAvoir(invoice.id) : await createRectificative(invoice.id);
      onNotify?.(t(kind === 'avoir' ? 'invoice_avoir_created' : 'invoice_rectificative_created'), 'success');
      await loadHistory();
      onChanged?.(created.id);
    } catch (err: any) {
      onNotify?.(t('invoice_action_failed', { error: err?.message || '' }), 'error');
      if (err?.invoiceId) await loadHistory();
    } finally {
      setBusy(null);
    }
  };

  if (!cancelled && !showHistoryToggle) return null;

  return (
    <div className="mt-2 text-xs" style={{ color: 'var(--tblr-text)' }}>
      {cancelled && (
        <div className="rounded p-3 border" style={{ borderColor: 'var(--tblr-danger)', background: 'var(--tblr-surface-2)' }} role="status">
          <p className="flex items-start gap-1.5 font-semibold" style={{ color: 'var(--tblr-danger)' }}>
            <IconAlertTriangle size={14} aria-hidden className="mt-0.5 flex-shrink-0" />
            <span>
              {t('invoice_cancelled_on', {
                numero: invoice.invoice_number || '',
                date: fmtDate(invoice.cancelled_at) || '?',
                source: sourceLabel(invoice.cancelled_source),
              })}
            </span>
          </p>
          {invoice.cancellation_reason && (
            <p className="mt-1" style={{ color: 'var(--tblr-muted)' }}>{t('invoice_cancelled_reason', { reason: invoice.cancellation_reason })}</p>
          )}
          {invoice.invoice_type !== 'avoir' && (
            <>
              <p className="mt-1" style={{ color: 'var(--tblr-muted)' }}>{t('invoice_cancelled_rectify_hint')}</p>
              <div className="flex flex-wrap gap-2 mt-2">
                {rectificative ? (
                  <button type="button" className="btn-secondary" onClick={() => onOpenInvoice?.(rectificative.id)}>
                    <IconFileInvoice size={14} aria-hidden /> {t('invoice_open_rectificative', { numero: rectificative.invoice_number || statusLabel(rectificative.status) })}
                  </button>
                ) : canWrite && (
                  <button type="button" className="btn-primary" disabled={!!busy || !history} aria-busy={busy === 'rectificative'} onClick={() => run('rectificative')}>
                    <IconFileInvoice size={14} aria-hidden /> {t('invoice_create_rectificative')}
                  </button>
                )}
                {avoir ? (
                  <button type="button" className="btn-secondary" onClick={() => onOpenInvoice?.(avoir.id)}>
                    <IconReceiptRefund size={14} aria-hidden /> {t('invoice_open_avoir', { numero: avoir.invoice_number || statusLabel(avoir.status) })}
                  </button>
                ) : canWrite && (
                  <button type="button" className="btn-secondary" disabled={!!busy || !history} aria-busy={busy === 'avoir'} onClick={() => run('avoir')}>
                    <IconReceiptRefund size={14} aria-hidden /> {t('invoice_create_avoir')}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      )}

      <button
        type="button"
        className="mt-1 inline-flex items-center gap-1 underline underline-offset-2 hover:no-underline"
        style={{ color: 'var(--tblr-muted)' }}
        aria-expanded={showHistory}
        onClick={() => setShowHistory(v => !v)}
      >
        <IconHistory size={13} aria-hidden /> {showHistory ? t('invoice_history_hide') : t('invoice_history')}
      </button>

      {showHistory && (
        <div className="mt-1 rounded border p-2" style={{ borderColor: 'var(--tblr-border)' }}>
          {historyError && <p style={{ color: 'var(--tblr-danger)' }}>{t('invoice_history_failed')}</p>}
          {!history && !historyError && <p style={{ color: 'var(--tblr-muted)' }}>{t('invoice_history_loading')}</p>}
          {history && (
            <>
              {history.chain.length > 1 && (
                <ul className="mb-2 space-y-0.5">
                  {history.chain.map(c => (
                    <li key={c.id} className="flex flex-wrap gap-x-2">
                      <button type="button" className="underline underline-offset-2 hover:no-underline font-medium" onClick={() => onOpenInvoice?.(c.id)}>
                        {c.invoice_number || t('invoice_without_number')}
                      </button>
                      <span style={{ color: 'var(--tblr-muted)' }}>
                        {c.invoice_type === 'avoir' ? t('invoice_chain_avoir') : c.corrects_invoice_id ? t('invoice_chain_rectificative') : t('invoice_chain_origin')}
                        {' · '}{statusLabel(c.status)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              {history.events.length === 0 ? (
                <p style={{ color: 'var(--tblr-muted)' }}>{t('invoice_history_empty')}</p>
              ) : (
                <ol className="space-y-0.5">
                  {history.events.map(e => {
                    const numero = history.chain.find(c => c.id === e.invoice_id)?.invoice_number || '';
                    const source = sourceLabel(e.source);
                    const label = e.kind === 'cancelled' ? t('invoice_event_cancelled', { source })
                      : e.kind === 'restored' ? t('invoice_event_restored', { source, status: statusLabel(e.to_status) })
                      : e.kind === 'avoir' ? t('invoice_event_avoir')
                      : e.kind === 'rectificative' ? t('invoice_event_rectificative')
                      : t('invoice_event_status', { status: statusLabel(e.to_status), source });
                    return (
                      <li key={e.id} className="flex flex-wrap gap-x-2">
                        <span className="tabular-nums" style={{ color: 'var(--tblr-muted)' }}>{fmtDate(e.occurred_at)}</span>
                        {numero && <span className="font-mono">{numero}</span>}
                        <span>{label}</span>
                        {e.detail && e.kind !== 'cancelled' && e.kind !== 'restored' && <span style={{ color: 'var(--tblr-muted)' }}>{e.detail}</span>}
                        {e.detail && e.kind === 'cancelled' && e.detail.includes(' : ') && (
                          <span style={{ color: 'var(--tblr-muted)' }}>{e.detail.split(' : ').slice(1).join(' : ')}</span>
                        )}
                      </li>
                    );
                  })}
                </ol>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
