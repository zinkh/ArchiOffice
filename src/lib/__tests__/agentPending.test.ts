import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiFetch = vi.fn();
vi.mock('../api', () => ({ apiFetch: (...args: unknown[]) => apiFetch(...args) }));

import {
  badgeLabel, MAX_INDIVIDUAL_TOASTS, planToasts, SUMMARY_COOLDOWN_MS, type PendingMission,
} from '../agentPending';
import {
  getChangesSnapshot, refreshChanges, removeChange, resetChangesStoreForTests, revertChange, validateChange,
} from '../agentChangesStore';
import {
  getPendingSnapshot, refreshPending, removePending, resetPendingStoreForTests, subscribePending,
} from '../agentPendingStore';

const mission = (id: string): PendingMission => ({
  id, agent_id: 'agent-1', agent_name: 'Sophie', project_id: null, instruction: 'Examiner cet échange',
  task_title: `Tâche ${id}`, task_priority: 'high', task_due_date: '2026-12-20', created_at: '2026-12-01T08:00:00.000Z',
});
const NOW = 1_800_000_000_000;

describe('planToasts : quand annoncer une proposition', () => {
  it('ne dit rien quand il n\'y a rien à valider', () => {
    expect(planToasts({ previousIds: null, items: [], count: 0, lastSummaryAt: null, now: NOW })).toEqual({ kind: 'none' });
    expect(planToasts({ previousIds: new Set(), items: [], count: 0, lastSummaryAt: null, now: NOW })).toEqual({ kind: 'none' });
  });

  it('à la première lecture, une seule synthèse au lieu d\'un toast par mission ancienne', () => {
    const items = Array.from({ length: 60 }, (_, i) => mission(`m${i}`));
    expect(planToasts({ previousIds: null, items, count: 60, lastSummaryAt: null, now: NOW }))
      .toEqual({ kind: 'summary', count: 60 });
  });

  it('ne rejoue pas la synthèse à chaque rechargement de la page', () => {
    const recent = NOW - SUMMARY_COOLDOWN_MS + 60_000;
    expect(planToasts({ previousIds: null, items: [mission('a')], count: 1, lastSummaryAt: recent, now: NOW }))
      .toEqual({ kind: 'none' });
    const old = NOW - SUMMARY_COOLDOWN_MS - 1;
    expect(planToasts({ previousIds: null, items: [mission('a')], count: 1, lastSummaryAt: old, now: NOW }))
      .toEqual({ kind: 'summary', count: 1 });
  });

  it('annonce uniquement les missions arrivées depuis la lecture précédente', () => {
    const plan = planToasts({
      previousIds: new Set(['a', 'b']), items: [mission('c'), mission('a'), mission('b')],
      count: 3, lastSummaryAt: NOW, now: NOW,
    });
    expect(plan).toEqual({ kind: 'items', items: [mission('c')] });
  });

  it('ne dit rien quand la liste est inchangée ou ne fait que diminuer', () => {
    expect(planToasts({ previousIds: new Set(['a', 'b']), items: [mission('a'), mission('b')], count: 2, lastSummaryAt: NOW, now: NOW }))
      .toEqual({ kind: 'none' });
    expect(planToasts({ previousIds: new Set(['a', 'b']), items: [mission('a')], count: 1, lastSummaryAt: NOW, now: NOW }))
      .toEqual({ kind: 'none' });
  });

  it('regroupe les arrivées trop nombreuses dans un seul toast', () => {
    const arrivals = Array.from({ length: MAX_INDIVIDUAL_TOASTS + 1 }, (_, i) => mission(`n${i}`));
    expect(planToasts({ previousIds: new Set(), items: arrivals, count: arrivals.length, lastSummaryAt: NOW, now: NOW }))
      .toEqual({ kind: 'group', count: MAX_INDIVIDUAL_TOASTS + 1 });
    const few = arrivals.slice(0, MAX_INDIVIDUAL_TOASTS);
    expect(planToasts({ previousIds: new Set(), items: few, count: few.length, lastSummaryAt: NOW, now: NOW }).kind).toBe('items');
  });
});

describe('badgeLabel', () => {
  it('plafonne et signale une liste tronquée', () => {
    expect(badgeLabel(3)).toBe('3');
    expect(badgeLabel(100)).toBe('99+');
    expect(badgeLabel(50, true)).toBe('50+');
  });
});

describe('magasin partagé des missions à valider', () => {
  beforeEach(() => { apiFetch.mockReset(); resetPendingStoreForTests(); });
  afterEach(() => resetPendingStoreForTests());

  it('reste à « non chargé » tant que le serveur n\'a pas répondu, sans afficher un faux zéro', () => {
    expect(getPendingSnapshot()).toMatchObject({ loaded: false, count: 0 });
  });

  it('lit le serveur et publie le compteur et les propositions', async () => {
    apiFetch.mockResolvedValue({ review_count: 2, truncated: false, items: [mission('a'), mission('b')] });
    await refreshPending();
    expect(apiFetch).toHaveBeenCalledWith('/api/agent-missions/pending');
    expect(getPendingSnapshot()).toMatchObject({ loaded: true, count: 2, truncated: false });
    expect(getPendingSnapshot().items.map(i => i.id)).toEqual(['a', 'b']);
  });

  it('garde l\'état précédent quand la lecture échoue (hors ligne), sans bruit', async () => {
    apiFetch.mockResolvedValueOnce({ review_count: 1, items: [mission('a')] });
    await refreshPending();
    apiFetch.mockRejectedValueOnce(new Error('réseau'));
    await expect(refreshPending()).resolves.toBeUndefined();
    expect(getPendingSnapshot()).toMatchObject({ loaded: true, count: 1 });
  });

  it('fusionne deux lectures simultanées en une seule requête', async () => {
    apiFetch.mockResolvedValue({ review_count: 0, items: [] });
    await Promise.all([refreshPending(), refreshPending(), refreshPending()]);
    expect(apiFetch).toHaveBeenCalledTimes(1);
  });

  it('retire tout de suite une mission traitée et prévient les abonnés', async () => {
    apiFetch.mockResolvedValue({ review_count: 2, items: [mission('a'), mission('b')] });
    await refreshPending();
    const listener = vi.fn();
    const unsubscribe = subscribePending(listener);
    removePending('a');
    expect(listener).toHaveBeenCalled();
    expect(getPendingSnapshot()).toMatchObject({ count: 1 });
    expect(getPendingSnapshot().items.map(i => i.id)).toEqual(['b']);
    removePending('inconnue');
    expect(getPendingSnapshot().count).toBe(1);
    unsubscribe();
  });
});

describe('magasin des modifications faites par les agents', () => {
  const change = (id: string) => ({
    id, project_id: 'p1', project_name: 'Villa Martin', resource: 'cctp' as const, action: 'set_texte',
    summary: 'CCTP : texte remplacé', created_at: '2026-12-01T08:00:00.000Z', revertible: true,
  });
  beforeEach(() => { apiFetch.mockReset(); resetChangesStoreForTests(); });
  afterEach(() => resetChangesStoreForTests());

  it('lit le serveur, puis garde l\'état précédent si la lecture échoue', async () => {
    apiFetch.mockResolvedValueOnce({ change_count: 2, truncated: false, items: [change('a'), change('b')] });
    await refreshChanges();
    expect(apiFetch).toHaveBeenCalledWith('/api/agent-changes/pending');
    expect(getChangesSnapshot()).toMatchObject({ loaded: true, count: 2 });
    apiFetch.mockRejectedValueOnce(new Error('réseau'));
    await refreshChanges();
    expect(getChangesSnapshot().count).toBe(2);
  });

  it('valider et annuler appellent la bonne route puis retirent la modification', async () => {
    apiFetch.mockResolvedValueOnce({ change_count: 2, items: [change('a'), change('b')] });
    await refreshChanges();
    apiFetch.mockResolvedValue({ success: true });
    await validateChange('a');
    expect(apiFetch).toHaveBeenLastCalledWith('/api/agent-changes/a/validate', { method: 'POST' });
    await revertChange('b');
    expect(apiFetch).toHaveBeenLastCalledWith('/api/agent-changes/b/revert', { method: 'POST' });
    expect(getChangesSnapshot()).toMatchObject({ count: 0, items: [] });
  });

  it('garde la modification à l\'écran quand le serveur refuse l\'annulation', async () => {
    apiFetch.mockResolvedValueOnce({ change_count: 1, items: [change('a')] });
    await refreshChanges();
    apiFetch.mockRejectedValueOnce(new Error('Le document a été modifié depuis'));
    await expect(revertChange('a')).rejects.toThrow('modifié depuis');
    expect(getChangesSnapshot().count).toBe(1);
  });

  it('ignore une modification inconnue', async () => {
    apiFetch.mockResolvedValueOnce({ change_count: 1, items: [change('a')] });
    await refreshChanges();
    removeChange('zzz');
    expect(getChangesSnapshot().count).toBe(1);
  });
});
