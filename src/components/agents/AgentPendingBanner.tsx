// Bandeau du tableau de bord : les propositions des agents qui attendent la validation de la personne.
// Invisible quand il n'y a rien à valider (pas de carte vide qui occupe la place).
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { IconRobot, IconChevronRight } from '@tabler/icons-react';
import { useAgentPending } from '../../hooks/useAgentPending';
import { badgeLabel } from '../../lib/agentPending';

const PREVIEW_COUNT = 3;

export default function AgentPendingBanner() {
  const { t } = useTranslation();
  const pending = useAgentPending();
  if (!pending.loaded || pending.count === 0) return null;

  const preview = pending.items.slice(0, PREVIEW_COUNT);
  const more = pending.count - preview.length;

  return (
    <section
      aria-label={t('agent_pending_page_title') as string}
      className="rounded-lg p-4 flex flex-col sm:flex-row sm:items-center gap-4"
      style={{ background: 'var(--tblr-surface)', border: '1px solid var(--tblr-warning)', boxShadow: 'var(--tblr-shadow)' }}
    >
      <div className="flex items-start gap-3 flex-1 min-w-0">
        <span
          className="shrink-0 w-10 h-10 rounded-full flex items-center justify-center relative"
          style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-warning)' }}
          aria-hidden="true"
        >
          <IconRobot size={20} />
          <span
            className="absolute -top-1 -right-1 min-w-[1.25rem] h-5 px-1 rounded-full text-[0.6875rem] font-bold flex items-center justify-center leading-none text-white"
            style={{ background: 'var(--tblr-warning)' }}
          >
            {badgeLabel(pending.count, pending.truncated)}
          </span>
        </span>
        <div className="min-w-0">
          <h2 className="text-[0.9375rem] font-bold" style={{ color: 'var(--tblr-text)' }}>
            {t('agent_pending_banner_title', { count: pending.count })}
          </h2>
          <p className="text-[0.75rem] mt-0.5" style={{ color: 'var(--tblr-muted)' }}>
            {t('agent_pending_banner_hint')}
          </p>
          <ul className="mt-2 space-y-0.5 text-[0.8125rem]" style={{ color: 'var(--tblr-text)' }}>
            {preview.map(item => (
              <li key={item.id} className="truncate">
                {item.agent_name && <span style={{ color: 'var(--tblr-muted)' }}>{item.agent_name} · </span>}
                {item.task_title || item.instruction}
              </li>
            ))}
            {more > 0 && (
              <li style={{ color: 'var(--tblr-muted)' }}>{t('agent_pending_banner_more', { count: more })}</li>
            )}
          </ul>
        </div>
      </div>
      <Link to="/agents/missions" className="btn btn-primary shrink-0 self-start sm:self-center">
        {t('agent_pending_banner_review')}
        <IconChevronRight size={16} />
      </Link>
    </section>
  );
}
