// Honoraires HT par mois : colonnes empilées animées (encaissé, facturé, à facturer en hachuré),
// puis Gantt des affaires et de leurs missions sur les mêmes mois.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { clsx } from 'clsx';
import { animate, motion, useInView, useReducedMotion, type Transition } from 'motion/react';
import HonorairesGantt from './HonorairesGantt';
import { empilerMois, graduations, lignesGantt, ORDRE_SERIES, pasEtiquettes, type ColonneMois, type ModeGraphique } from '../../lib/graphiqueHonoraires';
import type { LigneMois, StatutEcheance } from '../../lib/honorairesPlanning';
import type { AffairePrevue } from '../../lib/previsionnelMissions';
import { DEFAULT_SPRING } from '../../lib/motion';

interface Props {
  lignes: LigneMois[];
  affaires: AffairePrevue[];
  nomAffaire: (projectId: string) => string;
  /** Mois en cours (AAAA-MM), surligné sur les colonnes et le Gantt. */
  moisCourant: string;
  libelles: Record<StatutEcheance, string>;
  couleurs: Record<StatutEcheance, string>;
  libelleMois: (mois: string) => string;
  formatMontant: (n: number) => string;
}

const HAUTEUR = 300;
const MARGE = { haut: 26, bas: 28, gauche: 52, droite: 52 };
/** À partir de cette largeur, les noms des affaires tiennent à gauche du tracé. */
const LARGEUR_NOMS_A_GAUCHE = 640;
const MARGE_NOMS = 200;
const LARGEUR_COLONNE_MAX = 44;
const LARGEUR_MIN_TOTAUX = 44;
const DECALAGE_COLONNE_S = 0.045;
const DUREE_ENTREE_MAX_S = 0.6;
const LARGEUR_BULLE = 208;
const INSTANTANE: Transition = { duration: 0 };
const TEXTE_AXE = { fontSize: '0.6875rem', fill: 'var(--tblr-muted)' };

const enMilliers = (v: number) => (v === 0 ? '0' : `${(v / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} k`);

/** Largeur réelle du conteneur : le dessin se fait en pixels, le texte n'est jamais étiré. */
function useLargeur() {
  const ref = useRef<HTMLDivElement>(null);
  const [largeur, setLargeur] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mesurer = () => setLargeur(el.clientWidth);
    mesurer();
    const observer = new ResizeObserver(mesurer);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, largeur };
}

/** Montant qui défile vers sa nouvelle valeur ; les lecteurs d'écran lisent la valeur finale. */
function MontantAnime({ valeur, format, immediat }: { valeur: number; format: (n: number) => string; immediat: boolean }) {
  const affiche = useRef(0);
  const [courant, setCourant] = useState(0);
  useEffect(() => {
    if (immediat) { affiche.current = valeur; setCourant(valeur); return; }
    const controle = animate(affiche.current, valeur, {
      ...DEFAULT_SPRING, visualDuration: 0.6,
      onUpdate: v => { affiche.current = v; setCourant(v); },
    });
    return () => controle.stop();
  }, [valeur, immediat]);
  return <><span aria-hidden="true">{format(courant)}</span><span className="sr-only">{format(valeur)}</span></>;
}

export default function HonorairesParMois({ lignes, affaires, nomAffaire, moisCourant, libelles, couleurs, libelleMois, formatMontant }: Props) {
  const { t } = useTranslation();
  const idHachures = useId();
  const reduit = !!useReducedMotion();
  const { ref, largeur } = useLargeur();
  const visible = useInView(ref, { once: true, amount: 0.2 });
  const [entree, setEntree] = useState(true);
  const [affichees, setAffichees] = useState<ReadonlySet<StatutEcheance>>(() => new Set(ORDRE_SERIES));
  const [cumulAffiche, setCumulAffiche] = useState(true);
  const [mode, setMode] = useState<ModeGraphique>('montant');
  const [actif, setActif] = useState<number | null>(null);
  const [arret, setArret] = useState(0);
  const [donnees, setDonnees] = useState(false);
  const zones = useRef<(SVGRectElement | null)[]>([]);

  const colonnes = useMemo(() => empilerMois(lignes, affichees, mode), [lignes, affichees, mode]);
  const gantt = useMemo(() => lignesGantt(affaires, lignes.map(l => l.mois), affichees), [affaires, lignes, affichees]);
  const avecCumul = cumulAffiche && mode === 'montant';

  // Le décalage colonne par colonne ne sert qu'à l'arrivée du graphique : ensuite, un filtre
  // ou un changement de mode doit répondre tout de suite.
  useEffect(() => {
    if (!visible) return;
    const minuteur = window.setTimeout(() => setEntree(false), (DUREE_ENTREE_MAX_S + 0.4) * 1000);
    return () => window.clearTimeout(minuteur);
  }, [visible]);
  useEffect(() => { setActif(null); setArret(0); }, [lignes]);

  const basculer = (cle: StatutEcheance) => setAffichees(avant => {
    if (!avant.has(cle)) return new Set([...avant, cle]);
    return avant.size === 1 ? avant : new Set([...avant].filter(c => c !== cle));
  });

  const etroit = largeur < LARGEUR_NOMS_A_GAUCHE;
  const gauche = etroit ? MARGE.gauche : MARGE_NOMS;
  const traceL = Math.max(0, largeur - gauche - MARGE.droite);
  const pasMois = colonnes.length ? traceL / colonnes.length : 0;
  const barre = Math.max(1, Math.min(LARGEUR_COLONNE_MAX, pasMois * 0.66));
  const centre = (i: number) => gauche + pasMois * (i + 0.5);
  const bas = HAUTEUR - MARGE.bas;

  const valeursBasses = colonnes.flatMap(c => c.segments.map(s => s.bas));
  const reperes = graduations(Math.min(0, ...valeursBasses), Math.max(0, ...colonnes.map(c => c.sommet)));
  const echelle = (liste: number[]) => {
    const min = liste[0];
    const etendue = liste[liste.length - 1] - min || 1;
    return (v: number) => bas - ((v - min) / etendue) * (bas - MARGE.haut);
  };
  const y = echelle(reperes);
  const reperesCumul = graduations(Math.min(0, ...colonnes.map(c => c.cumul)), Math.max(0, ...colonnes.map(c => c.cumul)));
  const yCumul = echelle(reperesCumul);
  const traceCumul = colonnes.map((c, i) => `${i ? 'L' : 'M'}${centre(i)},${yCumul(c.cumul)}`).join(' ');

  const enCours = colonnes.findIndex(c => c.mois === moisCourant);
  const etape = pasEtiquettes(pasMois);
  const decalage = (i: number) => Math.min(DECALAGE_COLONNE_S, DUREE_ENTREE_MAX_S / Math.max(1, colonnes.length)) * i;
  const transition = (i: number): Transition => (reduit ? INSTANTANE : entree ? { ...DEFAULT_SPRING, visualDuration: 0.6, delay: decalage(i) } : DEFAULT_SPRING);

  const auClavier = (e: KeyboardEvent, i: number) => {
    const cible = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: colonnes.length - 1 }[e.key];
    if (e.key === 'Escape') setActif(null);
    if (cible === undefined) return;
    e.preventDefault();
    zones.current[Math.max(0, Math.min(colonnes.length - 1, cible))]?.focus();
  };
  const quitter = (e: PointerEvent) => { if (e.pointerType === 'mouse') setActif(null); };

  const resume = (c: ColonneMois) => [
    libelleMois(c.mois),
    ...c.segments.filter(s => affichees.has(s.cle)).map(s => `${libelles[s.cle]} ${formatMontant(s.montant)}`),
    `${t('honoraires_total')} ${formatMontant(c.total)}`,
    ...(avecCumul ? [`${t('honoraires_cumul')} ${formatMontant(c.cumul)}`] : []),
  ].join(', ');

  const fond = (cle: StatutEcheance) => (cle === 'prevu' ? `url(#${idHachures})` : couleurs[cle]);
  const pastille = (cle: StatutEcheance) => ({
    background: cle === 'prevu' ? `repeating-linear-gradient(135deg, ${couleurs.prevu} 0 2px, transparent 2px 4px)` : couleurs[cle],
    border: `1px solid ${couleurs[cle]}`,
  });
  const boutonMode = (cle: ModeGraphique, libelle: string) => (
    <button
      type="button" aria-pressed={mode === cle} onClick={() => setMode(cle)}
      className={clsx('px-3 py-1.5 text-xs font-semibold', cle === 'part' && 'border-l border-[var(--tblr-border)]',
        mode === cle ? 'bg-[var(--tblr-primary-lt)] text-[var(--tblr-primary)]' : 'text-[var(--tblr-muted)]')}
    >{libelle}</button>
  );
  const classeSerie = (active: boolean) => clsx('btn btn-ghost text-xs', !active && 'line-through opacity-60');

  const survolee = actif === null ? null : colonnes[actif];
  const bulleX = actif === null ? 0 : Math.max(0, Math.min(largeur - LARGEUR_BULLE, centre(actif) + (centre(actif) > largeur / 2 ? -LARGEUR_BULLE - barre / 2 - 8 : barre / 2 + 8)));

  return (
    <div className="card">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="subheader">{t('honoraires_par_mois')}</h2>
          <p className="text-2xl font-semibold tabular-nums" style={{ color: 'var(--tblr-text)' }}>
            <MontantAnime valeur={colonnes[colonnes.length - 1]?.cumul ?? 0} format={formatMontant} immediat={reduit} />
          </p>
          <p className="text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('honoraires_graph_total_affiche')}</p>
        </div>
        <div className="inline-flex overflow-hidden rounded border border-[var(--tblr-border)]" role="group" aria-label={t('honoraires_graph_mode')}>
          {boutonMode('montant', t('honoraires_graph_montant'))}
          {boutonMode('part', t('honoraires_graph_part'))}
        </div>
      </div>

      <div className="mb-2 flex flex-wrap gap-1" role="group" aria-label={t('honoraires_graph_series')}>
        {ORDRE_SERIES.map(cle => (
          <button key={cle} type="button" className={classeSerie(affichees.has(cle))} aria-pressed={affichees.has(cle)} onClick={() => basculer(cle)}>
            <span className="inline-block h-3 w-3 shrink-0" style={pastille(cle)} aria-hidden="true" /> {libelles[cle]}
          </button>
        ))}
        {mode === 'montant' && (
          <button type="button" className={classeSerie(cumulAffiche)} aria-pressed={cumulAffiche} onClick={() => setCumulAffiche(v => !v)}>
            <span className="inline-block h-0.5 w-4 shrink-0" style={{ background: 'var(--tblr-text)' }} aria-hidden="true" /> {t('honoraires_graph_cumul_axe')}
          </button>
        )}
      </div>

      <div ref={ref} className="relative" style={{ height: HAUTEUR }}>
        {largeur > 0 && (
          <svg width={largeur} height={HAUTEUR} role="group" aria-label={t('honoraires_graph_aria')} className="block">
            <defs>
              <pattern id={idHachures} width={6} height={6} patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                <rect width={6} height={6} style={{ fill: 'var(--tblr-surface)' }} />
                <line x1={0} y1={0} x2={0} y2={6} strokeWidth={4} style={{ stroke: couleurs.prevu }} />
              </pattern>
            </defs>

            <g aria-hidden="true">
              {enCours >= 0 && (
                <rect x={gauche + pasMois * enCours} y={MARGE.haut} width={pasMois} height={HAUTEUR - MARGE.haut} style={{ fill: 'var(--tblr-primary-lt)' }} />
              )}
              {reperes.map(v => (
                <g key={v}>
                  <line x1={gauche} x2={gauche + traceL} y1={y(v)} y2={y(v)} style={{ stroke: v === 0 ? 'var(--tblr-muted)' : 'var(--tblr-border)' }} />
                  <text x={gauche - 8} y={y(v) + 4} textAnchor="end" style={TEXTE_AXE}>{mode === 'part' ? `${v} %` : enMilliers(v)}</text>
                </g>
              ))}
              {avecCumul && reperesCumul.map(v => (
                <text key={v} x={gauche + traceL + 8} y={yCumul(v) + 4} style={TEXTE_AXE}>{enMilliers(v)}</text>
              ))}

              {actif !== null && (
                <rect x={gauche + pasMois * actif} y={MARGE.haut} width={pasMois} height={bas - MARGE.haut} style={{ fill: 'var(--tblr-text)', opacity: 0.07 }} />
              )}

              {colonnes.map((c, i) => (
                <g key={c.mois}>
                  {c.segments.map(s => (
                    <motion.rect
                      key={s.cle} x={centre(i) - barre / 2} width={barre}
                      initial={reduit ? false : { attrY: y(0), height: 0 }}
                      animate={visible || reduit ? { attrY: y(s.haut), height: Math.max(0, y(s.bas) - y(s.haut)) } : { attrY: y(0), height: 0 }}
                      transition={transition(i)} style={{ fill: fond(s.cle) }}
                    />
                  ))}
                  {mode === 'montant' && pasMois >= LARGEUR_MIN_TOTAUX && c.total !== 0 && (
                    <motion.text
                      x={centre(i)} textAnchor="middle"
                      initial={reduit ? false : { attrY: y(0) - 6, opacity: 0 }}
                      animate={visible || reduit ? { attrY: y(c.sommet) - 6, opacity: 1 } : { attrY: y(0) - 6, opacity: 0 }}
                      transition={transition(i)}
                      style={{ fontSize: '0.6875rem', fontWeight: 600, fill: 'var(--tblr-text)' }}
                    >{enMilliers(c.total)}</motion.text>
                  )}
                  {i % etape === 0 && (
                    <text x={centre(i)} y={HAUTEUR - 8} textAnchor="middle" style={i === enCours ? { ...TEXTE_AXE, fill: 'var(--tblr-primary)', fontWeight: 600 } : TEXTE_AXE}>{libelleMois(c.mois)}</text>
                  )}
                </g>
              ))}

              {avecCumul && (
                <motion.path
                  fill="none" strokeWidth={2} strokeLinejoin="round" style={{ stroke: 'var(--tblr-text)' }}
                  initial={reduit ? false : { pathLength: 0, d: traceCumul }}
                  animate={{ pathLength: visible || reduit ? 1 : 0, d: traceCumul }}
                  transition={reduit ? INSTANTANE : { d: DEFAULT_SPRING, pathLength: { duration: 0.9, ease: 'easeOut' } }}
                />
              )}
            </g>

            {colonnes.map((c, i) => (
              <rect
                key={c.mois} ref={el => { zones.current[i] = el; }}
                x={gauche + pasMois * i} y={MARGE.haut} width={pasMois} height={bas - MARGE.haut}
                fill="transparent" role="img" aria-label={resume(c)} tabIndex={i === arret ? 0 : -1} style={{ outline: 'none' }}
                onPointerEnter={() => setActif(i)} onPointerLeave={quitter}
                onFocus={() => { setActif(i); setArret(i); }} onBlur={() => setActif(null)} onKeyDown={e => auClavier(e, i)}
              />
            ))}
          </svg>
        )}

        {survolee && (
          <div
            className="pointer-events-none absolute rounded px-3 py-2 text-xs" aria-hidden="true"
            style={{ left: bulleX, top: MARGE.haut, width: LARGEUR_BULLE, background: 'var(--tblr-surface)', border: '1px solid var(--tblr-border)', boxShadow: 'var(--tblr-shadow)', color: 'var(--tblr-text)' }}
          >
            <p className="subheader mb-1">{libelleMois(survolee.mois)}</p>
            {survolee.segments.filter(s => affichees.has(s.cle)).map(s => (
              <p key={s.cle} className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 shrink-0" style={pastille(s.cle)} />
                <span className="flex-1" style={{ color: 'var(--tblr-muted)' }}>{libelles[s.cle]}</span>
                <strong className="tabular-nums">{mode === 'part' ? `${Math.round(s.haut - s.bas)} %` : formatMontant(s.montant)}</strong>
              </p>
            ))}
            <p className="mt-1 flex justify-between pt-1" style={{ borderTop: '1px solid var(--tblr-border)' }}>
              <span>{t('honoraires_total')}</span><strong className="tabular-nums">{formatMontant(survolee.total)}</strong>
            </p>
            {avecCumul && <p className="flex justify-between"><span style={{ color: 'var(--tblr-muted)' }}>{t('honoraires_cumul')}</span><span className="tabular-nums">{formatMontant(survolee.cumul)}</span></p>}
          </div>
        )}
      </div>

      {largeur > 0 && (
        <HonorairesGantt
          lignes={gantt} nomAffaire={nomAffaire} enCours={enCours} gauche={gauche} pasMois={pasMois} nbMois={colonnes.length} etroit={etroit}
          actif={actif} onActif={setActif} visible={visible || reduit} transition={transition} remplissage={pastille}
          libelles={libelles} libelleMois={libelleMois} formatMontant={formatMontant} formatCourt={enMilliers}
        />
      )}

      <button type="button" className="btn btn-ghost mt-2 text-xs" aria-expanded={donnees} onClick={() => setDonnees(v => !v)}>
        {donnees ? t('honoraires_graph_masquer_donnees') : t('honoraires_graph_afficher_donnees')}
      </button>
      {donnees && (
        <div className="mt-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr style={{ background: 'var(--tblr-surface-2)' }}>
              <th scope="col" className="p-2 text-left">{t('honoraires_mois')}</th>
              {ORDRE_SERIES.filter(c => affichees.has(c)).map(c => <th key={c} scope="col" className="p-2 text-right">{libelles[c]}</th>)}
              <th scope="col" className="p-2 text-right">{t('honoraires_total')}</th>
              <th scope="col" className="p-2 text-right">{t('honoraires_cumul')}</th>
            </tr></thead>
            <tbody>
              {colonnes.map(c => (
                <tr key={c.mois} style={{ borderTop: '1px solid var(--tblr-border)' }}>
                  <th scope="row" className="p-2 text-left font-normal">{libelleMois(c.mois)}</th>
                  {c.segments.filter(s => affichees.has(s.cle)).map(s => <td key={s.cle} className="p-2 text-right tabular-nums">{formatMontant(s.montant)}</td>)}
                  <td className="p-2 text-right font-semibold tabular-nums">{formatMontant(c.total)}</td>
                  <td className="p-2 text-right tabular-nums">{formatMontant(c.cumul)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
