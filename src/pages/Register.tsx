import React, { useState, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { IconMailCheck } from '@tabler/icons-react';
import { ArchiOfficeLogo } from '../components/ArchiOfficeLogo';
import { TURNSTILE_SITE_KEY, TurnstileWidget } from '../lib/turnstile';
import { trackSignup } from '../lib/analytics';

export default function Register() {
  const captchaEnabled = TURNSTILE_SITE_KEY !== '';
  const [captchaToken, setCaptchaToken] = useState<string | undefined>();
  const [captchaResetKey, setCaptchaResetKey] = useState(0);
  const [form, setForm] = useState({
    cabinet_name: '',
    slug: '',
    admin_name: '',
    email: '',
    password: '',
    confirm_password: '',
  });
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirmationSent, setConfirmationSent] = useState<{ email: string; emailSent: boolean } | null>(null);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setForm(prev => ({
      ...prev,
      [name]: value,
      // Auto-générer le slug depuis le nom du cabinet
      ...(name === 'cabinet_name' ? { slug: value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '') } : {}),
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (form.password !== form.confirm_password) {
      setError('Les mots de passe ne correspondent pas.');
      return;
    }
    if (form.password.length < 8) {
      setError('Le mot de passe doit contenir au moins 8 caractères.');
      return;
    }
    if (!consent) {
      setError('Vous devez accepter la politique de confidentialité et les CGU pour créer un compte.');
      return;
    }
    if (captchaEnabled && !captchaToken) {
      setError('Veuillez valider la vérification de sécurité.');
      return;
    }

    setLoading(true);

    const res = await fetch('/api/public/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        cabinet_name: form.cabinet_name,
        slug: form.slug,
        admin_name: form.admin_name,
        email: form.email,
        password: form.password,
        consent: true,
        captchaToken,
      }),
    });

    const data = await res.json();

    if (!res.ok) {
      setError(data.error || 'Erreur lors de l\'inscription.');
      setLoading(false);
      // Un jeton Turnstile n'est utilisable qu'une fois : on force un nouveau défi.
      setCaptchaToken(undefined);
      setCaptchaResetKey(k => k + 1);
      return;
    }

    // Le jeton de l'inscription est consommé : l'écran de confirmation affiche
    // son propre widget pour le renvoi de l'email.
    setCaptchaToken(undefined);
    // Le compte est créé mais l'email n'est pas encore confirmé — on ne
    // connecte plus automatiquement, il faut d'abord cliquer le lien reçu.
    setConfirmationSent({ email: form.email, emailSent: !!data.emailSent });
    trackSignup();
    setLoading(false);
  };

  const handleResend = async () => {
    if (!confirmationSent) return;
    if (captchaEnabled && !captchaToken) {
      setError('Veuillez valider la vérification de sécurité.');
      return;
    }
    setError(null);
    setResending(true);
    setResent(false);
    try {
      const res = await fetch('/api/public/resend-confirmation', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: confirmationSent.email, captchaToken }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || 'Erreur lors du renvoi de l\'email.');
      } else {
        setResent(true);
      }
    } catch {
      setError('Erreur lors du renvoi de l\'email.');
    } finally {
      setResending(false);
      // Un jeton Turnstile n'est utilisable qu'une fois : nouveau défi pour un éventuel nouveau renvoi.
      setCaptchaToken(undefined);
      setCaptchaResetKey(k => k + 1);
    }
  };

  if (confirmationSent) {
    return (
      <div className="min-h-svh flex items-center justify-center bg-zinc-50 dark:bg-[#050505] py-12">
        <div className="w-full max-w-lg p-8 bg-white dark:bg-zinc-900 rounded-xl shadow-lg border border-zinc-200 dark:border-zinc-800 text-center">
          <div className="flex justify-center mb-6">
            <div className="w-12 h-12 bg-blue-600 rounded flex items-center justify-center text-white">
              <IconMailCheck size={28} />
            </div>
          </div>
          <h2 className="text-2xl font-bold text-zinc-900 dark:text-white mb-2">Vérifiez votre email</h2>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 mb-1">
            Votre cabinet a été créé. Un email de confirmation a été envoyé à{' '}
            <span className="font-medium text-zinc-700 dark:text-zinc-300">{confirmationSent.email}</span>.
          </p>
          <p className="text-sm text-zinc-500 dark:text-zinc-400 mb-6">
            Cliquez sur le lien reçu pour activer votre compte avant de vous connecter.
          </p>
          {!confirmationSent.emailSent && (
            <p className="text-sm text-amber-600 dark:text-amber-500 mb-6">
              L'envoi automatique a rencontré un problème — utilisez le bouton ci-dessous pour renvoyer l'email.
            </p>
          )}
          {captchaEnabled && (
            <div className="mb-3">
              <Suspense fallback={null}>
                <TurnstileWidget key={captchaResetKey} onToken={setCaptchaToken} />
              </Suspense>
            </div>
          )}
          {error && <p className="text-sm text-red-500 mb-3">{error}</p>}
          <button
            type="button"
            onClick={handleResend}
            disabled={resending || (captchaEnabled && !captchaToken)}
            className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium rounded-lg transition-colors mb-3"
          >
            {resending ? 'Envoi en cours...' : 'Renvoyer l\'email de confirmation'}
          </button>
          {resent && <p className="text-sm text-green-600 dark:text-green-500 mb-3">Email renvoyé.</p>}
          <Link to="/login" className="text-sm text-blue-600 hover:underline">
            Retour à la connexion
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-svh flex items-center justify-center bg-zinc-50 dark:bg-[#050505] py-12">
      <div className="w-full max-w-lg p-8 bg-white dark:bg-zinc-900 rounded-xl shadow-lg border border-zinc-200 dark:border-zinc-800">
        <div className="flex justify-center mb-6">
          <ArchiOfficeLogo size={48} />
        </div>
        <h2 className="text-2xl font-bold text-center text-zinc-900 dark:text-white mb-2">
          Créer votre cabinet
        </h2>
        <p className="text-center text-sm text-zinc-500 dark:text-zinc-400 mb-8">
          14 jours d'essai gratuit, sans carte bancaire
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
              Nom du cabinet *
            </label>
            <input
              type="text"
              name="cabinet_name"
              value={form.cabinet_name}
              onChange={handleChange}
              placeholder="Dupont Architecture"
              className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
              required
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
              Identifiant URL
            </label>
            <div className="flex items-center rounded-lg border border-zinc-300 dark:border-zinc-700 overflow-hidden focus-within:ring-2 focus-within:ring-blue-500">
              <input
                type="text"
                name="slug"
                value={form.slug}
                onChange={handleChange}
                placeholder="dupont-architecture"
                pattern="[a-z0-9-]+"
                className="flex-1 px-3 py-2 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white outline-none min-w-0"
                required
              />
              <span className="px-3 py-2 bg-zinc-50 dark:bg-zinc-700 text-zinc-400 dark:text-zinc-400 text-sm border-l border-zinc-300 dark:border-zinc-600 whitespace-nowrap">.archioffice.fr</span>
            </div>
            {form.slug && (
              <p className="mt-1 text-xs text-zinc-400">Votre espace : <span className="font-mono text-blue-500">{form.slug}.archioffice.fr</span></p>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
              Votre nom *
            </label>
            <input
              type="text"
              name="admin_name"
              value={form.admin_name}
              onChange={handleChange}
              placeholder="Jean Dupont"
              className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
              required
            />
          </div>

          <div>
            <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
              Email professionnel *
            </label>
            <input
              type="email"
              name="email"
              value={form.email}
              onChange={handleChange}
              placeholder="jean@dupont-archi.fr"
              className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
              required
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                Mot de passe *
              </label>
              <input
                type="password"
                name="password"
                value={form.password}
                onChange={handleChange}
                placeholder="8 caractères min."
                className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
                required
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-zinc-700 dark:text-zinc-300 mb-1">
                Confirmer *
              </label>
              <input
                type="password"
                name="confirm_password"
                value={form.confirm_password}
                onChange={handleChange}
                placeholder="Répéter"
                className="w-full px-3 py-2 border border-zinc-300 dark:border-zinc-700 rounded-lg bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white focus:ring-2 focus:ring-blue-500 outline-none"
                required
              />
            </div>
          </div>

          <label className="flex items-start gap-2 text-sm text-zinc-600 dark:text-zinc-400">
            <input
              type="checkbox"
              checked={consent}
              onChange={e => setConsent(e.target.checked)}
              required
              className="mt-0.5 rounded border-zinc-300 dark:border-zinc-700 text-blue-600 focus:ring-blue-500"
            />
            <span>
              J'accepte la{' '}
              <Link to="/privacy" target="_blank" className="text-blue-600 hover:underline">politique de confidentialité</Link>
              {' '}et les{' '}
              <Link to="/terms" target="_blank" className="text-blue-600 hover:underline">conditions générales d'utilisation</Link>.
            </span>
          </label>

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
            disabled={loading || !consent || (captchaEnabled && !captchaToken)}
            className="w-full py-2.5 px-4 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-medium rounded-lg transition-colors mt-2"
          >
            {loading ? 'Création en cours...' : 'Créer mon cabinet'}
          </button>

          <p className="text-center text-sm text-zinc-500 dark:text-zinc-400">
            Déjà un compte ?{' '}
            <Link to="/login" className="text-blue-600 hover:underline">
              Se connecter
            </Link>
          </p>
        </form>
      </div>
    </div>
  );
}
