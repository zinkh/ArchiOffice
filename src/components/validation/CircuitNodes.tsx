// Nœuds et liens du circuit de validation dessinés avec React Flow (@xyflow/react, styles de base
// seulement). Charte DESIGN.md : surfaces et traits en var(--tblr-*), la couleur ne signale
// qu'un état (vert approuvé, rouge rejeté, bleu en cours) ; rayons de 4 et 8 px.
import React, { useEffect, useState } from 'react';
import { Handle, Position, MarkerType, type Edge, type Node, type NodeProps } from '@xyflow/react';
import { useTranslation } from 'react-i18next';
import { IconCircleCheck, IconCircleX, IconPlayerPlay, IconUsers, IconUser, IconClock } from '@tabler/icons-react';
import {
  donneesEtape, issueFin, poigneeLien, type GrapheCircuit, type NoeudCircuit, type LienCircuit,
} from '../../lib/validationCircuit';

/** État d'un nœud dans le suivi d'un circuit lancé (absent dans l'éditeur). */
export type EtatNoeud = 'active' | 'approuvee' | 'rejetee' | 'attente';

export interface DonneesAffichage extends Record<string, unknown> {
  source: NoeudCircuit;
  /** Valideurs lisibles : noms et rôles. */
  resume?: string;
  etat?: EtatNoeud;
  enRetard?: boolean;
}

export type NoeudFlow = Node<DonneesAffichage>;

const COULEUR_ETAT: Record<EtatNoeud, string> = {
  active: 'var(--tblr-primary)',
  approuvee: 'var(--tblr-success)',
  rejetee: 'var(--tblr-danger)',
  attente: 'var(--tblr-border)',
};

const poignee: React.CSSProperties = {
  width: 10, height: 10, borderRadius: 4, border: '2px solid var(--tblr-surface)',
};

function Carte({ etat, selected, enRetard, children, largeur = 200 }: { etat?: EtatNoeud; selected?: boolean; enRetard?: boolean; children: React.ReactNode; largeur?: number }) {
  const bord = etat ? COULEUR_ETAT[etat] : selected ? 'var(--tblr-primary)' : 'var(--tblr-border)';
  return (
    <div
      className="text-[var(--tblr-text)]"
      style={{
        width: largeur, background: 'var(--tblr-surface)', borderRadius: 8,
        border: `${etat === 'active' || selected ? 2 : 1}px solid ${bord}`,
        boxShadow: selected ? '0 0 0 3px var(--tblr-primary-lt)' : 'var(--tblr-shadow)',
        outline: enRetard ? '2px dashed var(--tblr-warning)' : undefined, outlineOffset: 3,
      }}
    >
      {children}
    </div>
  );
}

function NoeudDebut({ data, selected }: NodeProps<NoeudFlow>) {
  const { t } = useTranslation();
  return (
    <Carte selected={selected} etat={data.etat} largeur={140}>
      <div className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold">
        <IconPlayerPlay size={14} style={{ color: 'var(--tblr-muted)' }} /> {t('circuit_debut')}
      </div>
      <Handle type="source" position={Position.Bottom} style={{ ...poignee, background: 'var(--tblr-muted)' }} />
    </Carte>
  );
}

function NoeudEtape({ data, selected }: NodeProps<NoeudFlow>) {
  const { t } = useTranslation();
  const d = donneesEtape(data.source);
  return (
    <Carte selected={selected} etat={data.etat} enRetard={data.enRetard}>
      <Handle type="target" position={Position.Top} style={{ ...poignee, background: 'var(--tblr-muted)' }} />
      <div className="px-3 py-2">
        <div className="text-sm font-bold truncate" title={d.libelle}>{d.libelle || t('circuit_etape_sans_nom')}</div>
        <div className="mt-1 flex items-center gap-1 text-[0.6875rem] text-[var(--tblr-muted)]">
          {d.assignes.length > 1 || d.assignes.some(a => a.type === 'role') ? <IconUsers size={12} /> : <IconUser size={12} />}
          <span className="truncate" title={data.resume}>{data.resume || t('circuit_personne')}</span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1 text-[0.6875rem] text-[var(--tblr-muted)]">
          <span className="px-1.5" style={{ border: '1px solid var(--tblr-border)', borderRadius: 4 }}>
            {d.regle === 'tous' ? t('circuit_regle_tous_court') : t('circuit_regle_un_court')}
          </span>
          {d.jonction && <span className="px-1.5" style={{ border: '1px solid var(--tblr-border)', borderRadius: 4 }}>{t('circuit_jonction_court')}</span>}
          {d.delai_jours ? <span className="inline-flex items-center gap-0.5"><IconClock size={11} />{t('circuit_delai_court', { n: d.delai_jours })}</span> : null}
        </div>
      </div>
      <Handle id="approuve" type="source" position={Position.Bottom} title={t('circuit_sortie_approuve')}
        style={{ ...poignee, background: 'var(--tblr-success)' }} />
      <Handle id="rejete" type="source" position={Position.Right} title={t('circuit_sortie_rejete')}
        style={{ ...poignee, background: 'var(--tblr-danger)' }} />
    </Carte>
  );
}

function NoeudFin({ data, selected }: NodeProps<NoeudFlow>) {
  const { t } = useTranslation();
  const rejet = issueFin(data.source) === 'rejete';
  const c = rejet ? 'var(--tblr-danger)' : 'var(--tblr-success)';
  return (
    <Carte selected={selected} etat={data.etat} largeur={140}>
      <Handle type="target" position={Position.Top} style={{ ...poignee, background: 'var(--tblr-muted)' }} />
      <div className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-bold">
        {rejet ? <IconCircleX size={14} style={{ color: c }} /> : <IconCircleCheck size={14} style={{ color: c }} />}
        {rejet ? t('circuit_fin_rejete') : t('circuit_fin_approuve')}
      </div>
    </Carte>
  );
}

export const TYPES_NOEUDS = { debut: NoeudDebut, etape: NoeudEtape, fin: NoeudFin };

/** Lien React Flow d'après un lien du circuit : vert plein pour « approuvé », rouge pointillé pour « rejeté ». */
export function versLienFlow(l: LienCircuit, types: Map<string, string>, actif = false): Edge {
  const rejet = types.get(l.source) === 'etape' && poigneeLien(l) === 'rejete';
  const couleur = rejet ? 'var(--tblr-danger)' : actif ? 'var(--tblr-primary)' : 'var(--tblr-muted)';
  return {
    id: l.id, source: l.source, target: l.target, sourceHandle: l.sourceHandle ?? undefined,
    type: 'smoothstep',
    animated: actif,
    style: { stroke: couleur, strokeWidth: 1.5, strokeDasharray: rejet ? '6 4' : undefined },
    markerEnd: { type: MarkerType.ArrowClosed, color: couleur, width: 16, height: 16 },
  };
}

export function versNoeudsFlow(g: GrapheCircuit, resume: (n: NoeudCircuit) => string | undefined, etat?: (n: NoeudCircuit) => Pick<DonneesAffichage, 'etat' | 'enRetard'>): NoeudFlow[] {
  return g.nodes.map(n => ({
    id: n.id, type: n.type, position: n.position,
    data: { source: n, resume: n.type === 'etape' ? resume(n) : undefined, ...(etat?.(n) ?? {}) },
  }));
}

/** Mode clair ou sombre de l'application (classe `dark` sur <html>), pour forceColorMode de React Flow. */
export function useModeSombre(): boolean {
  const lire = () => typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
  const [sombre, setSombre] = useState(lire);
  useEffect(() => {
    const obs = new MutationObserver(() => setSombre(lire()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);
  return sombre;
}
