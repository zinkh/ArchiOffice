// Barre d'outils de l'atelier de métré.
import React from 'react';
import { useTranslation } from 'react-i18next';
import {
  IconAngle, IconArrowBackUp, IconArrowUpRight, IconArrowsHorizontal, IconCheck, IconLetterT, IconMagnet, IconPencil, IconSquare, IconPointer, IconRuler2, IconRulerMeasure, IconShape, IconShapeOff,
  IconTrash, IconZoomIn, IconZoomOut,
} from '@tabler/icons-react';
import type { TypePoste } from '../../lib/metreGeometrie';
import { COULEURS_ANNOTATION } from '../../lib/metreAnnotations';
import type { Outil } from './useAtelierMetre';

function Bouton({ cle, icone, actif, onClick, disabled }: { cle: string; icone: React.ReactNode; actif?: boolean; onClick: () => void; disabled?: boolean }) {
  const { t } = useTranslation();
  return (
    <button type="button" aria-label={t(cle)} title={t(cle)} aria-pressed={actif} onClick={onClick} disabled={disabled}
      className="inline-flex h-8 w-8 pointer-coarse:h-10 pointer-coarse:w-10 items-center justify-center rounded disabled:opacity-40 disabled:pointer-events-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)]"
      style={actif ? { background: 'var(--tblr-primary-lt)', color: 'var(--tblr-primary)' } : { color: 'var(--tblr-muted)' }}>
      {icone}
    </button>
  );
}

const Separateur = () => <span aria-hidden className="mx-1 h-5 w-px" style={{ background: 'var(--tblr-border)' }} />;

/** Couleur des annotations, sur la ligne d'aide : la barre d'outils ne change pas de hauteur. */
export function PastillesCouleur({ couleur, onCouleur }: { couleur: string; onCouleur: (c: string) => void }) {
  const { t } = useTranslation();
  return (
    <span role="group" aria-label={t('metres_couleur')} className="inline-flex items-center">
      {COULEURS_ANNOTATION.map(c => (
        <button key={c.valeur} type="button" aria-label={t(`metres_annot_couleur_${c.nom}`)} title={t(`metres_annot_couleur_${c.nom}`)}
          aria-pressed={couleur === c.valeur} onClick={() => onCouleur(c.valeur)}
          className="inline-flex h-6 w-6 pointer-coarse:h-10 pointer-coarse:w-10 items-center justify-center rounded outline-none focus-visible:ring-2 focus-visible:ring-[var(--tblr-primary)]">
          <span aria-hidden className="h-4 w-4 rounded" style={{ background: c.valeur, border: '1px solid var(--tblr-border)', outline: couleur === c.valeur ? '2px solid var(--tblr-text)' : undefined, outlineOffset: 1 }} />
        </button>
      ))}
    </span>
  );
}

export function MetreBarre(props: {
  outil: Outil; onOutil: (o: Outil) => void; type: TypePoste | null; mesurable: boolean; page: boolean; calee: boolean;
  trace: number; onTerminer: () => void; onRetour: () => void;
  selection: boolean; onSupprimer: () => void;
  /** Présent quand l'annotation choisie porte un texte modifiable. */
  onTexte?: () => void;
  ortho: boolean; onOrtho: () => void; accroche: boolean; onAccroche: () => void;
  zoom: number; onZoom: (z: number) => void;
}) {
  const { t } = useTranslation();
  const { outil, onOutil, type, zoom } = props;
  return (
    <div role="toolbar" aria-label={t('metres_outils')} className="flex flex-wrap items-center gap-0.5 border-b px-2 py-1"
      style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface)' }}>
      <Bouton cle="metres_outil_selection" icone={<IconPointer size={18} />} actif={outil === 'selection'} onClick={() => onOutil('selection')} />
      <Bouton cle="metres_outil_calage" icone={<IconRuler2 size={18} />} actif={outil === 'calage'} disabled={!props.page} onClick={() => onOutil('calage')} />
      <Bouton cle="metres_outil_controle" icone={<IconRulerMeasure size={18} />} actif={outil === 'controle'} disabled={!props.calee} onClick={() => onOutil('controle')} />
      <Separateur />
      <Bouton cle="metres_outil_ajout" icone={<IconShape size={18} />} actif={outil === 'ajout'} disabled={!props.mesurable} onClick={() => onOutil('ajout')} />
      <Bouton cle="metres_outil_deduction" icone={<IconShapeOff size={18} />} actif={outil === 'deduction'} disabled={!props.mesurable || type === 'comptage'} onClick={() => onOutil('deduction')} />
      <Separateur />
      <Bouton cle="metres_annot_texte" icone={<IconLetterT size={18} />} actif={outil === 'texte'} disabled={!props.page} onClick={() => onOutil('texte')} />
      <Bouton cle="metres_annot_fleche" icone={<IconArrowUpRight size={18} />} actif={outil === 'fleche'} disabled={!props.page} onClick={() => onOutil('fleche')} />
      <Bouton cle="metres_annot_cote" icone={<IconArrowsHorizontal size={18} />} actif={outil === 'cote'} disabled={!props.calee} onClick={() => onOutil('cote')} />
      <Bouton cle="metres_annot_cadre" icone={<IconSquare size={18} />} actif={outil === 'cadre'} disabled={!props.page} onClick={() => onOutil('cadre')} />
      <Separateur />
      <Bouton cle="metres_terminer" icone={<IconCheck size={18} />} disabled={!props.trace} onClick={props.onTerminer} />
      <Bouton cle="metres_retour_point" icone={<IconArrowBackUp size={18} />} disabled={!props.trace} onClick={props.onRetour} />
      {props.onTexte && <Bouton cle="metres_annot_modifier" icone={<IconPencil size={18} />} onClick={props.onTexte} />}
      <Bouton cle="metres_supprimer_forme" icone={<IconTrash size={18} />} disabled={!props.selection} onClick={props.onSupprimer} />
      <Separateur />
      <Bouton cle="metres_ortho" icone={<IconAngle size={18} />} actif={props.ortho} onClick={props.onOrtho} />
      <Bouton cle="metres_accrochage" icone={<IconMagnet size={18} />} actif={props.accroche} onClick={props.onAccroche} />
      <span className="ml-auto inline-flex items-center gap-1">
        <Bouton cle="metres_zoom_moins" icone={<IconZoomOut size={18} />} onClick={() => props.onZoom(Math.max(0.1, zoom / 1.25))} />
        <span className="w-12 text-center text-xs tabular-nums" style={{ color: 'var(--tblr-muted)' }}>{Math.round(zoom * 100)} %</span>
        <Bouton cle="metres_zoom_plus" icone={<IconZoomIn size={18} />} onClick={() => props.onZoom(Math.min(4, zoom * 1.25))} />
      </span>
    </div>
  );
}
