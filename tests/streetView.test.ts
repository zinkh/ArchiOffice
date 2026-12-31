import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { bearing, rasterSampler, renderView, tileSampler, tilesForView, type ViewSpec } from '../src/lib/panoramaView';
import { clearStreetViewCache } from '../server/streetView';
import { registerStreetViewRoutes } from '../server/routes/streetView';

const PIC = '11111111-2222-3333-4444-555555555555';
const SD = 'https://instance.example/sd.jpg';
const PLACE = [6.18, 48.69];

/** Panorama : un quart de tour par couleur (gauche à droite : rouge, vert, bleu, blanc), centre entre vert et bleu. */
const COLORS = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]];
function pano(width = 256, height = 128) {
  const data = Buffer.alloc(width * height * 4, 255);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) COLORS[Math.floor(x * 4 / width)].forEach((c, k) => { data[(y * width + x) * 4 + k] = c; });
  return { width, height, data };
}
const view = (yaw: number): ViewSpec => ({ yaw, pitch: 0, hfov: 60, width: 40, height: 20 });
const centre = (data: Uint8ClampedArray, w: number, h: number) => { const i = (Math.floor(h / 2) * w + Math.floor(w / 2)) * 4; return [...data.subarray(i, i + 3)]; };

const address = (over = {}) => ({ features: [{ geometry: { coordinates: PLACE }, properties: { type: 'housenumber', score: 0.9, ...over } }] });
/** Photo prise au sud de l'adresse (le bâtiment est donc au nord, azimut 0). */
const item = (over: any = {}) => ({
  id: PIC, geometry: { coordinates: [6.18, 48.6899] },
  properties: { datetime: '2025-05-02T10:00:00Z', license: 'etalab-2.0', 'geovisio:producer': 'Commune A', 'view:azimuth': 225, 'pers:interior_orientation': { field_of_view: 360 }, ...over.properties },
  assets: { sd: { href: SD } },
  ...(over.asset_templates ? { asset_templates: over.asset_templates } : {}),
});

let calls: string[];
function services(handlers: { geocode?: any; search?: any }) {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (input: any) => {
    const url = String(input);
    calls.push(url);
    if (url.includes('/geocodage/')) return Response.json(handlers.geocode ?? address());
    if (url.includes('/api/search')) return handlers.search === 'panne' ? new Response('', { status: 503 }) : Response.json(handlers.search);
    throw new Error(`appel inattendu : ${url}`);
  }));
}
function ask(q = '1 rue Fictive, 54000 Commune A') {
  const app = express();
  registerStreetViewRoutes(app);
  return request(app).get('/api/street-view').query({ address: q });
}

describe('recadrage d’un panorama', () => {
  it('calcule l’azimut vers l’adresse', () => {
    expect(bearing({ lon: 6, lat: 48 }, { lon: 6, lat: 48.001 })).toBeCloseTo(0, 1);
    expect(bearing({ lon: 6, lat: 48 }, { lon: 6.001, lat: 48 })).toBeCloseTo(90, 1);
    expect(bearing({ lon: 6, lat: 48 }, { lon: 5.999, lat: 48 })).toBeCloseTo(270, 1);
  });

  it('tourne la vue vers la bonne direction, y compris au raccord du panorama', () => {
    const p = pano();
    const at = (yaw: number) => centre(renderView(rasterSampler(p), p.width, p.height, view(yaw)), 40, 20);
    expect(at(45)).toEqual([0, 0, 255]);
    expect(at(-45)).toEqual([0, 255, 0]);
    expect(at(135)).toEqual([255, 255, 255]);
    expect(at(225)).toEqual([255, 0, 0]);
  });

  it('rend la même image depuis les tuiles que depuis le panorama entier', () => {
    const p = pano();
    const v = view(45);
    const tiles = new Map(tilesForView(v, 8, 4).map(key => {
      const [col, row] = key.split('_').map(Number);
      const data = Buffer.alloc(32 * 32 * 4);
      for (let y = 0; y < 32; y++) p.data.copy(data, y * 32 * 4, ((row * 32 + y) * 256 + col * 32) * 4, ((row * 32 + y) * 256 + (col + 1) * 32) * 4);
      return [key, { width: 32, height: 32, data }] as const;
    }));
    expect(renderView(tileSampler(tiles, 32, 32), 256, 128, v)).toEqual(renderView(rasterSampler(p), 256, 128, v));
  });

  it('ne demande que les tuiles visibles', () => {
    expect(tilesForView(view(45), 8, 4).sort()).toEqual(['4_1', '4_2', '5_1', '5_2']);
  });
});

describe('GET /api/street-view', () => {
  beforeEach(() => { clearStreetViewCache(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('refuse une adresse vide ou démesurée', async () => {
    expect((await ask('')).status).toBe(400);
    expect((await ask('x'.repeat(301))).status).toBe(400);
  });

  it('rend la photo la plus proche, l’angle vers le bâtiment et la source, puis la garde en cache', async () => {
    services({ search: { features: [item()] } });
    const res = await ask();
    expect(res.status).toBe(200);
    // Bâtiment au nord (azimut 0), photo orientée à 225°.
    expect(res.body.view).toMatchObject({
      kind: 'panorama', imageUrl: SD, tiles: null, takenAt: '2025-05-02T10:00:00Z', producer: 'Commune A',
      license: 'etalab-2.0', sourceUrl: `https://api.panoramax.xyz/#focus=pic&pic=${PIC}`,
    });
    expect(res.body.view.yaw).toBeCloseTo(-225, 1);

    expect((await ask()).body).toEqual(res.body);
    expect(calls).toHaveLength(2);
    expect(calls[1]).not.toContain('Fictive');
  });

  it('transmet les tuiles pleine résolution, jamais hors HTTPS', async () => {
    const matrix = { 'tiles:tile_matrix_sets': { geovisio: { tileMatrix: [{ tileWidth: 720, tileHeight: 720, matrixWidth: 8, matrixHeight: 4 }] } } };
    const tiled = (href: string) => item({ properties: matrix, asset_templates: { tiles: { href } } });
    services({ search: { features: [tiled('https://instance.example/{TileCol}_{TileRow}.jpg')] } });
    expect((await ask()).body.view.tiles).toEqual({ template: 'https://instance.example/{TileCol}_{TileRow}.jpg', tileWidth: 720, tileHeight: 720, cols: 8, rows: 4 });
    clearStreetViewCache();
    services({ search: { features: [tiled('http://instance.example/{TileCol}_{TileRow}.jpg')] } });
    expect((await ask()).body.view.tiles).toBeNull();
  });

  it('laisse une photo ordinaire telle quelle', async () => {
    services({ search: { features: [item({ properties: { 'pers:interior_orientation': { field_of_view: 70 } } })] } });
    expect((await ask()).body.view).toMatchObject({ kind: 'photo', yaw: 0, tiles: null });
  });

  it('rend null sans photo proche ou si l’adresse est imprécise', async () => {
    services({ search: { features: [] } });
    expect((await ask()).body).toEqual({ view: null });
    for (const over of [{ type: 'municipality' }, { score: 0.2 }]) {
      clearStreetViewCache();
      services({ geocode: address(over), search: { features: [item()] } });
      expect((await ask()).body).toEqual({ view: null });
      expect(calls).toHaveLength(1);
    }
  });

  it('distingue une panne d’une absence de photo, sans la mettre en cache', async () => {
    services({ search: 'panne' });
    expect((await ask()).status).toBe(502);
    services({ search: { features: [] } });
    expect((await ask()).status).toBe(200);
  });
});
