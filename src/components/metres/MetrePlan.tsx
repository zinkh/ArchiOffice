// La page PDF et ses tracés. Le calque SVG a pour repère les unités de la page : un tracé reste en place
// quel que soit le zoom. Le composant ne fait que dessiner et traduire les gestes en points de page.
import React, { useEffect, useRef, useState } from 'react';
import { Document, Page } from 'react-pdf';
import { useTranslation } from 'react-i18next';
import './pdfMetre';
import { resolveSignedUrl } from '../../lib/signedStorageUrl';
import { ratioPixels } from '../../lib/atelierMetre';
import type { Point, TypePoste } from '../../lib/metreGeometrie';
import { ancreTexte, decalageTexte, traitsAnnotation, type TypeAnnotation } from '../../lib/metreAnnotations';

export interface TracePlan {
  id: string;
  type: TypePoste;
  couleur: string;
  deduction: boolean;
  points: Point[];
  /** Présent pour une annotation (texte, flèche, cote, cadre) : elle ne se mesure pas. */
  annotation?: { type: TypeAnnotation; texte: string };
}

interface Props {
  fileUrl: string;
  numero: number;
  largeur: number;
  hauteur: number;
  zoom: number;
  traces: TracePlan[];
  /** Tracé en cours, curseur compris. */
  brouillon: TracePlan | null;
  /** Cotes de calage ou de contrôle. */
  cotes: Point[][];
  selection: string | null;
  etiquette: string | null;
  curseur: string;
  onClic: (p: Point, ortho: boolean) => void;
  onDoubleClic: () => void;
  onSurvol: (p: Point, ortho: boolean) => void;
  /** Sommet déplacé, inséré ou retiré sur la forme sélectionnée. */
  onPoints: (points: Point[]) => void;
}

const liste = (points: Point[]) => points.map(p => `${p.x},${p.y}`).join(' ');

/** `u` : unités de page par pixel d'écran, pour des textes et des pointes de taille constante. */
function Annotation({ trace, choisie, u }: { trace: TracePlan; choisie: boolean; u: number }) {
  const { type, texte } = trace.annotation!;
  const ancre = ancreTexte(type, trace.points);
  return (
    <g data-annotation={type} pointerEvents="none">
      {traitsAnnotation(type, trace.points, 12 * u).map((ligne, i) => (
        <polyline key={i} points={liste(ligne)} fill="none" stroke={trace.couleur} strokeWidth={choisie ? 3.5 : 2} vectorEffect="non-scaling-stroke" />
      ))}
      {texte && (
        <text x={ancre.x} y={ancre.y + (choisie && type === 'texte' ? -12 : decalageTexte(type, trace.points) * 9) * u} fontSize={13 * u} fontWeight={600} textAnchor="middle" dominantBaseline="middle"
          fill={trace.couleur} stroke="#ffffff" strokeWidth={4 * u} strokeLinejoin="round" paintOrder="stroke">{texte}</text>
      )}
    </g>
  );
}

function Forme({ trace, choisie, rayon }: { trace: TracePlan; choisie: boolean; rayon: number }) {
  const trait = {
    stroke: trace.couleur,
    strokeWidth: choisie ? 3.5 : 2,
    vectorEffect: 'non-scaling-stroke' as const,
    strokeDasharray: trace.deduction ? '6 4' : undefined,
  };
  if (trace.annotation) return <Annotation trace={trace} choisie={choisie} u={rayon / 5} />;
  if (trace.type === 'comptage') {
    return <>{trace.points.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={rayon} fill={trace.couleur} fillOpacity={0.75} {...trait} />)}</>;
  }
  if (trace.type === 'lineaire') return <polyline points={liste(trace.points)} fill="none" {...trait} />;
  return <polygon points={liste(trace.points)} fill={trace.deduction ? 'url(#metre-hachures)' : trace.couleur} fillOpacity={trace.deduction ? 1 : 0.25} {...trait} />;
}

export function MetrePlan(props: Props) {
  const { fileUrl, numero, largeur, hauteur, zoom, traces, brouillon, cotes, selection, etiquette, curseur } = props;
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  const [erreur, setErreur] = useState(false);
  const [deplace, setDeplace] = useState<{ points: Point[]; index: number } | null>(null);
  const [position, setPosition] = useState<Point | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  // Le relâché d'un point glissé produit aussi un clic : il ne doit pas désélectionner la forme.
  const poignee = useRef(false);

  useEffect(() => {
    let annule = false;
    setUrl(null);
    setErreur(false);
    resolveSignedUrl(fileUrl).then(u => { if (!annule) setUrl(u); }).catch(() => { if (!annule) setErreur(true); });
    return () => { annule = true; };
  }, [fileUrl]);

  const pointDe = (e: { clientX: number; clientY: number }): Point => {
    const boite = svg.current!.getBoundingClientRect();
    return {
      x: Math.min(largeur, Math.max(0, ((e.clientX - boite.left) / boite.width) * largeur)),
      y: Math.min(hauteur, Math.max(0, ((e.clientY - boite.top) / boite.height) * hauteur)),
    };
  };

  const choisie = traces.find(tr => tr.id === selection) ?? null;
  const points = deplace?.points ?? choisie?.points ?? [];
  const rayon = 5 / zoom;
  const ferme = choisie?.type === 'surface';

  const saisir = (e: React.PointerEvent, depart: Point[], index: number) => {
    e.stopPropagation();
    poignee.current = true;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setDeplace({ points: depart, index });
  };
  const bouger = (e: React.PointerEvent) => {
    const p = pointDe(e);
    if (deplace) setDeplace(d => d && { ...d, points: d.points.map((s, i) => (i === d.index ? p : s)) });
    else { setPosition(p); props.onSurvol(p, e.shiftKey); }
  };
  const lacher = () => {
    if (!deplace) return;
    const change = deplace.points.length !== choisie?.points.length
      || deplace.points.some((p, i) => p.x !== choisie.points[i].x || p.y !== choisie.points[i].y);
    if (change) props.onPoints(deplace.points);
    setDeplace(null);
  };

  if (erreur) return <p role="alert" className="p-6 text-sm" style={{ color: 'var(--tblr-danger)' }}>{t('metres_pdf_illisible')}</p>;

  return (
    <div className="relative bg-white mx-auto" style={{ width: largeur * zoom, height: hauteur * zoom }}>
      {/* Sans suspense={false}, react-pdf 11 jette l'erreur de lecture et tout l'écran disparaît. */}
      {url && (
        <Document file={url} suspense={false} onLoadError={() => setErreur(true)} loading={<p className="p-6 text-sm">{t('metres_chargement')}</p>}>
          <Page suspense={false} pageNumber={numero} scale={zoom} devicePixelRatio={ratioPixels(largeur, hauteur, zoom, window.devicePixelRatio || 1)}
            renderTextLayer={false} renderAnnotationLayer={false} />
        </Document>
      )}
      <svg
        ref={svg}
        className="absolute inset-0 select-none"
        width={largeur * zoom} height={hauteur * zoom} viewBox={`0 0 ${largeur} ${hauteur}`}
        style={{ cursor: curseur, touchAction: deplace ? 'none' : 'pan-x pan-y' }}
        role="img" aria-label={t('metres_plan')}
        onClick={e => { if (!poignee.current) props.onClic(pointDe(e), e.shiftKey); }}
        onPointerDownCapture={() => { poignee.current = false; }}
        onDoubleClick={props.onDoubleClic}
        onPointerMove={bouger}
        onPointerUp={lacher}
        onPointerCancel={() => setDeplace(null)}
        onPointerLeave={() => setPosition(null)}
      >
        <defs>
          <pattern id="metre-hachures" width={8 / zoom} height={8 / zoom} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width={8 / zoom} height={8 / zoom} fill="#ffffff" fillOpacity={0.6} />
            <line x1="0" y1="0" x2="0" y2={8 / zoom} stroke="#4b5563" strokeWidth={2 / zoom} />
          </pattern>
        </defs>
        {traces.filter(tr => tr.id !== selection).map(tr => <Forme key={tr.id} trace={tr} choisie={false} rayon={rayon} />)}
        {choisie && <Forme trace={{ ...choisie, points }} choisie rayon={rayon} />}
        {brouillon && <Forme trace={brouillon} choisie={false} rayon={rayon} />}
        {brouillon && (brouillon.type !== 'comptage' || brouillon.annotation) && brouillon.points.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={rayon * 0.6} fill={brouillon.couleur} />)}
        {cotes.map((cote, i) => (
          <g key={i}>
            <polyline points={liste(cote)} stroke="#111827" strokeWidth={2} strokeDasharray="4 3" vectorEffect="non-scaling-stroke" fill="none" />
            {cote.map((p, k) => <circle key={k} cx={p.x} cy={p.y} r={rayon * 0.7} fill="#111827" />)}
          </g>
        ))}
        {choisie && points.map((p, i) => (
          <React.Fragment key={i}>
            {choisie.type !== 'comptage' && (ferme || i < points.length - 1) && (() => {
              const s = points[(i + 1) % points.length];
              const m = { x: (p.x + s.x) / 2, y: (p.y + s.y) / 2 };
              return (
                <circle data-milieu cx={m.x} cy={m.y} r={rayon * 0.7} fill="#ffffff" stroke={choisie.couleur} vectorEffect="non-scaling-stroke"
                  style={{ cursor: 'copy' }} onClick={e => e.stopPropagation()}
                  onPointerDown={e => saisir(e, [...points.slice(0, i + 1), m, ...points.slice(i + 1)], i + 1)} />
              );
            })()}
            <circle data-sommet cx={p.x} cy={p.y} r={rayon} fill="#ffffff" stroke={choisie.couleur} strokeWidth={2} vectorEffect="non-scaling-stroke"
              style={{ cursor: 'move' }} onClick={e => e.stopPropagation()}
              onDoubleClick={e => {
                e.stopPropagation();
                if (choisie.annotation) return;
                if (points.length > (ferme ? 3 : choisie.type === 'lineaire' ? 2 : 1)) props.onPoints(points.filter((_, k) => k !== i));
              }}
              onPointerDown={e => saisir(e, points, i)} />
          </React.Fragment>
        ))}
        {etiquette && position && (
          <text x={position.x + 12 / zoom} y={position.y - 12 / zoom} fontSize={13 / zoom} fontWeight={600} fill="#111827"
            stroke="#ffffff" strokeWidth={3 / zoom} paintOrder="stroke" pointerEvents="none">{etiquette}</text>
        )}
      </svg>
    </div>
  );
}
