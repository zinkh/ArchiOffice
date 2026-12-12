// @vitest-environment jsdom
// Incident SELIA : un écran dont la lecture échoue ne doit JAMAIS devenir « prêt » ni écrire son état par défaut.
// Couvre useLectureGarantie (écran ACT) et useAutosavedDoc (DPGF, CCTP, BPU/DQE via ProTab).
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLectureGarantie, type LectureGarantie } from '../src/hooks/useLectureGarantie';
import { useAutosavedDoc, EMPTY_REPLACE_CODE, type AutosavedDoc } from '../src/hooks/useAutosavedDoc';

vi.mock('../src/lib/api', () => ({ apiFetch: vi.fn() }));

let root: Root;
let container: HTMLDivElement;
afterEach(async () => {
  if (root) await act(async () => root.unmount());
  container?.remove();
  vi.unstubAllGlobals();
  try { localStorage.clear(); } catch { /* sans stockage */ }
});
const attendre = (ms = 10) => act(async () => { await new Promise(r => setTimeout(r, ms)); });
const erreurHttp = (status: number, code?: string) => Object.assign(new Error(`HTTP ${status}`), { status, code });

async function monterLecture<T>(lire: () => Promise<T | null>, appliquer: (d: T | null) => void) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let api!: LectureGarantie;
  function Harness() { api = useLectureGarantie<T>(lire, appliquer); return null; }
  container = document.createElement('div');
  root = createRoot(container);
  await act(async () => { root.render(React.createElement(Harness)); });
  await attendre();
  return { get: () => api };
}

describe('useLectureGarantie (écran ACT)', () => {
  it('lecture en échec : état erreur, jamais prêt, rien appliqué', async () => {
    const appliquer = vi.fn();
    const lire = vi.fn().mockRejectedValue(erreurHttp(500));
    const { get } = await monterLecture(lire, appliquer);
    expect(get().etat).toBe('erreur');
    expect(get().pret).toBe(false);
    expect(get().erreur?.status).toBe(500);
    expect(appliquer).not.toHaveBeenCalled();
  });

  it.each([401, 403, 502])('HTTP %i est une erreur, pas une première ouverture', async statut => {
    const { get } = await monterLecture(vi.fn().mockRejectedValue(erreurHttp(statut)), vi.fn());
    expect(get().pret).toBe(false);
    expect(get().etat).toBe('erreur');
  });

  it('réseau coupé : erreur', async () => {
    const { get } = await monterLecture(vi.fn().mockRejectedValue(new TypeError('Failed to fetch')), vi.fn());
    expect(get().etat).toBe('erreur');
  });

  it('404 : première ouverture légitime (prêt, appliqué avec null)', async () => {
    const a = vi.fn();
    const { get } = await monterLecture(vi.fn().mockRejectedValue(erreurHttp(404)), a);
    expect(get().pret).toBe(true);
    expect(a).toHaveBeenCalledWith(null);
  });

  it('null : première ouverture légitime', async () => {
    const b = vi.fn();
    const { get } = await monterLecture(vi.fn().mockResolvedValue(null), b);
    expect(get().pret).toBe(true);
    expect(b).toHaveBeenCalledWith(null);
  });

  it('données que l\'écran refuse d\'appliquer : erreur', async () => {
    const { get } = await monterLecture(vi.fn().mockResolvedValue({ x: 1 }), () => { throw new Error('illisible'); });
    expect(get().etat).toBe('erreur');
  });

  it('Réessayer : une lecture qui réussit ensuite rend l\'écran prêt', async () => {
    const lire = vi.fn().mockRejectedValueOnce(erreurHttp(500)).mockResolvedValue({ ok: true });
    const appliquer = vi.fn();
    const { get } = await monterLecture(lire, appliquer);
    expect(get().pret).toBe(false);
    await act(async () => { get().reessayer(); });
    await attendre();
    expect(get().pret).toBe(true);
    expect(appliquer).toHaveBeenCalledWith({ ok: true });
  });
});

type Doc = { titre: string };
const emptyDoc = (): Doc => ({ titre: 'vide' });
const lsKeyOf = (k: string) => `test_${k}`;

async function monterDoc(options: { load: () => Promise<Doc | null>; save: (k: string, d: Doc, o?: { confirmEmpty?: boolean }) => Promise<void> }) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let api!: AutosavedDoc<Doc>;
  function Harness() {
    api = useAutosavedDoc<Doc>({ load: options.load as any, save: options.save as any, empty: emptyDoc, lsKey: lsKeyOf, debounceMs: 1, key: 'p' });
    return null;
  }
  container = document.createElement('div');
  root = createRoot(container);
  await act(async () => { root.render(React.createElement(Harness)); });
  await attendre();
  return { get: () => api };
}

describe('useAutosavedDoc (DPGF, CCTP, BPU/DQE)', () => {
  it('lecture en échec : pas de document de repli, erreur exposée, aucune écriture', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const { get } = await monterDoc({ load: vi.fn().mockRejectedValue(erreurHttp(503)), save });
    expect(get().doc).toBeNull();
    expect(get().loadError).not.toBeNull();
    await attendre(60);
    expect(save).not.toHaveBeenCalled();
    await act(async () => { await get().saveNow(); });
    expect(save).not.toHaveBeenCalled();
  });

  it('un brouillon local n\'est pas utilisé à la place d\'une lecture en échec', async () => {
    localStorage.setItem('test_p:brouillon', JSON.stringify({ enregistreLe: 1, doc: { titre: 'brouillon' } }));
    const save = vi.fn().mockResolvedValue(undefined);
    const { get } = await monterDoc({ load: vi.fn().mockRejectedValue(erreurHttp(500)), save });
    expect(get().doc).toBeNull();
    expect(save).not.toHaveBeenCalled();
    expect(localStorage.getItem('test_p:brouillon')).not.toBeNull();
  });

  it('Réessayer : la lecture qui réussit pose le document', async () => {
    const load = vi.fn().mockRejectedValueOnce(erreurHttp(500)).mockResolvedValue({ titre: 'stocké' });
    const { get } = await monterDoc({ load, save: vi.fn().mockResolvedValue(undefined) });
    expect(get().doc).toBeNull();
    await act(async () => { get().retryLoad(); });
    await attendre();
    expect(get().doc).toEqual({ titre: 'stocké' });
    expect(get().loadError).toBeNull();
  });

  it('document absent (null) : première ouverture, document vide légitime', async () => {
    const { get } = await monterDoc({ load: vi.fn().mockResolvedValue(null), save: vi.fn().mockResolvedValue(undefined) });
    expect(get().loadError).toBeNull();
    expect(get().doc).toEqual({ titre: 'vide' });
  });

  it('409 EMPTY_REPLACE_REFUSED : aucun nouvel essai automatique, la confirmation renvoie confirmEmpty', async () => {
    const save = vi.fn()
      .mockRejectedValueOnce(erreurHttp(409, EMPTY_REPLACE_CODE))
      .mockResolvedValue(undefined);
    const { get } = await monterDoc({ load: vi.fn().mockResolvedValue({ titre: 'stocké' }), save });
    await act(async () => { get().setDoc({ titre: 'tout retiré' }); });
    await attendre(80);
    expect(get().emptyRefused).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    await attendre(500);
    expect(save).toHaveBeenCalledTimes(1);
    await act(async () => { await get().confirmEmptySave(); });
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][2]).toMatchObject({ confirmEmpty: true });
    expect(get().emptyRefused).toBe(false);
  });
});
