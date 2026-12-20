// Éditeur visuel d'un circuit de validation (React Flow). On ajoute des étapes et des fins, on les
// relie en tirant depuis une poignée (verte en bas : « Approuvé », rouge à droite : « Rejeté »),
// et on règle l'étape choisie dans le panneau (valideurs, règle, délai, jonction). Plusieurs liens
// « Approuvé » partant d'un même nœud = étapes en parallèle.
// Le graphe remonte au parent à chaque changement ; rien n'est écrit ici.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ReactFlow, Background, Controls,
  type Connection, type Edge, type EdgeChangeset, type NodeChangeset,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { useTranslation } from 'react-i18next';
import { IconPlus, IconCircleCheck, IconCircleX, IconTrash, IconX } from '@tabler/icons-react';
import {
  donneesEtape, validerGraphe, type Assigne, type DonneesEtape, type GrapheCircuit, type NoeudCircuit,
} from '../../lib/validationCircuit';
import { TYPES_NOEUDS, useModeSombre, versLienFlow, versNoeudsFlow, type NoeudFlow } from './CircuitNodes';

export interface MembreEquipe { id: string; name: string | null; email?: string | null; role?: string | null }

interface Props {
  graphe: GrapheCircuit;
  onChange: (g: GrapheCircuit) => void;
  membres: MembreEquipe[];
  roles: string[];
}

let compteur = 0;
const nouvelId = (prefixe: string) => `${prefixe}_${Date.now().toString(36)}${(++compteur).toString(36)}`;

/** Résumé lisible des valideurs d'une étape (noms, rôles). */
export function resumeValideurs(n: NoeudCircuit, membres: MembreEquipe[]): string {
  const parId = new Map(membres.map(m => [m.id, m.name || m.email || '']));
  return donneesEtape(n).assignes.map(a => (a.type === 'role' ? `${a.role} (rôle)` : parId.get(a.user_id) || a.nom || '?')).join(', ');
}

export function CircuitEditor({ graphe, onChange, membres, roles }: Props) {
  const { t } = useTranslation();
  const sombre = useModeSombre();
  const [selection, setSelection] = useState<string | null>(null);
  const [lienChoisi, setLienChoisi] = useState<string | null>(null);
  // Dimensions mesurées par React Flow : gardées ici, les nœuds étant recalculés depuis le graphe.
  const [mesures, setMesures] = useState<Record<string, { width: number; height: number }>>({});

  const types = useMemo(() => new Map(graphe.nodes.map(n => [n.id, n.type])), [graphe.nodes]);
  const nodes = useMemo<NoeudFlow[]>(() => versNoeudsFlow(graphe, n => resumeValideurs(n, membres))
    .map(n => ({ ...n, selected: n.id === selection, deletable: n.type !== 'debut', measured: mesures[n.id] })), [graphe, membres, selection, mesures]);
  const edges = useMemo<Edge[]>(() => graphe.edges.map(l => ({ ...versLienFlow(l, types), selected: l.id === lienChoisi })), [graphe.edges, types, lienChoisi]);
  const erreurs = useMemo(() => validerGraphe(graphe), [graphe]);

  // Une sélection qui a disparu (nœud supprimé) se vide.
  useEffect(() => { if (selection && !graphe.nodes.some(n => n.id === selection)) setSelection(null); }, [graphe.nodes, selection]);

  const onNodesChange = useCallback((changeset: NodeChangeset<NoeudFlow>) => {
    const changes = changeset.toArray();
    const suivants = changeset.applyTo(nodes);
    const sel = changes.find(c => c.type === 'select' && c.selected);
    if (sel && 'id' in sel) { setSelection(sel.id); setLienChoisi(null); }
    const dims = changes.filter(c => c.type === 'dimensions' && c.dimensions);
    if (dims.length) {
      setMesures(m => {
        const suite = { ...m };
        for (const c of dims) if (c.type === 'dimensions' && c.dimensions) suite[c.id] = c.dimensions;
        return suite;
      });
    }
    const positions = new Map(suivants.map(n => [n.id, { x: Number(n.position?.x) || 0, y: Number(n.position?.y) || 0 }]));
    const restants = new Set(suivants.map(n => n.id));
    const touche = changes.some(c => c.type === 'position' || c.type === 'remove');
    if (!touche) return;
    onChange({
      nodes: graphe.nodes.filter(n => restants.has(n.id)).map(n => ({ ...n, position: positions.get(n.id) ?? n.position })),
      edges: graphe.edges.filter(l => restants.has(l.source) && restants.has(l.target)),
    });
  }, [nodes, graphe, onChange]);

  const onEdgesChange = useCallback((changeset: EdgeChangeset<Edge>) => {
    const changes = changeset.toArray();
    const sel = changes.find(c => c.type === 'select');
    if (sel && sel.type === 'select') { setLienChoisi(sel.selected ? sel.id : null); if (sel.selected) setSelection(null); }
    if (!changes.some(c => c.type === 'remove')) return;
    const restants = new Set(changeset.applyTo(edges).map(e => e.id));
    onChange({ ...graphe, edges: graphe.edges.filter(l => restants.has(l.id)) });
  }, [edges, graphe, onChange]);

  const valide = useCallback((c: Connection | Edge) => {
    if (!c.source || !c.target || c.source === c.target) return false;
    if (types.get(c.target) === 'debut' || types.get(c.source) === 'fin') return false;
    const poignee = c.sourceHandle ?? null;
    return !graphe.edges.some(l => l.source === c.source && l.target === c.target && (l.sourceHandle ?? null) === poignee);
  }, [types, graphe.edges]);

  const onConnect = useCallback((c: Connection) => {
    if (!valide(c)) return;
    onChange({ ...graphe, edges: [...graphe.edges, { id: nouvelId('l'), source: c.source, target: c.target, sourceHandle: c.sourceHandle === 'rejete' ? 'rejete' : types.get(c.source) === 'etape' ? 'approuve' : null }] });
  }, [graphe, onChange, types, valide]);

  const ajouter = (type: 'etape' | 'fin', issue?: 'approuve' | 'rejete') => {
    const bas = graphe.nodes.reduce((m, n) => Math.max(m, n.position.y), 0);
    const id = nouvelId(type === 'etape' ? 'etape' : 'fin');
    const data = type === 'etape'
      ? { libelle: t('circuit_nouvelle_etape'), assignes: [], regle: 'un', delai_jours: null, jonction: false }
      : { issue };
    onChange({ ...graphe, nodes: [...graphe.nodes, { id, type, position: { x: issue === 'rejete' ? 260 : 0, y: bas + 130 }, data }] });
    setSelection(id);
  };

  const supprimer = () => {
    const n = graphe.nodes.find(x => x.id === selection);
    if (!n || n.type === 'debut') return;
    onChange({ nodes: graphe.nodes.filter(x => x.id !== n.id), edges: graphe.edges.filter(l => l.source !== n.id && l.target !== n.id) });
    setSelection(null);
  };

  const majEtape = (id: string, patch: Partial<DonneesEtape>) => onChange({
    ...graphe, nodes: graphe.nodes.map(n => (n.id === id ? { ...n, data: { ...donneesEtape(n), ...patch } } : n)),
  });

  const choisi = graphe.nodes.find(n => n.id === selection) ?? null;

  return (
    <div className="flex flex-col lg:flex-row gap-3">
      <div className="flex-1 min-w-0">
        <div className="flex flex-wrap gap-2 mb-2">
          <button type="button" className="btn btn-secondary text-xs" onClick={() => ajouter('etape')}><IconPlus size={14} /> {t('circuit_ajouter_etape')}</button>
          <button type="button" className="btn btn-secondary text-xs" onClick={() => ajouter('fin', 'approuve')}><IconCircleCheck size={14} style={{ color: 'var(--tblr-success)' }} /> {t('circuit_ajouter_fin_ok')}</button>
          <button type="button" className="btn btn-secondary text-xs" onClick={() => ajouter('fin', 'rejete')}><IconCircleX size={14} style={{ color: 'var(--tblr-danger)' }} /> {t('circuit_ajouter_fin_ko')}</button>
          {lienChoisi && (
            <button type="button" className="btn btn-ghost text-xs" onClick={() => { onChange({ ...graphe, edges: graphe.edges.filter(l => l.id !== lienChoisi) }); setLienChoisi(null); }}>
              <IconTrash size={14} /> {t('circuit_supprimer_lien')}
            </button>
          )}
          {choisi && choisi.type !== 'debut' && (
            <button type="button" className="btn btn-ghost text-xs" onClick={supprimer}><IconTrash size={14} /> {t('circuit_supprimer_noeud')}</button>
          )}
        </div>
        <div className="circuit-flow h-[60vh] min-h-[360px]" style={{ border: '1px solid var(--tblr-border)', borderRadius: 8, background: 'var(--tblr-bg)' }}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={TYPES_NOEUDS}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            isValidConnection={valide}
            onPaneClick={() => { setSelection(null); setLienChoisi(null); }}
            forceColorMode={sombre ? 'dark' : 'light'}
            deleteKeyCode={['Backspace', 'Delete']}
            fitView
            fitViewOptions={{ padding: 0.2, maxZoom: 1 }}
            minZoom={0.3}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={16} size={1} color="var(--tblr-border)" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        <p className="mt-2 text-[0.6875rem] text-[var(--tblr-muted)]">{t('circuit_aide_liens')}</p>
        {erreurs.length > 0 && (
          <ul className="mt-2 space-y-0.5 text-xs" style={{ color: 'var(--tblr-warning)' }} aria-live="polite">
            {erreurs.slice(0, 6).map(e => <li key={e}>• {e}</li>)}
          </ul>
        )}
      </div>

      <aside className="w-full lg:w-72 shrink-0 card p-3 space-y-3 self-start">
        {!choisi && <p className="text-xs text-[var(--tblr-muted)]">{t('circuit_choisir_noeud')}</p>}
        {choisi?.type === 'debut' && <p className="text-xs text-[var(--tblr-muted)]">{t('circuit_aide_debut')}</p>}
        {choisi?.type === 'fin' && <p className="text-xs text-[var(--tblr-muted)]">{t('circuit_aide_fin')}</p>}
        {choisi?.type === 'etape' && (
          <PanneauEtape noeud={choisi} membres={membres} roles={roles} onChange={patch => majEtape(choisi.id, patch)} />
        )}
      </aside>
    </div>
  );
}

function PanneauEtape({ noeud, membres, roles, onChange }: { noeud: NoeudCircuit; membres: MembreEquipe[]; roles: string[]; onChange: (p: Partial<DonneesEtape>) => void }) {
  const { t } = useTranslation();
  const d = donneesEtape(noeud);
  const libelleAssigne = (a: Assigne) => (a.type === 'role' ? `${a.role} (${t('circuit_role')})` : membres.find(m => m.id === a.user_id)?.name || a.nom || '?');
  const ajouter = (valeur: string) => {
    if (!valeur) return;
    const [type, ...reste] = valeur.split(':');
    const cle = reste.join(':');
    const a: Assigne = type === 'role' ? { type: 'role', role: cle } : { type: 'personne', user_id: cle, nom: membres.find(m => m.id === cle)?.name ?? undefined };
    const existe = d.assignes.some(x => (x.type === 'role' && a.type === 'role' && x.role === a.role) || (x.type === 'personne' && a.type === 'personne' && x.user_id === a.user_id));
    if (!existe) onChange({ assignes: [...d.assignes, a] });
  };
  const champ = 'tblr-input w-full text-sm mt-1';
  return (
    <>
      <label className="block text-xs font-semibold text-[var(--tblr-muted)]">{t('circuit_nom_etape')}
        <input className={champ} value={d.libelle} maxLength={120} onChange={e => onChange({ libelle: e.target.value })} />
      </label>
      <div>
        <div className="text-xs font-semibold text-[var(--tblr-muted)]">{t('circuit_valideurs')}</div>
        <div className="flex flex-wrap gap-1 mt-1">
          {d.assignes.length === 0 && <span className="text-xs" style={{ color: 'var(--tblr-warning)' }}>{t('circuit_aucun_valideur')}</span>}
          {d.assignes.map((a, i) => (
            <span key={i} className="inline-flex items-center gap-1 px-2 py-0.5 text-xs" style={{ border: '1px solid var(--tblr-border)', borderRadius: 4 }}>
              {libelleAssigne(a)}
              <button type="button" aria-label={t('circuit_retirer')} onClick={() => onChange({ assignes: d.assignes.filter((_, j) => j !== i) })}><IconX size={12} /></button>
            </span>
          ))}
        </div>
        <select aria-label={t('circuit_ajouter_valideur')} className={champ} value="" onChange={e => ajouter(e.target.value)}>
          <option value="">{t('circuit_ajouter_valideur')}</option>
          {roles.length > 0 && (
            <optgroup label={t('circuit_par_role')}>
              {roles.map(r => <option key={r} value={`role:${r}`}>{r}</option>)}
            </optgroup>
          )}
          <optgroup label={t('circuit_par_personne')}>
            {membres.map(m => <option key={m.id} value={`personne:${m.id}`}>{m.name || m.email}</option>)}
          </optgroup>
        </select>
      </div>
      <fieldset>
        <legend className="text-xs font-semibold text-[var(--tblr-muted)]">{t('circuit_regle')}</legend>
        <label className="flex items-center gap-2 text-sm mt-1"><input type="radio" checked={d.regle === 'un'} onChange={() => onChange({ regle: 'un' })} /> {t('circuit_regle_un')}</label>
        <label className="flex items-center gap-2 text-sm"><input type="radio" checked={d.regle === 'tous'} onChange={() => onChange({ regle: 'tous' })} /> {t('circuit_regle_tous')}</label>
      </fieldset>
      <label className="block text-xs font-semibold text-[var(--tblr-muted)]">{t('circuit_delai')}
        <input type="number" min={1} max={365} className={champ} value={d.delai_jours ?? ''} placeholder={t('circuit_sans_delai')}
          onChange={e => onChange({ delai_jours: e.target.value === '' ? null : Math.round(Number(e.target.value)) })} />
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={!!d.jonction} onChange={e => onChange({ jonction: e.target.checked })} />
        <span>{t('circuit_jonction')}<span className="block text-[0.6875rem] text-[var(--tblr-muted)]">{t('circuit_jonction_aide')}</span></span>
      </label>
    </>
  );
}
