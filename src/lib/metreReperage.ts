// Repérages des métrés : ce qui figure sur chaque plan, et le dessin des zones mesurées sur l'image de la page.
// Logique pure (le contexte de dessin est fourni par l'appelant) ; la mise en page est dans metreReperagePdf.ts.
import type { DonneesMetres, LotAffaire, PageMetre, PosteMesure } from './metresApi';
import type { Point, TypePoste } from './metreGeometrie';
import { ancreTexte, decalageTexte, libelleAnnotation, traitsAnnotation, type Annotation } from './metreAnnotations';

export interface StylePoste {
  couleur: string;
  /** Noir et blanc : le poste se reconnaît à son motif et à son repère. */
  nb: boolean;
  motif: number;
}

export interface TraceReperage {
  type: TypePoste;
  points: Point[];
  deduction: boolean;
  repere: string;
  style: StylePoste;
}

export interface EntreeLegende {
  poste: PosteMesure;
  style: StylePoste;
  lot: string;
  /** Quantité sur la page (planche) ou sur les pages retenues (récapitulatif). */
  quantite: number | null;
  parPage: { page: string; quantite: number }[];
}

export interface Planche {
  page: PageMetre;
  traces: TraceReperage[];
  annotations: Annotation[];
  legende: EntreeLegende[];
}

export interface Reperage {
  planches: Planche[];
  recapitulatif: EntreeLegende[];
  /** Pages retenues sans échelle : leurs surfaces et longueurs manquent aux totaux. */
  nonCalees: string[];
  /** Pages retenues dont le fichier n'est plus accessible : elles n'ont pas de planche. */
  sansFichier: string[];
}

const arrondi = (n: number) => Math.round(n * 100) / 100;

export function preparerReperage(donnees: DonneesMetres, lots: readonly LotAffaire[], pageIds: readonly string[], nb: boolean, annotations = true): Reperage {
  const annotationsDe = (pageId: string) => (annotations ? (donnees.annotations ?? []).filter(a => a.page_id === pageId) : []);
  const nomLot = (p: PosteMesure) => {
    const lot = lots.find(l => l.id === p.lot_id);
    return lot ? `${lot.lot_number} ${lot.lot_title}` : '';
  };
  const pages = donnees.pages.filter(p => pageIds.includes(p.id) && (donnees.formes.some(f => f.page_id === p.id) || annotationsDe(p.id).length));
  // Un poste garde le même motif sur toutes les planches ; rangement par lot, sans lot en dernier.
  const postes = [...donnees.postes].sort((a, b) =>
    Number(!nomLot(a)) - Number(!nomLot(b)) || nomLot(a).localeCompare(nomLot(b), 'fr', { numeric: true }) || a.numero - b.numero);
  const style = (p: PosteMesure): StylePoste => ({ couleur: p.couleur, nb, motif: p.numero - 1 });

  const entree = (poste: PosteMesure, retenues: PageMetre[]): EntreeLegende => {
    const parPage = retenues.filter(g => g.id in poste.parPage).map(g => ({ page: g.nom, quantite: poste.parPage[g.id] }));
    return {
      poste, style: style(poste), lot: nomLot(poste), parPage,
      quantite: parPage.length ? arrondi(parPage.reduce((s, l) => s + l.quantite, 0)) : null,
    };
  };

  const planches = pages.filter(g => g.file_url).map(page => {
    const formes = donnees.formes.filter(f => f.page_id === page.id);
    // Les déductions se dessinent par-dessus les ajouts.
    const traces = [...formes].sort((a, b) => Number(a.nature === 'deduction') - Number(b.nature === 'deduction')).flatMap(f => {
      const poste = donnees.postes.find(p => p.id === f.poste_id);
      return poste ? [{ type: poste.type, points: f.points, deduction: f.nature === 'deduction', repere: poste.repere, style: style(poste) }] : [];
    });
    return { page, traces, annotations: annotationsDe(page.id), legende: postes.filter(p => formes.some(f => f.poste_id === p.id)).map(p => entree(p, [page])) };
  });

  return {
    planches,
    recapitulatif: postes.filter(p => donnees.formes.some(f => f.poste_id === p.id && pages.some(g => g.id === f.page_id))).map(p => entree(p, pages)),
    nonCalees: pages.filter(p => !p.metres_par_unite && donnees.formes.some(f => f.page_id === p.id)).map(p => p.nom),
    sansFichier: pages.filter(p => !p.file_url).map(p => p.nom),
  };
}

// ── Dessin ───────────────────────────────────────────────────────────────────

/** Angles des hachures noir et blanc (deux angles = croisillons) ; au-delà, le pas est resserré. */
const MOTIFS: number[][] = [[45], [-45], [0], [90], [45, -45], [0, 90], [22], [-68]];
const TIRETS: number[][] = [[], [4, 2], [1, 1.5], [6, 2, 1, 2], [8, 3], [2, 2]];
const GRIS = '#4b5563';

function chemin(ctx: CanvasRenderingContext2D, points: Point[], ferme: boolean): void {
  ctx.beginPath();
  points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  if (ferme) ctx.closePath();
}

/** Lignes parallèles couvrant la boîte englobante, à découper par le contour. */
function hachurer(ctx: CanvasRenderingContext2D, points: Point[], angle: number, pas: number): void {
  const xs = points.map(p => p.x);
  const ys = points.map(p => p.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const rayon = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2 + pas;
  const a = (angle * Math.PI) / 180;
  const [ux, uy] = [Math.cos(a), Math.sin(a)];
  ctx.beginPath();
  for (let d = -rayon; d <= rayon; d += pas) {
    ctx.moveTo(cx - uy * d - ux * rayon, cy + ux * d - uy * rayon);
    ctx.lineTo(cx - uy * d + ux * rayon, cy + ux * d + uy * rayon);
  }
  ctx.stroke();
}

function remplir(ctx: CanvasRenderingContext2D, t: { points: Point[]; deduction: boolean; style: StylePoste }, mm: number): void {
  const { style, points, deduction } = t;
  if (!style.nb && !deduction) {
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = style.couleur;
    chemin(ctx, points, true);
    ctx.fill();
    ctx.globalAlpha = 1;
    return;
  }
  ctx.save();
  chemin(ctx, points, true);
  ctx.clip();
  if (deduction) {
    ctx.globalAlpha = 0.85;
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }
  ctx.globalAlpha = deduction ? 1 : 0.7;
  ctx.strokeStyle = deduction ? GRIS : '#111827';
  ctx.lineWidth = 0.18 * mm;
  ctx.setLineDash([]);
  const angles = deduction ? [45] : MOTIFS[style.motif % MOTIFS.length];
  const pas = (deduction ? 1.2 : 2.4 / (1 + Math.floor(style.motif / MOTIFS.length))) * mm;
  angles.forEach(a => hachurer(ctx, points, a, pas));
  ctx.restore();
}

function ecrire(ctx: CanvasRenderingContext2D, texte: string, x: number, y: number, mm: number, couleur = '#111827'): void {
  if (!texte) return;
  ctx.setLineDash([]);
  ctx.font = `bold ${2.6 * mm}px Helvetica, Arial, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 0.9 * mm;
  ctx.lineJoin = 'round'; // sans quoi le liseré fait des pointes autour des « M »
  ctx.strokeStyle = '#ffffff';
  ctx.strokeText(texte, x, y);
  ctx.fillStyle = couleur;
  ctx.fillText(texte, x, y);
}

/**
 * Dessine les tracés sur l'image d'une page. `echelle` : pixels de l'image par unité de page ;
 * `mm` : pixels de l'image par millimètre imprimé (épaisseurs et textes constants sur le papier).
 */
export function dessinerTraces(ctx: CanvasRenderingContext2D, traces: readonly TraceReperage[], echelle: number, mm: number): void {
  const etiquettes: [string, number, number][] = [];
  for (const brut of traces) {
    const t = { ...brut, points: brut.points.map(p => ({ x: p.x * echelle, y: p.y * echelle })) };
    const couleur = t.style.nb ? '#000000' : t.style.couleur;
    ctx.strokeStyle = couleur;
    ctx.lineWidth = (t.type === 'lineaire' ? 0.9 : 0.4) * mm;
    ctx.setLineDash(t.deduction ? [1.6 * mm, 1 * mm] : t.style.nb && t.type === 'lineaire' ? TIRETS[t.style.motif % TIRETS.length].map(v => v * mm) : []);
    if (t.type === 'comptage') {
      for (const p of t.points) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 1.4 * mm, 0, Math.PI * 2);
        ctx.fillStyle = t.style.nb ? '#ffffff' : couleur;
        ctx.fill();
        ctx.stroke();
        etiquettes.push([t.repere, p.x, p.y - 3.2 * mm]);
      }
      continue;
    }
    if (t.type === 'surface') {
      remplir(ctx, t, mm);
      ctx.strokeStyle = couleur;
      ctx.lineWidth = 0.4 * mm;
      ctx.setLineDash(t.deduction ? [1.6 * mm, 1 * mm] : []);
      chemin(ctx, t.points, true);
      ctx.stroke();
      if (!t.deduction) {
        etiquettes.push([t.repere, t.points.reduce((s, p) => s + p.x, 0) / t.points.length, t.points.reduce((s, p) => s + p.y, 0) / t.points.length]);
      }
      continue;
    }
    chemin(ctx, t.points, false);
    ctx.stroke();
    const [a, b] = t.points;
    if (a && b && !t.deduction) etiquettes.push([t.repere, (a.x + b.x) / 2, (a.y + b.y) / 2]);
  }
  // Les repères en dernier, pour qu'aucun tracé ne les recouvre.
  etiquettes.forEach(([texte, x, y]) => ecrire(ctx, texte, x, y, mm));
}

/** Annotations de la page, par-dessus les tracés : mêmes traits qu'à l'écran, noires en noir et blanc. */
export function dessinerAnnotations(
  ctx: CanvasRenderingContext2D, annotations: readonly Annotation[], metresParUnite: number | null, nb: boolean, echelle: number, mm: number,
): void {
  ctx.setLineDash([]);
  for (const a of annotations) {
    const couleur = nb ? '#000000' : a.couleur;
    const points = a.points.map(p => ({ x: p.x * echelle, y: p.y * echelle }));
    ctx.strokeStyle = couleur;
    ctx.lineWidth = 0.35 * mm;
    for (const ligne of traitsAnnotation(a.type, points, 2.8 * mm)) { chemin(ctx, ligne, false); ctx.stroke(); }
    const texte = libelleAnnotation(a, metresParUnite);
    const ancre = ancreTexte(a.type, points);
    if (texte) ecrire(ctx, texte, ancre.x, ancre.y + decalageTexte(a.type, points) * 2.2 * mm, mm, couleur);
  }
}

/** Pastille de légende, dessinée avec le même code que le plan (taille en millimètres). */
export function dessinerPastille(ctx: CanvasRenderingContext2D, type: TypePoste, style: StylePoste, largeur: number, hauteur: number, mm: number): void {
  const points = type === 'surface'
    ? [{ x: 0.3, y: 0.3 }, { x: largeur - 0.3, y: 0.3 }, { x: largeur - 0.3, y: hauteur - 0.3 }, { x: 0.3, y: hauteur - 0.3 }]
    : type === 'lineaire' ? [{ x: 0.3, y: hauteur / 2 }, { x: largeur - 0.3, y: hauteur / 2 }]
      : [{ x: largeur / 2, y: hauteur / 2 }];
  dessinerTraces(ctx, [{ type, points, deduction: false, repere: '', style }], mm, mm);
}
