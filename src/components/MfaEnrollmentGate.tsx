import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { IconShieldLock } from '@tabler/icons-react';
import { supabase } from '../lib/supabase';
import { useUser } from '../UserContext';
import { ArchiOfficeLogo } from './ArchiOfficeLogo';

interface Enrollment {
  factorId: string;
  qrCode: string;
  secret: string;
}

// Écran plein page affiché à un administrateur du cabinet actif qui n'a pas encore de
// second facteur (server/adminMfaPolicy.ts : le serveur refuse tout /api sauf /api/me tant
// qu'il n'est pas inscrit). La règle est par cabinet : si la personne exerce aussi dans un
// cabinet où elle n'est pas administrateur, elle peut y continuer sans second facteur. L'inscription se fait directement auprès de Supabase Auth, comme
// MfaSettings.tsx. Une fois le premier code validé, la session passe en aal2 : on
// recharge la page pour que UserContext relise un profil qui n'exige plus rien.
export default function MfaEnrollmentGate() {
  const { t } = useTranslation();
  const { signOut, currentUser, switchTenant } = useUser();
  // Cabinets où la personne n'est pas administrateur : le second facteur y reste facultatif.
  const otherTenants = (currentUser?.tenants ?? []).filter(m => !m.isActive && m.systemRole !== 'admin');
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    setError(null);
    setBusy(true);
    try {
      // Supabase refuse un second facteur TOTP non vérifié : une inscription abandonnée
      // à mi-parcours bloquerait toute nouvelle tentative, on la retire d'abord.
      const { data: existing } = await supabase.auth.mfa.listFactors();
      const dangling = (existing?.all ?? []).filter((f: any) => f.status !== 'verified');
      for (const factor of dangling) {
        await supabase.auth.mfa.unenroll({ factorId: factor.id }).catch(() => {});
      }
      const { data, error: err } = await supabase.auth.mfa.enroll({ factorType: 'totp' });
      if (err) throw err;
      setEnrollment({ factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
    } catch (err: any) {
      setError(err?.message || t('mfa_enroll_failed'));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!enrollment) return;
    setError(null);
    setBusy(true);
    try {
      const { error: err } = await supabase.auth.mfa.challengeAndVerify({
        factorId: enrollment.factorId,
        code: code.trim(),
      });
      if (err) throw err;
      window.location.reload();
    } catch (err: any) {
      setError(err?.message || t('mfa_enroll_invalid'));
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
          <IconShieldLock size={20} style={{ color: 'var(--tblr-primary)' }} aria-hidden="true" />
          <h1 className="text-base font-bold">{t('mfa_enroll_title')}</h1>
        </div>
        <p className="text-sm text-center mb-5" style={{ color: 'var(--tblr-muted)' }}>
          {t('mfa_enroll_intro')}
        </p>

        {!enrollment ? (
          <div className="space-y-3">
            {error && <p role="alert" className="text-sm" style={{ color: 'var(--tblr-danger)' }}>{error}</p>}
            <button type="button" className="btn btn-primary w-full" onClick={start} disabled={busy}>
              {busy ? t('mfa_enroll_starting') : t('mfa_enroll_start')}
            </button>
          </div>
        ) : (
          <form onSubmit={confirm} className="space-y-4">
            <div className="flex flex-col items-center gap-3">
              <img
                src={enrollment.qrCode}
                alt={t('mfa_enroll_qr_alt')}
                className="w-40 h-40 bg-white p-2"
                style={{ border: '1px solid var(--tblr-border)', borderRadius: '8px' }}
              />
              <p className="text-sm text-center" style={{ color: 'var(--tblr-muted)' }}>{t('mfa_enroll_scan')}</p>
              <code
                className="select-all px-2 py-1"
                style={{ background: 'var(--tblr-surface-2)', borderRadius: '4px', fontSize: '0.8125rem', color: 'var(--tblr-text)' }}
              >
                {enrollment.secret}
              </code>
            </div>
            <div>
              <label htmlFor="mfa-enroll-code" className="block mb-1" style={{ fontSize: '0.6875rem', fontWeight: 600, letterSpacing: '0.04em', color: 'var(--tblr-muted)' }}>
                {t('mfa_enroll_code_label')}
              </label>
              <input
                id="mfa-enroll-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={code}
                onChange={ev => setCode(ev.target.value)}
                maxLength={6}
                autoFocus
                required
                placeholder="000000"
                className="tblr-input w-full text-center tracking-widest"
                style={{ fontFamily: 'JetBrains Mono, ui-monospace, monospace' }}
              />
            </div>
            {error && <p role="alert" className="text-sm" style={{ color: 'var(--tblr-danger)' }}>{error}</p>}
            <button type="submit" className="btn btn-primary w-full" disabled={busy || code.trim().length < 6}>
              {busy ? t('mfa_enroll_confirming') : t('mfa_enroll_confirm')}
            </button>
          </form>
        )}

        {otherTenants.length > 0 && (
          <div className="mt-5 pt-4" style={{ borderTop: '1px solid var(--tblr-border)' }}>
            <p className="text-sm mb-2" style={{ color: 'var(--tblr-muted)' }}>{t('mfa_enroll_other_tenants')}</p>
            <div className="space-y-2">
              {otherTenants.map(m => (
                <button
                  key={m.tenantId}
                  type="button"
                  className="btn btn-secondary w-full"
                  disabled={busy}
                  onClick={() => void switchTenant(m.tenantId)}
                >
                  {t('mfa_enroll_continue_in', { name: m.name || m.tenantId })}
                </button>
              ))}
            </div>
          </div>
        )}

        <button type="button" className="btn btn-ghost w-full mt-3" onClick={() => void signOut()}>
          {t('mfa_enroll_signout')}
        </button>
      </div>
    </div>
  );
}
