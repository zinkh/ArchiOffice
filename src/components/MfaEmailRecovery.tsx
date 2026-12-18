import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconMailCheck } from '@tabler/icons-react';
import { ArchiOfficeLogo } from './ArchiOfficeLogo';

type Step = 'intro' | 'code' | 'done';

// Parcours « je n'ai plus mon application » (server/mfaEmailRecovery.ts) : un code à 8 chiffres
// est envoyé à l'adresse du compte (lue par le serveur dans la session, jamais saisie ici), puis
// saisi pour supprimer les facteurs. La personne est déjà connectée en aal1 : son mot de passe est
// vérifié. Le jeton de session est ajouté à /api/* par src/lib/authInterceptor.ts.
const CODE_LENGTH = 8;
const CODE_VALID_MINUTES = 10;

async function post(path: string, body: Record<string, unknown>): Promise<{ ok: boolean; data: any }> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

export function MfaEmailRecovery({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>('intro');
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async () => {
    setError(null);
    setBusy(true);
    try {
      const { ok, data } = await post('/api/auth/mfa-recovery/request', {});
      if (!ok) throw new Error(data?.error || t('mfa_recovery_failed'));
      setSentTo(String(data.sentTo ?? ''));
      setCode('');
      setStep('code');
    } catch (err: any) {
      setError(err?.message || t('mfa_recovery_failed'));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const { ok, data } = await post('/api/auth/mfa-recovery/confirm', { code: code.trim() });
      if (!ok) throw new Error(data?.error || t('mfa_recovery_failed'));
      setStep('done');
    } catch (err: any) {
      setError(err?.message || t('mfa_recovery_failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-svh flex items-center justify-center p-4" style={{ background: 'var(--tblr-bg)' }}>
      <div className="card w-full max-w-md" style={{ padding: '24px' }}>
        <div className="flex justify-center mb-4">
          <ArchiOfficeLogo size={44} />
        </div>
        <div className="flex items-center justify-center gap-2 mb-1" style={{ color: 'var(--tblr-text)' }}>
          <IconMailCheck size={20} style={{ color: 'var(--tblr-primary)' }} aria-hidden="true" />
          <h1 className="text-base font-bold">
            {step === 'done' ? t('mfa_recovery_done_title') : t('mfa_recovery_title')}
          </h1>
        </div>

        {step === 'intro' && (
          <div className="space-y-3">
            <p className="text-sm text-center" style={{ color: 'var(--tblr-muted)' }}>{t('mfa_recovery_intro')}</p>
            <p className="text-sm text-center" style={{ color: 'var(--tblr-text)' }}>{t('mfa_recovery_warning')}</p>
            {error && <p role="alert" className="text-sm" style={{ color: 'var(--tblr-danger)' }}>{error}</p>}
            <button type="button" className="btn btn-primary w-full" onClick={send} disabled={busy}>
              {busy ? t('mfa_recovery_sending') : t('mfa_recovery_send')}
            </button>
          </div>
        )}

        {step === 'code' && (
          <form onSubmit={confirm} className="space-y-4">
            <p className="text-sm text-center" style={{ color: 'var(--tblr-muted)' }}>
              {t('mfa_recovery_sent', { email: sentTo, minutes: CODE_VALID_MINUTES })}
            </p>
            <div>
              <label htmlFor="mfa-recovery-code" className="block mb-1" style={{ fontSize: '0.6875rem', fontWeight: 600, letterSpacing: '0.04em', color: 'var(--tblr-muted)' }}>
                {t('mfa_recovery_code_label')}
              </label>
              <input
                id="mfa-recovery-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={ev => setCode(ev.target.value.replace(/\D/g, '').slice(0, CODE_LENGTH))}
                maxLength={CODE_LENGTH}
                autoFocus
                required
                placeholder="00000000"
                className="tblr-input w-full text-center tracking-widest"
                style={{ fontFamily: 'JetBrains Mono, ui-monospace, monospace' }}
              />
            </div>
            {error && <p role="alert" className="text-sm" style={{ color: 'var(--tblr-danger)' }}>{error}</p>}
            <button type="submit" className="btn btn-primary w-full" disabled={busy || code.length < CODE_LENGTH}>
              {busy ? t('mfa_recovery_confirming') : t('mfa_recovery_confirm')}
            </button>
            <button type="button" className="btn btn-ghost w-full" onClick={send} disabled={busy}>
              {t('mfa_recovery_resend')}
            </button>
          </form>
        )}

        {step === 'done' && (
          <div className="space-y-4">
            <p className="text-sm text-center" style={{ color: 'var(--tblr-muted)' }}>{t('mfa_recovery_done_text')}</p>
            <button type="button" className="btn btn-primary w-full" onClick={() => window.location.reload()}>
              {t('mfa_recovery_done_action')}
            </button>
          </div>
        )}

        {step !== 'done' && (
          <button type="button" className="btn btn-ghost w-full mt-3" onClick={onBack}>
            {t('mfa_recovery_back')}
          </button>
        )}
      </div>
    </div>
  );
}
