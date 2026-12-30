// Banc de diagnostic exclusivement local : vraie application, session fictive au niveau SDK.
// Aucune route d'authentification distante, aucun compte ni jeton réel.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { supabase } from '../../src/lib/supabase';
import '../../src/index.css';

if (!['127.0.0.1', 'localhost'].includes(location.hostname)) throw new Error('Fixture locale uniquement');
const params = new URLSearchParams(location.search);
const section = params.get('section') || 'INFOS';
const user = {
  id: '00000000-0000-4000-8000-000000000001', email: 'architecte@example.invalid',
  user_metadata: { name: 'Architecte fictif', role: 'Architecte' },
  app_metadata: { system_role: 'admin' }, aud: 'authenticated',
  created_at: '2026-01-01T00:00:00Z', factors: [],
};
const session = { access_token: 'fixture-sans-jeton-reel', refresh_token: 'fixture-sans-jeton-reel',
  expires_at: Math.floor(Date.now() / 1000) + 3600, expires_in: 3600, token_type: 'bearer', user };
// Simuler seulement la frontière SDK avant l'import de l'application et de ses abonnements.
Object.assign(supabase.auth, {
  onAuthStateChange: (callback: (event: string, value: typeof session) => unknown) => {
    let active = true;
    queueMicrotask(() => { if (active) void callback('INITIAL_SESSION', session); });
    return { data: { subscription: { unsubscribe: () => { active = false; } } } };
  },
  getSession: async () => ({ data: { session }, error: null }),
  getUser: async () => ({ data: { user }, error: null }),
});
Object.assign(supabase.auth.mfa, {
  getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: 'aal2', nextLevel: 'aal2', currentAuthenticationMethods: [] }, error: null }),
});
await import('../../src/lib/authInterceptor');
const [{ default: App }, { i18nReady }] = await Promise.all([import('../../src/App'), import('../../src/i18n')]);
await i18nReady;
const route = section === 'TVA' ? '/invoices/tva' : '/projects/affaire-fictive' + (section === 'INFOS' ? '' : '?tab=' + encodeURIComponent(section));
history.replaceState(null, '', route);
createRoot(document.getElementById('root')!).render(<MotionConfig reducedMotion="always"><App /></MotionConfig>);
