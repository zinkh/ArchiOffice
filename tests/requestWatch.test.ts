import { describe, it, expect, beforeEach } from 'vitest';
import { createRequestWatch, describeAlert, type WatchAlert } from '../server/requestWatch';

const U1 = '11111111-1111-4111-8111-111111111111';

function setup(limits: Partial<Parameters<typeof createRequestWatch>[0]['limits']> = {}) {
  let t = 1_000_000;
  const alerts: WatchAlert[] = [];
  const watch = createRequestWatch({
    limits: { perMinute: 10, perHour: 100, distinctIds10Min: 20, authFailures15Min: 5, warnRatio: 0.5, ...limits },
    onAlert: a => alerts.push(a),
    now: () => t,
  });
  return { watch, alerts, advance: (ms: number) => { t += ms; } };
}

describe('requestWatch : volume', () => {
  let ctx: ReturnType<typeof setup>;
  beforeEach(() => { ctx = setup(); });

  it('laisse passer un usage normal sans alerte', () => {
    for (let i = 0; i < 4; i++) {
      expect(ctx.watch.record({ subject: U1, tenantId: 't1', path: '/api/projects' }).allowed).toBe(true);
    }
    expect(ctx.alerts).toHaveLength(0);
  });

  it('alerte à mi-plafond SANS bloquer', () => {
    for (let i = 0; i < 5; i++) ctx.watch.record({ subject: U1, tenantId: 't1', path: '/api/projects' });
    expect(ctx.alerts).toHaveLength(1);
    expect(ctx.alerts[0]).toMatchObject({ kind: 'minute', level: 'warning', subject: U1, tenantId: 't1' });
    expect(ctx.watch.record({ subject: U1, tenantId: 't1', path: '/api/projects' }).allowed).toBe(true);
  });

  it('refuse au plafond par minute avec un délai, et alerte une seule fois', () => {
    let last: ReturnType<typeof ctx.watch.record> = { allowed: true };
    for (let i = 0; i < 30; i++) last = ctx.watch.record({ subject: U1, tenantId: 't1', path: '/api/projects' });
    expect(last.allowed).toBe(false);
    expect(last.kind).toBe('minute');
    expect(last.retryAfterSeconds).toBeGreaterThan(0);
    expect(ctx.alerts.filter(a => a.level === 'blocked')).toHaveLength(1);
  });

  it('rouvre après la fenêtre d\'une minute', () => {
    for (let i = 0; i < 12; i++) ctx.watch.record({ subject: U1, tenantId: null, path: '/api/x' });
    expect(ctx.watch.record({ subject: U1, tenantId: null, path: '/api/x' }).allowed).toBe(false);
    ctx.advance(61_000);
    expect(ctx.watch.record({ subject: U1, tenantId: null, path: '/api/x' }).allowed).toBe(true);
  });

  it('compte chaque identité séparément', () => {
    for (let i = 0; i < 12; i++) ctx.watch.record({ subject: U1, tenantId: null, path: '/api/x' });
    expect(ctx.watch.record({ subject: 'autre', tenantId: null, path: '/api/x' }).allowed).toBe(true);
  });

  it('refuse un volume horaire même étalé sous le plafond par minute', () => {
    let blocked = false;
    for (let i = 0; i < 110 && !blocked; i++) {
      blocked = !ctx.watch.record({ subject: U1, tenantId: null, path: '/api/x' }).allowed;
      ctx.advance(7_000);
    }
    expect(blocked).toBe(true);
    expect(ctx.alerts.some(a => a.kind === 'hour' && a.level === 'blocked')).toBe(true);
  });

  it('le multiplicateur relève les plafonds (appareil desktop)', () => {
    for (let i = 0; i < 30; i++) {
      expect(ctx.watch.record({ subject: 'dev', tenantId: null, path: '/api/x', multiplier: 5 }).allowed).toBe(true);
    }
  });
});

describe('requestWatch : énumération d\'identifiants', () => {
  it('bloque le parcours de nombreux identifiants distincts, même à faible débit', () => {
    const { watch, alerts, advance } = setup({ perMinute: 10_000, perHour: 100_000 });
    let blocked: ReturnType<typeof watch.record> | null = null;
    for (let i = 0; i < 40 && !blocked; i++) {
      const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
      const v = watch.record({ subject: U1, tenantId: 't1', path: `/api/projects/${id}` });
      if (!v.allowed) blocked = v;
      advance(1_000);
    }
    expect(blocked?.kind).toBe('enumeration');
    expect(alerts.some(a => a.kind === 'enumeration' && a.level === 'blocked')).toBe(true);
  });

  it('ne s\'inquiète pas de la relecture répétée du même dossier', () => {
    const { watch, alerts } = setup({ perMinute: 10_000, perHour: 100_000 });
    for (let i = 0; i < 200; i++) {
      expect(watch.record({ subject: U1, tenantId: null, path: `/api/projects/${U1}` }).allowed).toBe(true);
    }
    expect(alerts).toHaveLength(0);
  });
});

describe('requestWatch : jetons invalides par IP', () => {
  it('bloque une IP après trop de jetons invalides et alerte', () => {
    const { watch, alerts } = setup();
    for (let i = 0; i < 5; i++) watch.recordAuthFailure('ip:1.2.3.4', '/api/projects');
    expect(watch.isAuthBlocked('ip:1.2.3.4').allowed).toBe(true);
    watch.recordAuthFailure('ip:1.2.3.4', '/api/projects');
    const v = watch.isAuthBlocked('ip:1.2.3.4');
    expect(v.allowed).toBe(false);
    expect(v.kind).toBe('auth_failures');
    expect(alerts.some(a => a.kind === 'auth_failures' && a.level === 'blocked')).toBe(true);
    expect(watch.isAuthBlocked('ip:9.9.9.9').allowed).toBe(true);
  });

  it('débloque l\'IP après 15 minutes', () => {
    const { watch, advance } = setup();
    for (let i = 0; i < 8; i++) watch.recordAuthFailure('ip:1.2.3.4', '/api/x');
    expect(watch.isAuthBlocked('ip:1.2.3.4').allowed).toBe(false);
    advance(15 * 60_000 + 1);
    expect(watch.isAuthBlocked('ip:1.2.3.4').allowed).toBe(true);
  });
});

describe('requestWatch : robustesse des alertes', () => {
  it('une alerte qui lève une erreur ne casse pas la requête', () => {
    const watch = createRequestWatch({
      limits: { perMinute: 2, perHour: 100, distinctIds10Min: 20, authFailures15Min: 5, warnRatio: 0.5 },
      onAlert: () => { throw new Error('SMTP en panne'); },
    });
    expect(() => { for (let i = 0; i < 5; i++) watch.record({ subject: 's', tenantId: null, path: '/api/x' }); }).not.toThrow();
  });

  it('échappe le HTML des valeurs reprises dans le message', () => {
    const { html, subject } = describeAlert({
      kind: 'minute', level: 'blocked', subject: '<img src=x onerror=1>', tenantId: null, count: 11, limit: 10, path: '/api/<x>',
    });
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;img');
    expect(subject).toContain('Accès bloqué');
  });
});
