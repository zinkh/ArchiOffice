// Réglage du cabinet : archivage des groupes WhatsApp dans les affaires (voir server/routes/whatsapp.ts).
// Même principe que TelegramConnectionsCard : actions immédiates, pas de formulaire « Enregistrer ».
// L'adresse du webhook (qui porte le jeton secret) n'est montrée qu'une fois, à la création.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconBrandWhatsapp, IconCopy, IconLoader2, IconTrash } from '@tabler/icons-react';
import { apiFetch } from '../lib/api';
import { useConfirmDialog } from './ui/ConfirmDialog';

interface ConnectionStatus { connected: boolean; instance_name: string | null; created_at: string | null; last_event_at: string | null }
interface WhatsAppGroup { id: string; project_id: string; group_jid: string; label: string; enabled: boolean; last_message_at: string | null }
interface ProjectOption { id: string; name: string; project_code?: string }

export function WhatsAppGroupsCard() {
  const { t } = useTranslation();
  const { confirm, dialog } = useConfirmDialog();
  const [status, setStatus] = useState<ConnectionStatus | null>(null);
  const [groups, setGroups] = useState<WhatsAppGroup[]>([]);
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [acceptRisk, setAcceptRisk] = useState(false);
  const [instanceName, setInstanceName] = useState('');
  const [webhookUrl, setWebhookUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [newJid, setNewJid] = useState('');
  const [newProject, setNewProject] = useState('');
  const [newLabel, setNewLabel] = useState('');

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const s = await apiFetch<ConnectionStatus>('/api/whatsapp/connection');
      setStatus(s);
      if (s.connected) {
        const [g, p] = await Promise.all([
          apiFetch<WhatsAppGroup[]>('/api/whatsapp/groups'),
          apiFetch<ProjectOption[]>('/api/projects'),
        ]);
        setGroups(Array.isArray(g) ? g : []);
        setProjects(Array.isArray(p) ? p : []);
      }
    } catch (e: any) {
      setError(e.message || t('whatsapp_error'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const projectLabel = (id: string) => {
    const p = projects.find(x => x.id === id);
    return p ? [p.project_code, p.name].filter(Boolean).join(' - ') : id;
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await action(); } catch (e: any) { setError(e.message || t('whatsapp_error')); } finally { setBusy(false); }
  };

  const connect = () => run(async () => {
    const res = await apiFetch<{ webhook_url: string }>('/api/whatsapp/connection', {
      method: 'POST', body: JSON.stringify({ accept_risk: acceptRisk, instance_name: instanceName.trim() }),
    });
    setWebhookUrl(res.webhook_url);
    setAcceptRisk(false);
    await load();
  });

  const renew = async () => {
    const ok = await confirm({
      title: t('whatsapp_renew_title'), message: t('whatsapp_renew_message'),
      confirmLabel: t('whatsapp_renew_confirm'), cancelLabel: t('btn_close') as string, tone: 'danger',
    });
    if (ok) await run(async () => {
      const res = await apiFetch<{ webhook_url: string }>('/api/whatsapp/connection', {
        method: 'POST', body: JSON.stringify({ accept_risk: true, instance_name: status?.instance_name ?? '' }),
      });
      setWebhookUrl(res.webhook_url);
    });
  };

  const disconnect = async () => {
    const ok = await confirm({
      title: t('whatsapp_disconnect_title'), message: t('whatsapp_disconnect_message'),
      confirmLabel: t('whatsapp_disconnect_confirm'), cancelLabel: t('btn_close') as string, tone: 'danger',
    });
    if (ok) await run(async () => {
      await apiFetch('/api/whatsapp/connection', { method: 'DELETE' });
      setWebhookUrl(null);
      setGroups([]);
      await load();
    });
  };

  const addGroup = () => run(async () => {
    await apiFetch('/api/whatsapp/groups', {
      method: 'POST', body: JSON.stringify({ group_jid: newJid.trim(), project_id: newProject, label: newLabel.trim() }),
    });
    setNewJid(''); setNewLabel('');
    await load();
  });

  const toggleGroup = (g: WhatsAppGroup) => run(async () => {
    await apiFetch(`/api/whatsapp/groups/${g.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: !g.enabled }) });
    setGroups(prev => prev.map(x => x.id === g.id ? { ...x, enabled: !g.enabled } : x));
  });

  const removeGroup = async (g: WhatsAppGroup) => {
    const ok = await confirm({
      title: t('whatsapp_group_remove_title'), message: t('whatsapp_group_remove_message'),
      confirmLabel: t('whatsapp_group_remove_confirm'), cancelLabel: t('btn_close') as string, tone: 'danger',
    });
    if (ok) await run(async () => {
      await apiFetch(`/api/whatsapp/groups/${g.id}`, { method: 'DELETE' });
      setGroups(prev => prev.filter(x => x.id !== g.id));
    });
  };

  const copy = async () => {
    if (!webhookUrl) return;
    try { await navigator.clipboard.writeText(webhookUrl); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { /* copie manuelle */ }
  };

  const formatDate = (iso: string | null) => iso ? new Date(iso).toLocaleString() : t('whatsapp_never');

  return (
    <div className="card p-5 space-y-4">
      <div className="flex items-center gap-2">
        <IconBrandWhatsapp size={18} style={{ color: 'var(--tblr-muted)' }} />
        <h2 className="text-sm font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>{t('whatsapp_title')}</h2>
      </div>
      <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('whatsapp_explanation')}</p>
      {error && <p role="alert" className="text-xs" style={{ color: 'var(--tblr-danger)' }}>{error}</p>}

      {loading ? (
        <div className="flex items-center justify-center py-4" style={{ color: 'var(--tblr-muted)' }}><IconLoader2 size={16} className="animate-spin" /></div>
      ) : !status?.connected ? (
        <div className="space-y-3">
          <div className="rounded-[var(--tblr-radius)] p-3 text-xs space-y-1" style={{ border: '1px solid var(--tblr-warning)', color: 'var(--tblr-text)' }}>
            <p className="font-semibold">{t('whatsapp_risk_title')}</p>
            <p>{t('whatsapp_risk_body')}</p>
          </div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={acceptRisk} onChange={e => setAcceptRisk(e.target.checked)} className="mt-1" />
            <span>{t('whatsapp_risk_accept')}</span>
          </label>
          <input className="tblr-input w-full" value={instanceName} onChange={e => setInstanceName(e.target.value)} placeholder={t('whatsapp_instance_placeholder') as string} aria-label={t('whatsapp_instance_placeholder') as string} />
          <button className="btn btn-primary" onClick={connect} disabled={!acceptRisk || busy}>
            {busy ? <IconLoader2 size={14} className="animate-spin" /> : t('whatsapp_connect')}
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {webhookUrl && (
            <div className="rounded-[var(--tblr-radius)] p-3 space-y-2" style={{ background: 'var(--tblr-bg-surface-secondary)' }}>
              <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('whatsapp_webhook_once')}</p>
              <code className="block text-xs font-mono break-all select-all">{webhookUrl}</code>
              <button className="btn btn-sm" onClick={copy}><IconCopy size={14} /> {copied ? t('whatsapp_copied') : t('whatsapp_copy')}</button>
            </div>
          )}
          <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>
            {t('whatsapp_last_event')} {formatDate(status.last_event_at)}
          </p>

          <div className="space-y-2">
            {groups.length === 0 && <p className="text-sm" style={{ color: 'var(--tblr-muted)' }}>{t('whatsapp_no_group')}</p>}
            {groups.map(g => (
              <div key={g.id} className="flex items-center justify-between gap-3 p-2.5 rounded-[var(--tblr-radius)]" style={{ border: '1px solid var(--tblr-border)' }}>
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate" style={{ color: 'var(--tblr-text)' }}>{g.label || g.group_jid}</div>
                  <div className="text-xs truncate" style={{ color: 'var(--tblr-muted)' }}>{projectLabel(g.project_id)} · {t('whatsapp_last_message')} {formatDate(g.last_message_at)}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <label className="flex items-center gap-1 text-xs">
                    <input type="checkbox" checked={g.enabled} onChange={() => toggleGroup(g)} disabled={busy} /> {t('whatsapp_group_active')}
                  </label>
                  <button onClick={() => removeGroup(g)} title={t('whatsapp_group_remove_title') as string} aria-label={t('whatsapp_group_remove_title') as string} className="p-1.5" style={{ color: 'var(--tblr-muted)' }}>
                    <IconTrash size={16} />
                  </button>
                </div>
              </div>
            ))}
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold" style={{ color: 'var(--tblr-text)' }}>{t('whatsapp_add_group')}</p>
            <div className="grid gap-2 sm:grid-cols-3">
              <input className="tblr-input" value={newJid} onChange={e => setNewJid(e.target.value)} placeholder="1203…@g.us" aria-label={t('whatsapp_jid_label') as string} />
              <select className="tblr-input" value={newProject} onChange={e => setNewProject(e.target.value)} aria-label={t('whatsapp_project_label') as string}>
                <option value="">{t('whatsapp_project_choose')}</option>
                {projects.map(p => <option key={p.id} value={p.id}>{[p.project_code, p.name].filter(Boolean).join(' - ')}</option>)}
              </select>
              <input className="tblr-input" value={newLabel} onChange={e => setNewLabel(e.target.value)} placeholder={t('whatsapp_label_placeholder') as string} aria-label={t('whatsapp_label_placeholder') as string} />
            </div>
            <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('whatsapp_jid_help')}</p>
            <button className="btn btn-primary" onClick={addGroup} disabled={busy || !newJid.trim() || !newProject}>{t('whatsapp_add')}</button>
          </div>

          <div className="flex flex-wrap gap-2 pt-2" style={{ borderTop: '1px solid var(--tblr-border)' }}>
            <button className="btn btn-sm" onClick={renew} disabled={busy}>{t('whatsapp_renew')}</button>
            <button className="btn btn-sm" onClick={disconnect} disabled={busy} style={{ color: 'var(--tblr-danger)' }}>{t('whatsapp_disconnect')}</button>
          </div>
        </div>
      )}
      {dialog}
    </div>
  );
}
