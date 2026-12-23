// Règlements d'honoraires par affaire, dépliables par mission, alignés mois par mois sous les
// colonnes (HonorairesParMois). Barre grise : durée au planning. Bloc : règlement du mois.
import { useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { clsx } from 'clsx';
import { AnimatePresence, motion, type Transition } from 'motion/react';
import { IconChevronRight } from '@tabler/icons-react';
import type { CelluleGantt, LigneGantt, LigneMissionGantt } from '../../lib/graphiqueHonoraires';
import type { StatutEcheance } from '../../lib/honorairesPlanning';

interface Props {
  lignes: LigneGantt[];
  nomAffaire: (projectId: string) => string;
  /** Géométrie partagée avec les colonnes : bord gauche du tracé, largeur d'un mois, nombre de mois. */
  gauche: number;
  pasMois: number;
  nbMois: number;
  /** Écran étroit : le nom passe au-dessus de la barre. */
  etroit: boolean;
  /** Rang du mois en cours dans la période, -1 s'il n'y est pas. */
  enCours: number;
  actif: number | null;
  onActif: (index: number | null) => void;
  visible: boolean;
  transition: (rang: number) => Transition;
  remplissage: (cle: StatutEcheance) => CSSProperties;
  libelles: Record<StatutEcheance, string>;
  libelleMois: (mois: string) => string;
  formatMontant: (n: number) => string;
  formatCourt: (n: number) => string;
}

const LIGNES_REPLIEES = 12;
const HAUTEUR_AFFAIRE = 40;
const HAUTEUR_MISSION = 34;
const HAUTEUR_NOM = 18;
const EPAISSEUR = 12;
const LARGEUR_MIN_MONTANT = 38;

export default function HonorairesGantt({
  lignes, nomAffaire, gauche, pasMois, nbMois, etroit, enCours, actif, onActif, visible, transition, remplissage,
  libelles, libelleMois, formatMontant, formatCourt,
}: Props) {
  const { t } = useTranslation();
  const [toutes, setToutes] = useState(false);
  const [ouvertes, setOuvertes] = useState<ReadonlySet<string>>(new Set());
  const affichees = toutes ? lignes : lignes.slice(0, LIGNES_REPLIEES);
  const supplement = etroit ? HAUTEUR_NOM : 0;

  const basculer = (id: string) => setOuvertes(avant => (avant.has(id) ? new Set([...avant].filter(x => x !== id)) : new Set([...avant, id])));
  const detail = (c: CelluleGantt) => `${libelleMois(c.mois)} : ${c.segments.map(s => `${libelles[s.cle]} ${formatMontant(s.montant)}`).join(', ')}`;
  const resume = (l: { cellules: CelluleGantt[]; total: number }) => [...l.cellules.map(detail), `${t('honoraires_total')} ${formatMontant(l.total)}`].join('. ');
  const nomMission = (l: LigneMissionGantt) => l.mission.code || l.mission.nom || t('honoraires_gantt_hors_contrat');
  const placeNom = (retrait: number): CSSProperties => ({ left: retrait, ...(etroit ? { top: 2, right: 56 } : { bottom: 4, width: gauche - 16 - retrait }) });

  const trace = (l: { cellules: CelluleGantt[]; total: number; debut: number; fin: number }, rang: number, hauteur: number, principal: boolean): ReactNode => (
    <div aria-hidden="true">
      <motion.span
        className="absolute" initial={{ scaleX: 0 }} animate={{ scaleX: visible ? 1 : 0 }} transition={transition(rang)}
        style={{ left: gauche + pasMois * l.debut + 1, width: Math.max(1, pasMois * (l.fin - l.debut + 1) - 2), bottom: 6, height: EPAISSEUR, borderRadius: 4, originX: 0, background: 'var(--tblr-border)' }}
      />
      {l.cellules.map(c => (
        <motion.span
          key={c.mois} className="absolute flex flex-col items-center justify-end" title={detail(c)}
          initial={{ opacity: 0 }} animate={{ opacity: visible ? 1 : 0 }} transition={transition(rang + c.index)}
          style={{ left: gauche + pasMois * c.index + 1, width: Math.max(1, pasMois - 2), bottom: 6, height: hauteur - 6 }}
        >
          {pasMois >= LARGEUR_MIN_MONTANT && (
            <span className="mb-[3px] whitespace-nowrap text-[0.6875rem] leading-none tabular-nums" style={{ color: 'var(--tblr-text)' }}>{formatCourt(c.total)}</span>
          )}
          <span className="flex w-full shrink-0 overflow-hidden" style={{ height: EPAISSEUR, borderRadius: 4, background: 'var(--tblr-surface)' }}>
            {c.segments.map(s => <span key={s.cle} style={{ ...remplissage(s.cle), borderRadius: c.segments.length === 1 ? 4 : 0, flexGrow: Math.abs(s.montant), flexBasis: 0 }} />)}
          </span>
        </motion.span>
      ))}
      <span
        className={clsx('absolute text-xs tabular-nums', principal && 'font-semibold')}
        style={{ color: principal ? 'var(--tblr-text)' : 'var(--tblr-muted)', ...(etroit ? { top: 2, right: 0 } : { bottom: 4, left: gauche + pasMois * nbMois + 8 }) }}
      >{formatCourt(l.total)}</span>
    </div>
  );

  if (!lignes.length) return null;
  return (
    <>
    <div className="relative">
      {enCours >= 0 && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-y-0" style={{ left: gauche + pasMois * enCours, width: pasMois, background: 'var(--tblr-primary-lt)' }} />
      )}
      <div className="relative flex items-end justify-between pb-1 pt-3">
        <h3 className="subheader">{t('honoraires_gantt_titre')}</h3>
        <span className="subheader" aria-hidden="true">{t('honoraires_total')}</span>
      </div>
      <ul
        className="relative"
        onPointerMove={e => {
          const i = Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - gauche) / pasMois);
          onActif(i >= 0 && i < nbMois ? i : null);
        }}
        onPointerLeave={() => onActif(null)}
      >
        {actif !== null && (
          <li aria-hidden="true" className="pointer-events-none absolute inset-y-0" style={{ left: gauche + pasMois * actif, width: pasMois, background: 'var(--tblr-text)', opacity: 0.07 }} />
        )}
        {affichees.map((ligne, rang) => {
          const ouverte = ouvertes.has(ligne.project_id);
          return (
            <li key={ligne.project_id} className="relative" style={{ borderTop: '1px solid var(--tblr-border)' }}>
              <div className="relative" style={{ height: HAUTEUR_AFFAIRE + supplement }}>
                {trace(ligne, rang, HAUTEUR_AFFAIRE, true)}
                <button
                  type="button" aria-expanded={ouverte} onClick={() => basculer(ligne.project_id)} title={nomAffaire(ligne.project_id)}
                  className="absolute flex items-center gap-1 text-left text-xs font-medium" style={{ color: 'var(--tblr-text)', ...placeNom(0) }}
                >
                  <IconChevronRight size={14} aria-hidden="true" className={clsx('shrink-0 transition-transform motion-reduce:transition-none', ouverte && 'rotate-90')} />
                  <span className="truncate">{nomAffaire(ligne.project_id)}</span>
                </button>
                <span className="sr-only">{resume(ligne)}</span>
              </div>
              <AnimatePresence initial={false}>
                {ouverte && (
                  <motion.ul
                    className="overflow-hidden" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={transition(0)}
                  >
                    {ligne.missions.map((m, i) => (
                      <li key={m.mission.id} className="relative" style={{ height: HAUTEUR_MISSION + supplement, borderTop: '1px solid var(--tblr-border)' }}>
                        {trace(m, i, HAUTEUR_MISSION, false)}
                        <span className="absolute flex gap-3 text-xs" title={m.mission.nom || undefined} style={{ color: 'var(--tblr-text)', ...placeNom(18) }}>
                          <span className="truncate">{nomMission(m)}</span>
                          {m.mission.pct !== null && (
                            <span className="shrink-0 tabular-nums" style={{ color: 'var(--tblr-muted)' }}>{m.mission.pct.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %</span>
                          )}
                        </span>
                        <span className="sr-only">{resume(m)}</span>
                      </li>
                    ))}
                  </motion.ul>
                )}
              </AnimatePresence>
            </li>
          );
        })}
      </ul>
      {lignes.length > LIGNES_REPLIEES && (
        <button type="button" className="btn btn-ghost relative mt-1 text-xs" aria-expanded={toutes} onClick={() => setToutes(v => !v)}>
          {toutes ? t('honoraires_gantt_reduire') : t('honoraires_gantt_toutes', { total: lignes.length })}
        </button>
      )}
    </div>
    <p className="mt-2 text-xs" style={{ color: 'var(--tblr-muted)' }}>{t('honoraires_gantt_legende')}</p>
    </>
  );
}
