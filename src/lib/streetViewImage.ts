import { rasterSampler, renderView, tileSampler, tilesForView, type Raster, type ViewSpec } from './panoramaView';
import type { StreetView } from './streetView';

const VIEW = { pitch: 8, hfov: 95, width: 1260, height: 540 } as const;
const JPEG_QUALITY = 0.85;
/** Au-delà, les tuiles pèseraient trop en mémoire : la photo réduite suffit. */
const MAX_TILE_SIDE_PX = 2048;
const MAX_TILES = 24;

async function loadRaster(url: string, signal: AbortSignal): Promise<Raster> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`Photo de rue : ${res.status}`);
  const bitmap = await createImageBitmap(await res.blob());
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

async function renderFromTiles(tiles: NonNullable<StreetView['tiles']>, view: ViewSpec, signal: AbortSignal) {
  const { template, tileWidth, tileHeight, cols, rows } = tiles;
  const rasters = new Map(await Promise.all(tilesForView(view, cols, rows).map(async key => {
    const [col, row] = key.split('_');
    return [key, await loadRaster(template.replace('{TileCol}', col).replace('{TileRow}', row), signal)] as const;
  })));
  return renderView(tileSampler(rasters, tileWidth, tileHeight), Math.round(tileWidth * cols), Math.round(tileHeight * rows), view);
}

/** Vue du bâtiment tirée d'un panorama à 360° : pleine résolution si possible, sinon photo réduite. */
export async function renderStreetView(source: StreetView, signal: AbortSignal): Promise<Blob> {
  const view: ViewSpec = { ...VIEW, yaw: source.yaw };
  const { tiles } = source;
  const usable = tiles && Math.max(tiles.tileWidth, tiles.tileHeight) <= MAX_TILE_SIDE_PX
    && tilesForView(view, tiles.cols, tiles.rows).length <= MAX_TILES;
  let pixels = usable ? await renderFromTiles(tiles, view, signal).catch(() => null) : null;
  signal.throwIfAborted();
  if (!pixels) {
    const pano = await loadRaster(source.imageUrl, signal);
    pixels = renderView(rasterSampler(pano), pano.width, pano.height, view);
  }
  const canvas = document.createElement('canvas');
  canvas.width = view.width;
  canvas.height = view.height;
  canvas.getContext('2d')!.putImageData(new ImageData(pixels, view.width, view.height), 0, 0);
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Vue de rue illisible'))), 'image/jpeg', JPEG_QUALITY);
  });
}
