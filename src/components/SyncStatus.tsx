import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconCheck, IconCloudOff, IconCloudUpload, IconDeviceDesktop } from '@tabler/icons-react';
import { isOfflineBuild } from '../lib/authToken';
import { getSyncStatus, triggerSyncNow, type SyncStatusResponse } from '../lib/cloudSync';

const BADGE = 'flex items-center gap-1.5 px-2 py-1 text-[0.6875rem] font-semibold uppercase tracking-wider rounded whitespace-nowrap';

/**
 * État de la connexion dans l'en-tête (grands écrans). Trois cas, chacun expliqué en infobulle :
 * - client de bureau lié au cloud : écritures en attente ou heure de la dernière synchro ;
 * - client de bureau non lié : les données restent sur ce poste, la connexion internet n'y change rien ;
 * - application web : en ligne ou hors ligne.
 */
export function SyncStatus() {
  const { t } = useTranslation();
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [cloudStatus, setCloudStatus] = useState<SyncStatusResponse | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState(false);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Only the offline desktop build has anything to poll here — the regular
  // cloud web app keeps the simple navigator.onLine indicator below unchanged.
  useEffect(() => {
    if (!isOfflineBuild()) return;
    let cancelled = false;
    const poll = () => { getSyncStatus().then((s) => { if (!cancelled) setCloudStatus(s); }); };
    poll();
    const interval = setInterval(poll, 30000);
    return () => { cancelled = true; clearInterval(interval); };
  }, []);

  if (isOfflineBuild() && cloudStatus?.linked) {
    const handleSyncNow = async () => {
      setSyncing(true);
      setSyncError(false);
      try {
        await triggerSyncNow();
        setCloudStatus(await getSyncStatus());
      } catch {
        setSyncError(true);
      } finally {
        setSyncing(false);
      }
    };
    const statusLabel = cloudStatus.pendingPushCount > 0
      ? t('sync_status_pending', { count: cloudStatus.pendingPushCount })
      : t('sync_status_last_sync', {
          time: cloudStatus.lastSyncAt ? new Date(cloudStatus.lastSyncAt).toLocaleTimeString() : '—',
        });
    return (
      <div className="flex items-center gap-2">
        <div
          role="status"
        className={BADGE}
          style={cloudStatus.isOnline
            ? { background: 'var(--tblr-success-bg)', color: 'var(--tblr-success-ink)', border: '1px solid var(--tblr-success-border)' }
            : { background: 'var(--tblr-warning-bg)', color: 'var(--tblr-warning-ink)', border: '1px solid var(--tblr-warning-border)' }}
        >
          {cloudStatus.isOnline ? <IconCheck size={13} /> : <IconCloudOff size={13} />}
          {statusLabel}
        </div>
        <button
          type="button"
          onClick={handleSyncNow}
          disabled={syncing}
          title={t('sync_status_now_btn')}
          aria-label={t('sync_status_now_btn')}
          aria-busy={syncing}
          className="min-h-11 min-w-11 inline-flex items-center justify-center rounded hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-50 focus-visible:outline focus-visible:outline-2"
        >
          <IconCloudUpload size={16} />
        </button>
        {syncError && <span role="alert" className="text-xs" style={{ color: 'var(--tblr-danger)' }}>Échec de synchronisation</span>}
      </div>
    );
  }

  if (isOfflineBuild() && cloudStatus && !cloudStatus.linked) {
    return (
      <div
        className={BADGE}
        title={t('sync_on_device_hint')}
        style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-muted)', border: '1px solid var(--tblr-border)' }}
      >
        <IconDeviceDesktop size={13} aria-hidden />
        {t('sync_on_device')}
      </div>
    );
  }

  if (!isOnline) {
    return (
      <div
        className={BADGE}
        title={t('sync_offline_hint')}
        style={{ background: 'var(--tblr-warning-bg)', color: 'var(--tblr-warning-ink)', border: '1px solid var(--tblr-warning-border)' }}
      >
        <IconCloudOff size={13} aria-hidden />
        {t('sync_offline')}
      </div>
    );
  }

  return (
    <div
      className={BADGE}
      title={t('sync_online_hint')}
      style={{ background: 'var(--tblr-success-bg)', color: 'var(--tblr-success-ink)', border: '1px solid var(--tblr-success-border)' }}
    >
      <IconCheck size={13} aria-hidden />
      {t('sync_online')}
    </div>
  );
}
