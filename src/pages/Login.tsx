import React, { useState, useEffect, Suspense } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { IconCloud, IconDeviceDesktop } from '@tabler/icons-react';
import { supabase } from '../lib/supabase';
import { useTranslation } from 'react-i18next';
import { isOfflineBuild } from '../lib/authToken';
import { checkLocalStatus, localSetup, localSignIn } from '../lib/localAuth';
import { checkCloudLinkStatus, cloudLink, isCloudMfaChallenge } from '../lib/cloudSync';
import { CloudMfaStep } from '../components/CloudMfaStep';
import { MfaEmailRecovery } from '../components/MfaEmailRecovery';
import { ArchiOfficeLogo } from '../components/ArchiOfficeLogo';
import { useUser } from '../UserContext';
import { TURNSTILE_SITE_KEY, TurnstileWidget, useCaptcha } from '../lib/turnstile';
import { TurnstileField } from '../components/TurnstileField';

function getSubdomain(): string | null {
  const host = window.location.hostname;
  const parts = host.split('.');
  if (parts.length >= 3 && parts[0] !== 'www') return parts[0];
  return null;
}

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" xmlns="http://www.w3.org/2000/svg">
      <path d="M17.64 9.205c0-.639-.057-1.252-.164-1.841H9v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.615z" fill="#4285F4"/>
      <path d="M9 18c2.43 0 4.467-.806 5.956-2.18l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H.957v2.332A8.997 8.997 0 0 0 9 18z" fill="#34A853"/>
      <path d="M3.964 10.71A5.41 5.41 0 0 1 3.682 9c0-.593.102-1.17.282-1.71V4.958H.957A8.996 8.996 0 0 0 0 9c0 1.452.348 2.827.957 4.042l3.007-2.332z" fill="#FBBC05"/>
      <path d="M9 3.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C13.463.891 11.426 0 9 0A8.997 8.997 0 0 0 .957 4.958L3.964 7.29C4.672 5.163 6.656 3.58 9 3.58z" fill="#EA4335"/>
    </svg>
  );
}

type FirstRunMode = 'choice' | 'local-setup' | 'cloud-link';

function LocalLoginShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-svh flex items-center justify-center bg-zinc-50 dark:bg-[#050505]">
      <div className="w-full max-w-md p-8 bg-white dark:bg-zinc-900 rounded-xl shadow-lg border border-zinc-200 dark:border-zinc-800">
        <div className="flex justify-center mb-6">
          <ArchiOfficeLogo size={48} />
        </div>
        {children}
      </div>
    </div>
  );
}

function FirstRunChoice({ onChoose }: { onChoose: (mode: FirstRunMode) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <h2 className="text-2xl font-bold text-center text-zinc-900 dark:text-white mb-1">
        {t('login_choice_title')}
      </h2>
      <div className="space-y-3 mt-6">
        <button
          type="button"
          onClick={() => onChoose('local-setup')}
          className="w-full flex items-start gap-3 p-4 border border-zinc-300 dark:border-zinc-700 rounded-lg hover:border-blue-500 dark:hover:border-blue-500 text-left transition-colors"
        >
          <IconDeviceDesktop size={22} className="mt-0.5 flex-shrink-0 text-blue-600" />
          <div>
            <div className="font-medium text-zinc-900 dark:text-white">{t('login_choice_local_title')}</div>
            <div className="text-sm text-zinc-500 dark:text-zinc-400">{t('login_choice_local_desc')}</div>
          </div>
        </button>
        <button
          type="button"
          onClick={() => onChoose('cloud-link')}
          className="w-full flex items-start gap-3 p-4 border border-zinc-300 dark:border-zinc-700 rounded-lg hover:border-blue-500 dark:hover:border-blue-500 text-left transition-colors"
        >
          <IconCloud size={22} className="mt-0.5 flex-shrink-0 text-blue-600" />
          <div>
            <div className="font-medium text-zinc-900 dark:text-white">{t('login_choice_cloud_title')}</div>
            <div className="text-sm text-zinc-500 dark:text-zinc-400">{t('login_choice_cloud_desc')}</div>
          </div>
        </button>
      </div>
    </>
  );
}

function LocalSetupForm({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const [agencyName, setAgencyName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (password !== confirmPassword) {
      setError(t('login_local_setup_password_hint'));
      return;
    }
    setLoading(true);
    try {
      await localSetup(agencyName, password);
      window.location.href = '/';
    } catch (err: any) {
      setError(err.message);
      setLoading(false);
    }
  };

  return (
    <>
      <h2 className="text-2xl font-bold text-center text-zinc-900 dark:text-white mb-1">
        {t('login_local_setup_title')}
      </h2>
      <p className="text-sm text-center text-zinc-500 dark:text-zinc-400 mb-6">
        {t('login_local_setup_subtitle')}
      </p>
      <form onSubmit={handleSetup} className="space-y-4">
        <div>
          <label htmlFor="setup-agency" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
            {t('login_local_setup_agency_label')}
          </label>
          <input id="setup-agency"
            type="text"
            value={agencyName}
            onChange={(e) => setAgencyName(e.target.value)}
            className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
            required
            autoFocus
          />
        </div>
        <div>
          <label htmlFor="setup-password" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">{t('password')}</label>
          <input id="setup-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
            minLength={8}
            required
          />
          <p className="text-xs text-zinc-400 mt-1">{t('login_local_setup_password_hint')}</p>
        </div>
        <div>
          <label htmlFor="setup-password-confirm" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">{t('reset_password_confirm_label')}</label>
          <input id="setup-password-confirm"
            type="password"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
            minLength={8}
            required
          />
        </div>
        {error && <p className="text-sm text-red-500 text-center">{error}</p>}
        <button
          type="submit"
          disabled={loading}
          className="w-full py-2 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium rounded-lg transition-colors"
        >
          {t('login_local_setup_submit')}
        </button>
        <button type="button" onClick={onBack} className="w-full text-sm text-zinc-500 hover:underline">
          {t('login_choice_back')}
        </button>
      </form>
    </>
  );
}

function CloudLinkForm({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [localPassword, setLocalPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const captcha = useCaptcha();
  // Compte protégé par TOTP : le serveur a répondu par un défi, on attend le code.
  const [mfaTicket, setMfaTicket] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState('');

  const abandonMfa = () => {
    setMfaTicket(null);
    setMfaCode('');
    setError(null);
    // Le défi emporte le mot de passe vérifié : on recommence, avec un nouveau jeton Turnstile.
    captcha.reset();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const result = await cloudLink(
        email,
        password,
        localPassword,
        captcha.token,
        mfaTicket ? { ticket: mfaTicket, code: mfaCode } : undefined,
      );
      if (isCloudMfaChallenge(result)) {
        setMfaTicket(result.mfa_ticket);
        setMfaCode('');
        setLoading(false);
        return;
      }
      navigate(`/cloud-import-progress?jobId=${result.importJobId}`);
    } catch (err: any) {
      setError(err.message);
      setLoading(false);
      if (mfaTicket) {
        // Défi périmé ou épuisé : retour à la saisie du mot de passe.
        if (/expir|tentatives/i.test(err.message || '')) {
          abandonMfa();
          setError(err.message);
        } else {
          setMfaCode('');
        }
      } else {
        // Un jeton Turnstile n'est utilisable qu'une fois : nouveau défi.
        captcha.reset();
      }
    }
  };

  if (mfaTicket) {
    return (
      <>
        <h2 className="text-2xl font-bold text-center text-zinc-900 dark:text-white mb-1">
          {t('cloud_link_title')}
        </h2>
        <div className="mt-6 flex justify-center">
          <CloudMfaStep
            code={mfaCode}
            error={error}
            busy={loading}
            onCodeChange={setMfaCode}
            onSubmit={handleSubmit}
            onCancel={abandonMfa}
          />
        </div>
      </>
    );
  }

  return (
    <>
      <h2 className="text-2xl font-bold text-center text-zinc-900 dark:text-white mb-1">
        {t('cloud_link_title')}
      </h2>
      <form onSubmit={handleSubmit} className="space-y-4 mt-6">
        <div>
          <label htmlFor="link-email" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
            {t('cloud_link_email_label')}
          </label>
          <input id="link-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
            required
            autoFocus
          />
        </div>
        <div>
          <label htmlFor="link-password" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">{t('password')}</label>
          <input id="link-password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
            required
          />
        </div>
        <div>
          <label htmlFor="link-local-password" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
            {t('cloud_link_local_password_label')}
          </label>
          <input id="link-local-password"
            type="password"
            value={localPassword}
            onChange={(e) => setLocalPassword(e.target.value)}
            className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
            minLength={8}
            required
          />
          <p className="text-xs text-zinc-400 mt-1">{t('cloud_link_local_password_hint')}</p>
        </div>
        <TurnstileField captcha={captcha} />
        {error && <p className="text-sm text-red-500 text-center">{error}</p>}
        <button
          type="submit"
          disabled={loading || (captcha.enabled && !captcha.token)}
          className="w-full py-2 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium rounded-lg transition-colors"
        >
          {t('cloud_link_submit')}
        </button>
        <button type="button" onClick={onBack} className="w-full text-sm text-zinc-500 hover:underline">
          {t('login_choice_back')}
        </button>
      </form>
    </>
  );
}

function LocalLogin() {
  const { t } = useTranslation();
  const [checkingStatus, setCheckingStatus] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [firstRunMode, setFirstRunMode] = useState<FirstRunMode>('choice');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    Promise.all([checkLocalStatus(), checkCloudLinkStatus()])
      .then(([localStatus, cloudStatus]) => {
        // A cloud-linked install also has a local account (provisioned
        // during cloud-link) — either flag being true means first-run is over.
        setConfigured(localStatus.configured || cloudStatus.linked);
      })
      .catch(() => setConfigured(false))
      .finally(() => setCheckingStatus(false));
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await localSignIn(password);
      window.location.href = '/';
    } catch (err: any) {
      setError(err.message);
      setLoading(false);
    }
  };

  if (checkingStatus) return null;

  if (configured) {
    return (
      <LocalLoginShell>
        <h2 className="text-2xl font-bold text-center text-zinc-900 dark:text-white mb-8">
          {t('login_local_title')}
        </h2>
        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label htmlFor="local-login-password" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">{t('password')}</label>
            <input id="local-login-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
              required
              autoFocus
            />
          </div>
          {error && <p className="text-sm text-red-500 text-center">{error}</p>}
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium rounded-lg transition-colors"
          >
            {t('login_local_submit')}
          </button>
        </form>
      </LocalLoginShell>
    );
  }

  return (
    <LocalLoginShell>
      {firstRunMode === 'choice' && <FirstRunChoice onChoose={setFirstRunMode} />}
      {firstRunMode === 'local-setup' && <LocalSetupForm onBack={() => setFirstRunMode('choice')} />}
      {firstRunMode === 'cloud-link' && <CloudLinkForm onBack={() => setFirstRunMode('choice')} />}
    </LocalLoginShell>
  );
}

export default function Login() {
  if (isOfflineBuild()) return <LocalLogin />;
  return <CloudLogin />;
}

function MfaChallengeForm({ onVerified, onCancel }: { onVerified: () => void; onCancel: () => Promise<void> }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const { t } = useTranslation();
  // Parcours de secours : code envoyé par e-mail quand l'application TOTP est inaccessible
  // (server/mfaEmailRecovery.ts). Réservé à cet écran : la personne est déjà en aal1.
  const [recovering, setRecovering] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { data: factors, error: factorsErr } = await supabase.auth.mfa.listFactors();
      if (factorsErr) throw factorsErr;
      const factor = factors?.totp?.[0];
      if (!factor) throw new Error('Aucun facteur de double authentification trouvé.');
      const { error: verifyErr } = await supabase.auth.mfa.challengeAndVerify({ factorId: factor.id, code: code.trim() });
      if (verifyErr) throw verifyErr;
      onVerified();
    } catch (err: any) {
      setError(err?.message || 'Code invalide. Réessayez.');
      setLoading(false);
    }
  };

  if (recovering) return <MfaEmailRecovery onBack={() => setRecovering(false)} />;

  return (
    <div className="min-h-svh flex items-center justify-center bg-zinc-50 dark:bg-[#050505]">
      <div className="w-full max-w-md p-8 bg-white dark:bg-zinc-900 rounded-xl shadow-lg border border-zinc-200 dark:border-zinc-800">
        <div className="flex justify-center mb-6">
          <ArchiOfficeLogo size={48} />
        </div>
        <h2 className="text-2xl font-bold text-center text-zinc-900 dark:text-white mb-1">Double authentification</h2>
        <p className="text-sm text-center text-zinc-500 dark:text-zinc-400 mb-6">
          Saisissez le code généré par votre application d'authentification.
        </p>
        <form onSubmit={handleSubmit} className="space-y-4">
          <input
            type="text"
            inputMode="numeric"
            aria-label="Code de double authentification"
            autoComplete="one-time-code"
            value={code}
            onChange={e => setCode(e.target.value)}
            maxLength={6}
            autoFocus
            className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none tracking-widest text-center font-mono text-lg"
            placeholder="000000"
            required
          />
          {error && <p className="text-sm text-red-500 text-center">{error}</p>}
          <button
            type="submit"
            disabled={loading || code.trim().length < 6}
            className="w-full py-2 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium rounded-lg transition-colors"
          >
            {loading ? 'Vérification...' : 'Vérifier'}
          </button>
          <button type="button" onClick={() => setRecovering(true)} className="w-full text-sm text-zinc-500 hover:underline">
            {t('mfa_recovery_link')}
          </button>
          <button type="button" onClick={() => void onCancel()} className="w-full text-sm text-zinc-500 hover:underline">
            Se connecter avec un autre compte
          </button>
        </form>
      </div>
    </div>
  );
}

function CloudLogin() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  // Captcha actif seulement si une clé de site est configurée. Sans elle (ou en
  // build hors-ligne, qui n'utilise pas CloudLogin), aucun widget n'est chargé.
  const captchaEnabled = TURNSTILE_SITE_KEY !== '';
  const [captchaToken, setCaptchaToken] = useState<string | undefined>();
  const [captchaResetKey, setCaptchaResetKey] = useState(0);
  const [tenantBranding, setTenantBranding] = useState<{ name: string; logoUrl: string | null } | null>(null);
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { currentUser, mfaRequired } = useUser();

  useEffect(() => {
    const slug = getSubdomain();
    if (!slug) return;
    fetch(`/api/public/tenant/${slug}`)
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (data) setTenantBranding({ name: data.name, logoUrl: data.logoUrl }); })
      .catch(() => {});
  }, []);

  // currentUser only ever becomes non-null once UserContext's own AAL check
  // (see UserContext.tsx's mfaRequired) has cleared — for a password sign-in
  // with no MFA enrolled that happens almost immediately; for one that does,
  // only after MfaChallengeForm below completes it. Either way, this one
  // effect is the single place that leaves /login, so it also covers the
  // Google OAuth redirect-back (which lands on "/", gets bounced here by
  // ProtectedLayout while mfaRequired is true, and never calls handleSubmit
  // at all) with the same code path as password sign-in.
  useEffect(() => {
    if (currentUser) navigate('/');
  }, [currentUser, navigate]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (captchaEnabled && !captchaToken) {
      setError('Veuillez valider la vérification de sécurité avant de vous connecter.');
      return;
    }
    setLoading(true);

    const { error: authError } = await supabase.auth.signInWithPassword({
      email,
      password,
      options: captchaToken ? { captchaToken } : undefined,
    });

    if (authError) {
      setError(authError.message);
      setLoading(false);
      // Un jeton Turnstile n'est utilisable qu'une fois : on force un nouveau défi.
      setCaptchaToken(undefined);
      setCaptchaResetKey(k => k + 1);
      return;
    }
    setLoading(false);
    // Navigation (or the MFA challenge below) is driven reactively by
    // UserContext once its auth-state listener has processed this sign-in —
    // see the effect above.
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setGoogleLoading(true);

    const { error: authError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        // Left as "/" (not e.g. "/login") deliberately — redirectTo has to
        // match an allow-listed URL in the Supabase project's Auth
        // settings, which this codebase doesn't control. A Google sign-in
        // that still needs its TOTP challenge lands on "/" the same as
        // before; ProtectedLayout's mfaRequired check (see its comment)
        // sends it to /login instead of the public Landing page from there.
        redirectTo: `${window.location.origin}/`,
      },
    });

    if (authError) {
      setError(authError.message);
      setGoogleLoading(false);
    }
    // Pas de navigate() ici — Supabase redirige vers Google puis revient sur l'app
  };

  if (mfaRequired) {
    return (
      <MfaChallengeForm
        // No-op: verifying flips UserContext's mfaRequired to false and
        // populates currentUser (see its doc comment), which the effect
        // above turns into the actual navigate('/').
        onVerified={() => {}}
        onCancel={async () => { await supabase.auth.signOut(); setPassword(''); }}
      />
    );
  }

  return (
    <div className="min-h-svh flex items-center justify-center bg-zinc-50 dark:bg-[#050505]">
      <div className="w-full max-w-md p-8 bg-white dark:bg-zinc-900 rounded-xl shadow-lg border border-zinc-200 dark:border-zinc-800">
        <div className="flex justify-center mb-6">
          {tenantBranding?.logoUrl ? (
            <img src={tenantBranding.logoUrl} alt={tenantBranding.name} className="h-14 max-w-[200px] object-contain" />
          ) : (
            <ArchiOfficeLogo size={48} />
          )}
        </div>
        <h2 className={`text-2xl font-bold text-center text-zinc-900 dark:text-white ${tenantBranding ? 'mb-1' : 'mb-8'}`}>
          {tenantBranding ? tenantBranding.name : t('login_welcome')}
        </h2>
        {tenantBranding && (
          <p className="text-sm text-center text-zinc-500 dark:text-zinc-400 mb-6">Connectez-vous à votre espace</p>
        )}

        {/* Bouton Google */}
        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={googleLoading || loading}
          className="w-full flex items-center justify-center gap-3 py-2.5 px-4 bg-white dark:bg-zinc-800 border border-zinc-300 dark:border-zinc-600 hover:bg-zinc-50 dark:hover:bg-zinc-700 disabled:opacity-50 text-zinc-700 dark:text-zinc-200 font-medium rounded-lg transition-colors mb-4"
        >
          <GoogleIcon />
          {googleLoading ? 'Redirection...' : 'Continuer avec Google'}
        </button>

        <div className="flex items-center gap-3 mb-4">
          <div className="flex-1 h-px bg-zinc-200 dark:bg-zinc-700" />
          <span className="text-xs text-zinc-400">ou</span>
          <div className="flex-1 h-px bg-zinc-200 dark:bg-zinc-700" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="cloud-login-email" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">{t('email')}</label>
            <input id="cloud-login-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
              required
            />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="cloud-login-password" className="block text-sm font-medium text-zinc-700 dark:text-zinc-300">{t('password')}</label>
              <Link to="/forgot-password" className="text-xs text-blue-600 hover:underline font-medium">
                {t('login_forgot_password')}
              </Link>
            </div>
            <input id="cloud-login-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
              required
            />
          </div>
          {captchaEnabled && (
            <Suspense fallback={null}>
              <TurnstileWidget key={captchaResetKey} onToken={setCaptchaToken} />
            </Suspense>
          )}
          {error && (
            <p className="text-sm text-red-500 text-center">{error}</p>
          )}
          <button
            type="submit"
            disabled={loading || googleLoading || (captchaEnabled && !captchaToken)}
            className="w-full py-2 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium rounded-lg transition-colors"
          >
            {loading ? 'Connexion...' : t('login_enter')}
          </button>

          <p className="text-center text-sm text-zinc-500 dark:text-zinc-400 pt-2">
            Pas encore de compte ?{' '}
            <Link to="/register" className="text-blue-600 hover:underline font-medium">
              Créer votre cabinet
            </Link>
          </p>
        </form>
        <p className="text-center text-xs text-zinc-400 dark:text-zinc-600 mt-6">
          <Link to="/privacy" className="hover:underline">Politique de confidentialité</Link>
          {' · '}
          <Link to="/terms" className="hover:underline">Conditions d'utilisation</Link>
        </p>
      </div>
    </div>
  );
}
