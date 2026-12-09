// Fil des échanges WhatsApp archivés d'une affaire (voir server/routes/whatsapp.ts).
// N'affiche rien tant que l'affaire n'a aucun message archivé : la plupart des affaires n'ont pas de groupe lié.
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconBrandWhatsapp, IconPaperclip } from '@tabler/icons-react';
import { apiFetch } from '../lib/api';

interface WhatsAppMessage {
  id: string;
  author_name: string;
  from_me: boolean;
  body: string;
  file_name: string | null;
  media_status: 'none' | 'stored' | 'failed' | 'skipped';
  media_error: string | null;
  sent_at: string;
}

export function ProjectWhatsAppFeed({ projectId }: { projectId: string }) {
  const { t } = useTranslation();
  const [messages, setMessages] = useState<WhatsAppMessage[]>([]);

  useEffect(() => {
    let cancelled = false;
    apiFetch<WhatsAppMessage[]>(`/api/projects/${encodeURIComponent(projectId)}/whatsapp-messages`)
      .then(rows => { if (!cancelled) setMessages(Array.isArray(rows) ? rows : []); })
      .catch(() => { if (!cancelled) setMessages([]); });
    return () => { cancelled = true; };
  }, [projectId]);

  if (messages.length === 0) return null;

  return (
    <section className="card p-5 space-y-3" aria-label={t('whatsapp_feed_title') as string}>
      <h3 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider" style={{ color: 'var(--tblr-muted)' }}>
        <IconBrandWhatsapp size={16} /> {t('whatsapp_feed_title')}
      </h3>
      <ul className="space-y-2 max-h-96 overflow-y-auto">
        {messages.map(m => (
          <li key={m.id} className="p-2.5 rounded-[var(--tblr-radius)]" style={{ border: '1px solid var(--tblr-border)' }}>
            <div className="flex items-baseline justify-between gap-3 text-xs" style={{ color: 'var(--tblr-muted)' }}>
              <span className="font-medium" style={{ color: 'var(--tblr-text)' }}>{m.author_name || (m.from_me ? t('whatsapp_feed_me') : '')}</span>
              <time dateTime={m.sent_at}>{new Date(m.sent_at).toLocaleString()}</time>
            </div>
            {m.body && <p className="text-sm whitespace-pre-wrap break-words" style={{ color: 'var(--tblr-text)' }}>{m.body}</p>}
            {m.file_name && (
              <p className="flex items-center gap-1 text-xs" style={{ color: m.media_status === 'stored' ? 'var(--tblr-muted)' : 'var(--tblr-warning)' }}>
                <IconPaperclip size={13} /> {m.file_name}
                {m.media_status === 'failed' && ` (${t('whatsapp_feed_file_failed')})`}
                {m.media_status === 'skipped' && ` (${t('whatsapp_feed_file_skipped')})`}
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
