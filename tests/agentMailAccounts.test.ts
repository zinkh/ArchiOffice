// Couche outil messagerie des agents IA (mailTools.ts) après le support
// multi-comptes : detectMailProvider() (une requête par fournisseur, ordre
// figé) a été remplacé par resolveMailAccount(), qui interroge
// GET /api/mail/accounts une seule fois et choisit le compte par défaut ou
// celui nommé explicitement (`compte`). Comme agentInterop.test.ts, ces
// tests stubbent global.fetch plutôt que de faire tourner un vrai serveur.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveMailAccount, executeMailTool } from '../packages/archioffice-agents/src/server/mailTools';

afterEach(() => { vi.unstubAllGlobals(); });

const ACCOUNTS = [
  { id: 'acc-agence', provider: 'infomaniak' as const, authType: 'imap' as const, email: 'contact@aazs.fr', displayName: 'Agence', isDefault: true, hasSmtp: true },
  { id: 'acc-perso', provider: 'google' as const, authType: 'oauth' as const, email: 'perso@gmail.test', displayName: null, isDefault: false, hasSmtp: false },
];

function stubAccountsFetch(accounts = ACCOUNTS, extra?: (url: string, opts: any) => any) {
  vi.stubGlobal('fetch', vi.fn(async (url: any, opts: any) => {
    const u = String(url);
    if (u.endsWith('/api/mail/accounts')) {
      return { ok: true, json: async () => accounts } as any;
    }
    if (extra) {
      const res = extra(u, opts);
      if (res) return res;
    }
    throw new Error('Unexpected fetch url: ' + u);
  }));
}

describe('resolveMailAccount', () => {
  it("choisit le défaut quand aucun compte n'est nommé", async () => {
    stubAccountsFetch();
    const account = await resolveMailAccount('http://local', { authorization: 'Bearer t' }, undefined);
    expect(account?.id).toBe('acc-agence');
  });

  it('choisit le compte dont l\'adresse ou le nom correspond à l\'indice', async () => {
    stubAccountsFetch();
    const account = await resolveMailAccount('http://local', { authorization: 'Bearer t' }, 'perso@gmail.test');
    expect(account?.id).toBe('acc-perso');
  });

  it('retombe sur le défaut si l\'indice ne correspond à rien', async () => {
    stubAccountsFetch();
    const account = await resolveMailAccount('http://local', { authorization: 'Bearer t' }, 'inconnu@example.test');
    expect(account?.id).toBe('acc-agence');
  });

  it('renvoie null sans aucun compte connecté', async () => {
    stubAccountsFetch([]);
    const account = await resolveMailAccount('http://local', { authorization: 'Bearer t' });
    expect(account).toBeNull();
  });
});

describe('executeMailTool — search_emails / list_emails passent accountId au compte résolu', () => {
  it('interroge la route IMAP avec l\'accountId du compte par défaut', async () => {
    let calledUrl = '';
    stubAccountsFetch(ACCOUNTS, (u) => {
      if (u.includes('/api/mail/imap/search')) { calledUrl = u; return { ok: true, json: async () => [] } as any; }
      return null;
    });
    const outcome = await executeMailTool('http://local', { authorization: 'Bearer t' }, 'search_emails', { query: 'devis' }, false);
    expect(calledUrl).toContain('accountId=acc-agence');
    expect((outcome.response as any).compte).toBe('contact@aazs.fr');
  });

  it('interroge Gmail avec l\'accountId du compte nommé explicitement', async () => {
    let calledUrl = '';
    stubAccountsFetch(ACCOUNTS, (u) => {
      if (u.includes('/api/gmail/messages')) { calledUrl = u; return { ok: true, json: async () => ({ messages: [], nextPageToken: null }) } as any; }
      return null;
    });
    const outcome = await executeMailTool('http://local', { authorization: 'Bearer t' }, 'list_emails', { compte: 'perso' }, false);
    expect(calledUrl).toContain('accountId=acc-perso');
    expect((outcome.response as any).compte).toBe('perso@gmail.test');
  });
});

describe('executeMailTool — send_email', () => {
  it('le brouillon de confirmation nomme le compte résolu', async () => {
    stubAccountsFetch();
    const outcome = await executeMailTool('http://local', { authorization: 'Bearer t' }, 'send_email', { to: 'x@y.z', subject: 'S', body: 'B' }, true);
    expect((outcome.response as any).draft.from).toBe('contact@aazs.fr');
  });

  it("envoie via /api/send-email avec accountId pour un compte IMAP (l'aiguillage SMTP se fait côté serveur)", async () => {
    let calledUrl = '';
    let calledBody: any = null;
    stubAccountsFetch(ACCOUNTS, (u, opts) => {
      if (u.endsWith('/api/send-email')) { calledUrl = u; calledBody = JSON.parse(opts.body); return { ok: true, json: async () => ({ id: 'sent-1' }) } as any; }
      return null;
    });
    const outcome = await executeMailTool('http://local', { authorization: 'Bearer t' }, 'send_email', { to: 'x@y.z', subject: 'S', body: 'B', confirm: true }, true);
    expect(calledUrl).toContain('/api/send-email');
    expect(calledBody.accountId).toBe('acc-agence');
    expect((outcome.response as any).success).toBe(true);
  });

  it('refuse sans capacité mailSend même avec confirm', async () => {
    stubAccountsFetch();
    const outcome = await executeMailTool('http://local', { authorization: 'Bearer t' }, 'send_email', { to: 'x@y.z', subject: 'S', body: 'B', confirm: true }, false);
    expect((outcome.response as any).error).toMatch(/pas activé/i);
  });
});

describe('executeMailTool — update_draft / list_drafts', () => {
  const auth = { authorization: 'Bearer t' };
  const current = { id: 'd1', to: 'service.urbanisme@nancy.fr', cc: '', subject: 'Demande de rendez-vous', text: 'Bonjour,\nCorps initial.' };

  it('ne change que le destinataire et reprend objet et corps existants', async () => {
    let put: any = null;
    stubAccountsFetch(ACCOUNTS, (u, opts) => {
      if (u.includes('/api/mail/drafts/d1') && opts?.method === 'PUT') { put = JSON.parse(opts.body); return { ok: true, json: async () => ({ success: true, id: 'd1' }) }; }
      if (u.includes('/api/mail/drafts/d1')) return { ok: true, json: async () => current };
    });
    const out = await executeMailTool('http://local', auth, 'update_draft', { id: 'd1', to: 'urbanisme@nancy.fr' }, false);
    expect(out.response.success).toBe(true);
    expect(put).toMatchObject({ to: 'urbanisme@nancy.fr', subject: current.subject, text: current.text, account_id: 'acc-agence' });
    expect(out.response.apres).toMatchObject({ to: 'urbanisme@nancy.fr' });
  });

  it("refuse sans id, sans champ à modifier, et sur retour à la ligne, sans rien écrire", async () => {
    stubAccountsFetch();
    expect((await executeMailTool('http://local', auth, 'update_draft', {}, false)).response.error).toMatch(/id/);
    expect((await executeMailTool('http://local', auth, 'update_draft', { id: 'd1' }, false)).response.error).toMatch(/Rien à modifier/);
    stubAccountsFetch(ACCOUNTS, (u, opts) => {
      if (opts?.method === 'PUT') throw new Error('ne doit pas écrire');
      if (u.includes('/api/mail/drafts/d1')) return { ok: true, json: async () => current };
    });
    const out = await executeMailTool('http://local', auth, 'update_draft', { id: 'd1', to: 'a@b.fr\nbcc: x@y.fr' }, false);
    expect(out.response.error).toMatch(/Caractères invalides/);
  });

  it('rend un message clair quand le brouillon est introuvable, sans écrire', async () => {
    stubAccountsFetch(ACCOUNTS, (u, opts) => {
      if (opts?.method === 'PUT') throw new Error('ne doit pas écrire');
      if (u.includes('/api/mail/drafts/zz')) return { ok: false, status: 404, json: async () => ({ error: 'Brouillon introuvable' }) };
    });
    const out = await executeMailTool('http://local', auth, 'update_draft', { id: 'zz', subject: 'x' }, false);
    expect(String(out.response.error)).toMatch(/list_drafts/);
  });

  it('list_drafts rend les brouillons du compte résolu', async () => {
    let url = '';
    stubAccountsFetch(ACCOUNTS, (u) => { if (u.includes('/api/mail/drafts?')) { url = u; return { ok: true, json: async () => [{ id: 'd1', to: 'a@b.fr', subject: 'S', snippet: '', date: null }] }; } });
    const out = await executeMailTool('http://local', auth, 'list_drafts', {}, false);
    expect(url).toContain('account_id=acc-agence');
    expect(out.response.count).toBe(1);
  });
});
