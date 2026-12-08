import { describe, expect, it, vi } from 'vitest';
import {
  handleMfaRequired, MFA_RELOAD_KEY, MFA_RELOAD_MIN_INTERVAL_MS, MFA_REQUIRED_CODE,
} from '../mfaRequired';

function fakeDeps(initial: Record<string, string> = {}, startAt = 1_000_000) {
  const store = new Map(Object.entries(initial));
  let clock = startAt;
  const reload = vi.fn();
  return {
    deps: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => { store.set(key, value); },
      now: () => clock,
      reload,
    },
    advance: (ms: number) => { clock += ms; },
    store,
    reload,
  };
}

describe('handleMfaRequired', () => {
  it('recharge la page une première fois et mémorise l\'instant', () => {
    const { deps, reload, store } = fakeDeps();
    expect(handleMfaRequired(deps)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(store.get(MFA_RELOAD_KEY)).toBe('1000000');
  });

  it('ne recharge pas une seconde fois dans la fenêtre de 30 s (pas de boucle)', () => {
    const { deps, reload, advance } = fakeDeps();
    handleMfaRequired(deps);
    advance(MFA_RELOAD_MIN_INTERVAL_MS - 1);
    expect(handleMfaRequired(deps)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('recharge de nouveau une fois la fenêtre écoulée', () => {
    const { deps, reload, advance } = fakeDeps();
    handleMfaRequired(deps);
    advance(MFA_RELOAD_MIN_INTERVAL_MS);
    expect(handleMfaRequired(deps)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('ne recharge pas quand la mémoire du rechargement ne s\'écrit pas', () => {
    const { deps, reload } = fakeDeps();
    deps.setItem = () => { throw new Error('quota'); };
    expect(handleMfaRequired(deps)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });

  it('ne fait rien hors navigateur', () => {
    expect(handleMfaRequired(null)).toBe(false);
  });

  it('le code attendu est celui que le serveur renvoie', () => {
    expect(MFA_REQUIRED_CODE).toBe('MFA_REQUIRED');
  });
});
