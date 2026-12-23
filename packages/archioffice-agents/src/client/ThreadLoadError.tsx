import { useTranslation } from 'react-i18next';
import type { ChatErrorCode } from './chatThreads.js';

const ERROR_KEYS: Record<string, string> = {
  cancelled: 'agent_chat_cancelled',
  timeout: 'agent_chat_timeout',
  enterprise: 'enterprise_required_desc',
  generic: 'agent_chat_error',
};

/** Texte d'une erreur d'envoi : un code connu est traduit, un message du serveur est rendu tel quel. */
export function chatErrorText(code: ChatErrorCode, t: (key: string) => unknown): string {
  return ERROR_KEYS[code] ? String(t(ERROR_KEYS[code])) : code;
}

/** Discussion illisible : jamais présentée comme une discussion vide. */
export function ThreadLoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div role="alert" className="flex flex-col items-center gap-3 py-12 text-center text-[0.8125rem]" style={{ color: 'var(--tblr-text)' }}>
      {t('agent_thread_load_failed')}
      <button type="button" onClick={onRetry} className="btn btn-outline-primary btn-sm">{t('agent_history_retry')}</button>
    </div>
  );
}
