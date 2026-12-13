import type { FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { IconLoader2, IconShieldLock } from '@tabler/icons-react';

// Deuxième temps d'une connexion au cloud protégée par TOTP (voir
// server/cloudMfa.ts) : le mot de passe a déjà été accepté, il reste le code à
// 6 chiffres. Partagé par la liaison (Login), la reconnexion et le passage au
// cloud (Réglages).

interface CloudMfaStepProps {
  code: string;
  error: string | null;
  busy: boolean;
  onCodeChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  /** Abandonne le défi et revient à la saisie du mot de passe. */
  onCancel: () => void;
}

export function CloudMfaStep({ code, error, busy, onCodeChange, onSubmit, onCancel }: CloudMfaStepProps) {
  const { t } = useTranslation();
  return (
    <form onSubmit={onSubmit} className="space-y-3 max-w-sm">
      <div className="flex items-center gap-2" style={{ color: 'var(--tblr-text)' }}>
        <IconShieldLock size={16} />
        <h3 className="text-sm font-bold">{t('cloud_mfa_title')}</h3>
      </div>
      <p className="text-xs" style={{ color: 'var(--tblr-text-muted)' }}>{t('cloud_mfa_hint')}</p>
      <div>
        <label className="block text-xs font-medium mb-1" style={{ color: 'var(--tblr-text)' }}>
          {t('cloud_mfa_code_label')}
        </label>
        <input
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          value={code}
          onChange={(e) => onCodeChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
          className="w-full px-3 py-2 rounded-lg text-sm tracking-widest"
          style={{ background: 'var(--tblr-surface-2)', border: '1px solid var(--tblr-border)', color: 'var(--tblr-text)' }}
          required
          autoFocus
        />
      </div>
      {error && <p className="text-xs" style={{ color: 'var(--tblr-danger)' }}>{error}</p>}
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={busy || code.length !== 6}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-white transition-colors disabled:opacity-50"
          style={{ background: 'var(--tblr-primary)' }}
        >
          {busy && <IconLoader2 size={13} className="animate-spin" />}
          {t('cloud_mfa_submit')}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="px-3 py-1.5 rounded-lg text-xs font-bold transition-colors disabled:opacity-50"
          style={{ background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)', border: '1px solid var(--tblr-border)' }}
        >
          {t('cloud_mfa_cancel')}
        </button>
      </div>
    </form>
  );
}
