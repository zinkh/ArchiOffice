// Suivi d'un circuit de validation sur un document (fiche VISA aujourd'hui) : lancer un circuit,
// voir où il en est (schéma React Flow en lecture seule, étape en cours en bleu, franchies en
// vert, rejetées en rouge, retard en pointillé orange), décider si l'on est désigné, relancer,
// annuler, et relire les décisions.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ReactFlow, Background, Controls, type Edge } from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { useTranslation } from 'react-i18next';
import { IconCheck, IconX, IconBellRinging, IconPlayerPlay, IconBan, IconRoute } from '@tabler/icons-react';
import { apiFetch } from '../../lib/api';
import { useConfirmDialog } from '../ui/ConfirmDialog';
import { circuitsApi, type CircuitModele, type InstanceCircuit } from '../../lib/validationCircuitApi';
import type { DomaineValidation, StatutInstance } from '../../lib/validationCircuit';
import { TYPES_NOEUDS, useModeSombre, versLienFlow, versNoeudsFlow, type EtatNoeud } from './CircuitNodes';
import { resumeValideurs, type MembreEquipe } from './CircuitEditor';

interface Props {
  projectId: string;
  domaine: DomaineValidation;
  objetId: string;
  notifier: (message: string, type?: 'success' | 'error') => void;
  /** Appelé après une écriture (le document a pu changer : date de visa). */
  onChange?: () => void;
}

const COULEUR_STATUT: Record<StatutInstance, string> = {
  en_cours: 'var(--tblr-primary)',
  approuve: 'var(--tblr-success)',
  rejete: 'var(--tblr-danger)',
  annule: 'var(--tblr-muted)',
};

export function StatutCircuitBadge({ statut }: { statut: StatutInstance }) {
  const { t } = useTranslation();
  const c = COULEUR_STATUT[statut];
  return (
    <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[0.6875rem] font-bold whitespace-nowrap"
      style={{ borderRadius: 4, color: c, border: `1px solid ${c}`, background: `color-mix(in srgb, ${c} 12%, transparent)` }}>
      <IconRoute size={11} /> {t(`circuit_statut_${statut}`)}
    </span>
  );
}

const dateFr = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('fr-FR') : '');
const dateHeureFr = (iso: string) => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });

export function CircuitSuivi({ projectId, domaine, objetId, notifier, onChange }: Props) {
  const { t } = useTranslation();
  const sombre = useModeSombre();
  const { confirm, dialog } = useConfirmDialog();
  const [etat, setEtat] = useState<'chargement' | 'pret' | 'erreur'>('chargement');
  const [instance, setInstance] = useState<InstanceCircuit | null>(null);
  const [circuits, setCircuits] = useState<CircuitModele[]>([]);
  const [membres, setMembres] = useState<MembreEquipe[]>([]);
  const [circuitChoisi, setCircuitChoisi] = useState('');
  const [commentaire, setCommentaire] = useState('');
  const [occupe, setOccupe] = useState(false);
  const [essai, setEssai] = useState(0);

  useEffect(() => {
    let annule = false;
    setEtat('chargement');
    Promise.all([
      circuitsApi.detail(projectId, domaine, objetId),
      circuitsApi.lister(domaine),
      apiFetch<MembreEquipe[]>('/api/team'),
    ]).then(([d, c, equipe]) => {
      if (annule) return;
      setInstance(d.courant);
      const utilisables = c.filter(x => x.actif && x.erreurs.length === 0);
      setCircuits(utilisables);
      setCircuitChoisi((utilisables.find(x => x.par_defaut) ?? utilisables[0])?.id ?? '');
      setMembres(Array.isArray(equipe) ? equipe : []);
      setEtat('pret');
    }).catch(() => { if (!annule) setEtat('erreur'); });
    return () => { annule = true; };
  }, [projectId, domaine, objetId, essai]);

  const nom = useCallback((id: string) => membres.find(m => m.id === id)?.name || membres.find(m => m.id === id)?.email || '?', [membres]);

  const flow = useMemo(() => {
    if (!instance) return null;
    const actives = new Map(instance.actives.map(a => [a.node_id, a]));
    const etatDe = (id: string): EtatNoeud => {
      if (actives.has(id)) return 'active';
      if (instance.rejetees.includes(id)) return 'rejetee';
      if (instance.approuvees.includes(id)) return 'approuvee';
      return 'attente';
    };
    const nodes = versNoeudsFlow(instance.graphe, n => resumeValideurs(n, membres), n => ({
      etat: n.type === 'etape' ? etatDe(n.id) : undefined,
      enRetard: actives.get(n.id)?.en_retard,
    })).map(n => ({ ...n, draggable: false, connectable: false, selectable: false }));
    const types = new Map(instance.graphe.nodes.map(n => [n.id, n.type]));
    const edges: Edge[] = instance.graphe.edges.map(l => versLienFlow(l, types, actives.has(l.target) && instance.statut === 'en_cours'));
    return { nodes, edges };
  }, [instance, membres]);

  const executer = async (action: () => Promise<InstanceCircuit | null>, succes: string) => {
    setOccupe(true);
    try {
      const r = await action();
      if (r) setInstance(r);
      setCommentaire('');
      notifier(succes);
      // Seul un circuit approuvé change le document (date de visa) : on ne recharge qu'alors,
      // pour ne pas écraser une saisie en cours dans la fiche.
      if (r?.statut === 'approuve') onChange?.();
    } catch (e: any) { notifier(e?.message || t('circuit_erreur'), 'error'); }
    finally { setOccupe(false); }
  };

  const lancer = () => executer(() => circuitsApi.lancer(projectId, { domaine, objet_id: objetId, circuit_id: circuitChoisi || null }), t('circuit_lance'));
  const decider = (nodeId: string, decision: 'approuve' | 'rejete') => {
    if (!instance) return;
    if (decision === 'rejete' && !commentaire.trim()) { notifier(t('circuit_motif_requis'), 'error'); return; }
    void executer(() => circuitsApi.decider(projectId, instance.id, { node_id: nodeId, decision, commentaire: commentaire.trim() || null }),
      decision === 'approuve' ? t('circuit_approuve_ok') : t('circuit_rejete_ok'));
  };
  const relancer = async () => {
    if (!instance) return;
    setOccupe(true);
    try {
      const r = await circuitsApi.relancer(projectId, instance.id);
      notifier(r.relancees ? t('circuit_relance_ok', { n: r.relancees }) : t('circuit_relance_deja'));
    } catch (e: any) { notifier(e?.message || t('circuit_erreur'), 'error'); }
    finally { setOccupe(false); }
  };
  const annuler = async () => {
    if (!instance) return;
    const ok = await confirm({ title: t('circuit_annuler_titre'), message: t('circuit_annuler_message'), confirmLabel: t('circuit_annuler_ok'), cancelLabel: t('circuit_annuler'), tone: 'danger' });
    if (ok) void executer(() => circuitsApi.annuler(projectId, instance.id), t('circuit_annule_ok'));
  };

  const bloc = (contenu: React.ReactNode) => (
    <section className="mt-4 p-3 space-y-3" style={{ border: '1px solid var(--tblr-border)', borderRadius: 8 }} aria-label={t('circuit_suivi_titre')}>
      {dialog}
      <h5 className="text-sm font-bold text-[var(--tblr-text)] flex items-center gap-2"><IconRoute size={16} /> {t('circuit_suivi_titre')}</h5>
      {contenu}
    </section>
  );

  if (etat === 'chargement') return bloc(<p className="text-xs text-[var(--tblr-muted)]">{t('circuit_chargement')}</p>);
  if (etat === 'erreur') {
    return bloc(
      <div className="flex items-center gap-2">
        <span className="text-xs" style={{ color: 'var(--tblr-danger)' }}>{t('circuit_erreur_lecture')}</span>
        <button type="button" className="btn btn-secondary text-xs" onClick={() => setEssai(x => x + 1)}>{t('circuit_reessayer')}</button>
      </div>,
    );
  }

  const peutLancer = !instance || instance.statut !== 'en_cours';
  const lanceur = (
    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
      {circuits.length === 0 ? (
        <span className="text-xs text-[var(--tblr-muted)]">{t('circuit_aucun_disponible')}</span>
      ) : (
        <>
          <select aria-label={t('circuit_choisir')} className="tblr-input text-sm" value={circuitChoisi} onChange={e => setCircuitChoisi(e.target.value)}>
            {circuits.map(c => <option key={c.id} value={c.id}>{c.nom}{c.par_defaut ? ` (${t('circuit_par_defaut').toLowerCase()})` : ''}</option>)}
          </select>
          <button type="button" className="btn btn-primary text-xs" disabled={occupe || !circuitChoisi} onClick={lancer}>
            <IconPlayerPlay size={14} /> {instance ? t('circuit_relancer_circuit') : t('circuit_lancer')}
          </button>
        </>
      )}
    </div>
  );

  if (!instance) return bloc(<><p className="text-xs text-[var(--tblr-muted)]">{t('circuit_pas_lance')}</p>{lanceur}</>);

  const aDecider = instance.actives.filter(a => a.peut_decider);
  return bloc(
    <>
      <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--tblr-muted)]">
        <StatutCircuitBadge statut={instance.statut} />
        <span>{instance.circuit_nom}</span>
        <span>· {t('circuit_lance_le', { date: dateFr(instance.lance_le) })}</span>
        {instance.termine_le && instance.statut !== 'en_cours' && <span>· {t('circuit_termine_le', { date: dateFr(instance.termine_le) })}</span>}
      </div>

      {flow && (
        <div className="circuit-flow h-[280px] sm:h-[340px]" style={{ border: '1px solid var(--tblr-border)', borderRadius: 8, background: 'var(--tblr-bg)' }}>
          <ReactFlow nodes={flow.nodes} edges={flow.edges} nodeTypes={TYPES_NOEUDS} forceColorMode={sombre ? 'dark' : 'light'}
            nodesDraggable={false} nodesConnectable={false} elementsSelectable={false} fitView fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
            minZoom={0.2} proOptions={{ hideAttribution: true }}>
            <Background gap={16} size={1} color="var(--tblr-border)" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
      )}

      {instance.statut === 'en_cours' && (
        <ul className="space-y-1">
          {instance.actives.map(a => (
            <li key={a.node_id} className="text-xs text-[var(--tblr-text)] flex flex-wrap items-center gap-x-2">
              <strong>{a.libelle}</strong>
              <span className="text-[var(--tblr-muted)]">{a.valideurs.map(nom).join(', ')}{a.regle === 'tous' ? ` · ${t('circuit_regle_tous_court')} (${a.approuve_par.length}/${a.valideurs.length})` : ''}</span>
              {a.echeance && <span style={{ color: a.en_retard ? 'var(--tblr-warning)' : 'var(--tblr-muted)' }}>{a.en_retard ? t('circuit_en_retard', { date: dateFr(a.echeance) }) : t('circuit_echeance', { date: dateFr(a.echeance) })}</span>}
            </li>
          ))}
        </ul>
      )}

      {aDecider.length > 0 && (
        <div className="space-y-2 p-3" style={{ background: 'var(--tblr-surface-2)', borderRadius: 8 }}>
          <label className="block text-xs font-semibold text-[var(--tblr-muted)]">{t('circuit_commentaire')}
            <textarea className="tblr-input w-full text-sm mt-1" rows={2} value={commentaire} maxLength={4000} onChange={e => setCommentaire(e.target.value)} placeholder={t('circuit_commentaire_aide')} />
          </label>
          {aDecider.map(a => (
            <div key={a.node_id} className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-[var(--tblr-text)] flex-1 min-w-[8rem]">{a.libelle}</span>
              <button type="button" className="btn btn-primary text-xs" disabled={occupe} onClick={() => decider(a.node_id, 'approuve')}><IconCheck size={14} /> {t('circuit_approuver')}</button>
              <button type="button" className="btn btn-secondary text-xs" disabled={occupe} onClick={() => decider(a.node_id, 'rejete')} style={{ color: 'var(--tblr-danger)' }}><IconX size={14} /> {t('circuit_rejeter')}</button>
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {instance.statut === 'en_cours' && (
          <>
            <button type="button" className="btn btn-ghost text-xs" disabled={occupe} onClick={relancer}><IconBellRinging size={14} /> {t('circuit_relancer')}</button>
            <button type="button" className="btn btn-ghost text-xs" disabled={occupe} onClick={annuler}><IconBan size={14} /> {t('circuit_annuler_circuit')}</button>
          </>
        )}
      </div>
      {peutLancer && lanceur}

      {instance.actions.length > 0 && (
        <details>
          <summary className="text-xs font-semibold text-[var(--tblr-muted)] cursor-pointer">{t('circuit_historique', { n: instance.actions.length })}</summary>
          <ol className="mt-2 space-y-1">
            {instance.actions.map(a => {
              const libelle = instance.graphe.nodes.find(n => n.id === a.node_id);
              const ok = a.decision === 'approuve';
              return (
                <li key={a.id} className="text-xs text-[var(--tblr-text)]">
                  <span style={{ color: ok ? 'var(--tblr-success)' : 'var(--tblr-danger)' }}>{ok ? t('circuit_approuve_par') : t('circuit_rejete_par')}</span>{' '}
                  <strong>{a.user_nom || nom(a.user_id)}</strong>
                  {libelle && libelle.type === 'etape' ? ` · ${(libelle.data as { libelle?: string }).libelle ?? ''}` : ''}
                  <span className="text-[var(--tblr-muted)]"> · {dateHeureFr(a.created_at)}</span>
                  {a.commentaire && <span className="block text-[var(--tblr-muted)] pl-3">« {a.commentaire} »</span>}
                </li>
              );
            })}
          </ol>
        </details>
      )}
    </>,
  );
}
