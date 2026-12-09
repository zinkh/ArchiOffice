// Rattachements du message ouvert (affaire, proposition, appel d'offres...) :
// affichés sous ses en-têtes, avec un bouton pour en ajouter et une croix pour
// en retirer un. Retirer un lien ne remet pas le message dans sa boîte de
// réception (voir server/mailFiling.ts).
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconLink, IconX, IconBriefcase, IconFileText, IconGavel, IconUser, IconChecklist } from '@tabler/icons-react';
import type { MailMessageLink } from '../lib/mailLinksApi';

interface MailLinksBarProps {
  links: MailMessageLink[];
  onAdd: () => void;
  onRemove: (link: MailMessageLink) => void;
  removingId: string | null;
}

const ICONS = { project: IconBriefcase, proposal: IconFileText, tender: IconGavel, contact: IconUser, task: IconChecklist } as const;

function linkHref(link: MailMessageLink): string | null {
  if (link.local_type === 'project') return `/projects/${encodeURIComponent(link.local_id)}`;
  if (link.local_type === 'proposal') return `/proposals?open=${encodeURIComponent(link.local_id)}`;
  if (link.local_type === 'tender') return `/tenders/${encodeURIComponent(link.local_id)}`;
  return null;
}

export default function MailLinksBar({ links, onAdd, onRemove, removingId }: MailLinksBarProps) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs" aria-label={t('mail_link_section') as string}>
      <span style={{ color: 'var(--tblr-muted)' }}>{t('mail_link_section')} :</span>
      {links.length === 0 && <span style={{ color: 'var(--tblr-muted)' }}>{t('mail_link_none')}</span>}
      {links.map(link => {
        const Icon = ICONS[link.local_type] || IconLink;
        const href = linkHref(link);
        const label = `${t(`mail_link_type_${link.local_type}`)} : ${link.label}`;
        return (
          <span
            key={link.id}
            className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded max-w-full"
            style={{ border: '1px solid var(--tblr-border)', background: 'var(--tblr-bg)', color: 'var(--tblr-text)' }}
            title={link.via === 'thread' ? t('mail_link_via_thread') as string : undefined}
          >
            <Icon size={12} className="shrink-0" />
            {href ? <Link to={href} className="truncate hover:underline">{label}</Link> : <span className="truncate">{label}</span>}
            {link.via === 'thread' && <span style={{ color: 'var(--tblr-muted)' }}>({t('mail_link_thread_short')})</span>}
            {link.via === 'message' && (
              <button
                type="button"
                onClick={() => onRemove(link)}
                disabled={removingId === link.id}
                aria-label={t('mail_link_remove', { label: link.label }) as string}
                className="p-0.5 rounded disabled:opacity-50"
                style={{ color: 'var(--tblr-muted)' }}
              >
                <IconX size={11} />
              </button>
            )}
          </span>
        );
      })}
      <button
        type="button"
        onClick={onAdd}
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded font-medium"
        style={{ border: '1px solid var(--tblr-primary)', color: 'var(--tblr-primary)' }}
      >
        <IconLink size={12} /> {t('mail_link_add')}
      </button>
    </div>
  );
}
