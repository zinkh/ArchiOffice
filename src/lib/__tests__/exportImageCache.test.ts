import { describe, it, expect, vi } from 'vitest';
import { entriesToEvict, exportImageKey, getPreparedImage, hasPreparedImage, isCacheableRef, clearExportImageCache } from '../exportImageCache';

const image = (n: number) => ({ blob: new Blob([String(n)]), width: n, height: n });

describe('exportImageCache', () => {
  it('distingue la nature et la taille dans la clé', () => {
    expect(exportImageKey('photo', 't/r/p.jpg', 900)).not.toBe(exportImageKey('plan', 't/r/p.jpg', 900));
    expect(exportImageKey('photo', 't/r/p.jpg', 900)).not.toBe(exportImageKey('photo', 't/r/p.jpg', 360));
  });

  it("ne garde jamais un aperçu local ni une image en ligne", () => {
    expect(isCacheableRef('tenant/reserve/photo.jpg')).toBe(true);
    expect(isCacheableRef('blob:http://x/abc')).toBe(false);
    expect(isCacheableRef('data:image/jpeg;base64,xx')).toBe(false);
    expect(isCacheableRef('')).toBe(false);
    expect(isCacheableRef(null)).toBe(false);
  });

  it('évince les entrées trop anciennes puis les moins récemment utilisées', () => {
    const now = 1_000_000;
    const entries = [
      { key: 'vieux', usedAt: now - 100 },
      { key: 'a', usedAt: now - 1 },
      { key: 'b', usedAt: now - 2 },
      { key: 'c', usedAt: now - 3 },
    ];
    expect(entriesToEvict(entries, now, 2, 50).sort()).toEqual(['c', 'vieux']);
    expect(entriesToEvict(entries, now, 10, 1000)).toEqual([]);
  });

  it("ne produit l'image qu'une fois, même demandée deux fois en même temps, puis la relit", async () => {
    await clearExportImageCache();
    const produce = vi.fn(async () => image(7));
    const key = exportImageKey('photo', 'tenant/r/1.jpg', 900);
    const [a, b] = await Promise.all([getPreparedImage(key, produce), getPreparedImage(key, produce)]);
    expect(a?.width).toBe(7);
    expect(b?.width).toBe(7);
    expect(produce).toHaveBeenCalledTimes(1);
    expect(await hasPreparedImage(key)).toBe(true);
    const again = await getPreparedImage(key, produce);
    expect(again?.width).toBe(7);
    expect(produce).toHaveBeenCalledTimes(1);
  });

  it("ne conserve pas un échec : l'export suivant réessaie", async () => {
    await clearExportImageCache();
    const key = exportImageKey('photo', 'tenant/r/2.jpg', 900);
    await expect(getPreparedImage(key, async () => { throw new Error('réseau'); })).rejects.toThrow('réseau');
    expect(await getPreparedImage(key, async () => null)).toBeNull();
    expect(await hasPreparedImage(key)).toBe(false);
    expect((await getPreparedImage(key, async () => image(3)))?.width).toBe(3);
  });

  it('se vide à la bascule de cabinet', async () => {
    const key = exportImageKey('plan', 'tenant/p/plan.pdf', 1800);
    await getPreparedImage(key, async () => image(1));
    await clearExportImageCache();
    expect(await hasPreparedImage(key)).toBe(false);
  });
});
