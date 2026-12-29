import React from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconChevronDown } from '@tabler/icons-react';
import type { FeedLine, GroupableItem } from '../../lib/feedGrouping';

/** « Prénom Nom a ajouté 5 documents au projet X », ou l'action répétée suivie de son nombre. */
export function ActivityGroupTitle<T extends GroupableItem>({ line }: { line: FeedLine<T> }) {
  const { t } = useTranslation();
  const { item, members, pattern } = line;
  if (!pattern) return <>{item.action} ({t('notif_group_times', { n: members.length })})</>;
  return (
    <>
      {item.user_name} {t(`notif_group_${pattern.verb}`, { n: members.length, noun: t(`notif_noun_${pattern.noun}`) })}
      {item.project_id && item.project_name && (
        <>
          {' '}{t(`notif_group_${pattern.verb}_project`)}{' '}
          <Link to={`/projects/${item.project_id}`} className="hover:underline" style={{ color: 'var(--tblr-primary)' }}>
            {item.project_name}
          </Link>
        </>
      )}
    </>
  );
}

interface DetailsProps<T extends GroupableItem> {
  line: FeedLine<T>;
  isOpen: boolean;
  onToggle: () => void;
  renderAction: (item: T) => React.ReactNode;
  formatTime: (date: string) => string;
}

export function ActivityGroupDetails<T extends GroupableItem>({ line, isOpen, onToggle, renderAction, formatTime }: DetailsProps<T>) {
  const { t } = useTranslation();
  const listId = `details-${line.key}`;
  return (
    <div className="mt-1.5">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        aria-controls={listId}
        className="flex items-center gap-1 text-xs font-medium hover:underline"
        style={{ color: 'var(--tblr-primary)' }}
      >
        <IconChevronDown size={14} className={isOpen ? 'rotate-180' : ''} />
        {isOpen ? t('notif_group_hide') : t('notif_group_show')}
      </button>
      {isOpen && (
        <ul id={listId} className="mt-2 max-h-72 overflow-y-auto pl-3 space-y-1.5" style={{ borderLeft: '1px solid var(--tblr-border)' }}>
          {line.members.map(member => (
            <li key={member.id} className="flex flex-wrap items-baseline gap-x-2 text-xs" style={{ color: 'var(--tblr-text)' }}>
              <span className="min-w-0 break-words">{renderAction(member)}</span>
              <span style={{ color: 'var(--tblr-muted)' }}>{formatTime(member.created_at)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
