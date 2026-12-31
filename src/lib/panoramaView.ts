// Recadrage d'une photo de rue à 360° : on en tire une vue « normale » tournée vers un azimut donné, comme si
// l'on regardait le bâtiment depuis la chaussée. Fonctions pures, sans réseau ni DOM.

export interface Raster { width: number; height: number; data: Uint8Array | Uint8ClampedArray }
export type Pixel = readonly [number, number, number];
/** Rend la couleur du point (x, y) du panorama, `x` et `y` en pixels du panorama entier. */
export type Sampler = (x: number, y: number) => Pixel;

export interface ViewSpec {
  /** Angle horizontal entre le centre du panorama et le centre de la vue, en degrés. */
  yaw: number;
  /** Inclinaison vers le haut, en degrés. */
  pitch: number;
  /** Ouverture horizontale, en degrés. */
  hfov: number;
  width: number;
  height: number;
}

const RAD = Math.PI / 180;
const MIDDLE_GREY: Pixel = [39, 39, 42];

/** Azimut (0 = nord, 90 = est) pour regarder `to` depuis `from`. */
export function bearing(from: { lon: number; lat: number }, to: { lon: number; lat: number }): number {
  const dLon = (to.lon - from.lon) * RAD;
  const y = Math.sin(dLon) * Math.cos(to.lat * RAD);
  const x = Math.cos(from.lat * RAD) * Math.sin(to.lat * RAD)
    - Math.sin(from.lat * RAD) * Math.cos(to.lat * RAD) * Math.cos(dLon);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

/** Position, en fraction du panorama (0 à 1), du point vu en (px, py) de la vue. */
function panoramaPosition(view: ViewSpec, px: number, py: number): { u: number; v: number } {
  const focal = view.width / 2 / Math.tan(view.hfov * RAD / 2);
  const x = px + 0.5 - view.width / 2;
  const y = view.height / 2 - py - 0.5;
  const cosP = Math.cos(view.pitch * RAD);
  const sinP = Math.sin(view.pitch * RAD);
  const forward = focal * cosP - y * sinP;
  const up = focal * sinP + y * cosP;
  const lon = Math.atan2(x, forward) + view.yaw * RAD;
  const lat = Math.atan2(up, Math.hypot(x, forward));
  const u = lon / (2 * Math.PI) + 0.5;
  return { u: u - Math.floor(u), v: 0.5 - lat / Math.PI };
}

/** Tuiles « colonne_ligne » du panorama nécessaires à la vue. */
export function tilesForView(view: ViewSpec, cols: number, rows: number): string[] {
  const STEPS = 48;
  const keys = new Set<string>();
  for (let i = 0; i <= STEPS; i++) {
    for (let j = 0; j <= STEPS; j++) {
      const { u, v } = panoramaPosition(view, i / STEPS * (view.width - 1), j / STEPS * (view.height - 1));
      keys.add(`${Math.min(cols - 1, Math.floor(u * cols))}_${Math.min(rows - 1, Math.floor(v * rows))}`);
    }
  }
  return [...keys];
}

export function rasterSampler(raster: Raster): Sampler {
  return (x, y) => {
    const i = (y * raster.width + x) * 4;
    return [raster.data[i], raster.data[i + 1], raster.data[i + 2]];
  };
}

/** Panorama reconstitué à partir de ses tuiles, sans les assembler en mémoire. Une tuile absente rend du gris. */
export function tileSampler(tiles: ReadonlyMap<string, Raster>, tileWidth: number, tileHeight: number): Sampler {
  return (x, y) => {
    const col = Math.floor(x / tileWidth);
    const row = Math.floor(y / tileHeight);
    const tile = tiles.get(`${col}_${row}`);
    if (!tile) return MIDDLE_GREY;
    const tx = Math.min(tile.width - 1, Math.floor(x - col * tileWidth));
    const ty = Math.min(tile.height - 1, Math.floor(y - row * tileHeight));
    const i = (ty * tile.width + tx) * 4;
    return [tile.data[i], tile.data[i + 1], tile.data[i + 2]];
  };
}

/** Vue en perspective tirée d'un panorama équirectangulaire (interpolation bilinéaire). */
export function renderView(sample: Sampler, panoWidth: number, panoHeight: number, view: ViewSpec): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(view.width * view.height * 4).fill(255);
  for (let py = 0; py < view.height; py++) {
    for (let px = 0; px < view.width; px++) {
      const { u, v } = panoramaPosition(view, px, py);
      const x = u * panoWidth - 0.5;
      const y = Math.min(panoHeight - 1, Math.max(0, v * panoHeight - 0.5));
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const fx = x - x0;
      const fy = y - y0;
      const xa = (x0 + panoWidth) % panoWidth;
      const xb = (x0 + 1) % panoWidth;
      const yb = Math.min(panoHeight - 1, y0 + 1);
      const a = sample(xa, y0);
      const b = sample(xb, y0);
      const c = sample(xa, yb);
      const d = sample(xb, yb);
      const i = (py * view.width + px) * 4;
      for (let k = 0; k < 3; k++) {
        out[i + k] = Math.round((a[k] * (1 - fx) + b[k] * fx) * (1 - fy) + (c[k] * (1 - fx) + d[k] * fx) * fy);
      }
    }
  }
  return out;
}
