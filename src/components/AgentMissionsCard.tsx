// File des missions des agents, trace des relais et validation humaine explicite des propositions.
// Mise en page maître et détail : la liste à gauche (filtrée, intitulés lisibles),
// la mission choisie à droite. Réglages et création repliés pour laisser la place aux propositions.
import { useEffect, useMemo, useState } from 'react';
import { IconPlus, IconRefresh } from '@tabler/icons-react';
import { apiFetch } from '../lib/api';
import { refreshPending } from '../lib/agentPendingStore';
import {
  FILTERS, type MissionFilter, type MissionSummary, STATUS_LABEL, matchesFilter, missionAfterHandling, missionContext,
  missionNeighbours, missionTitle, shortDate,
} from './agentMissions/missionLabels';
import {
  MissionDetail, type MissionActionKind, type MissionDetailData, type MissionReference,
} from './agentMissions/MissionDetail';
import { MissionSettingsPanel, type MissionPreferences } from './agentMissions/MissionSettingsPanel';
import { StatusBadge } from './agentMissions/StatusBadge';

interface Agent { id: string; name: string; is_active: boolean }

export function AgentMissionsCard({ initialMissionId }: { initialMissionId?: string } = {}) {
  const [agents, setAgents] = useState<Agent[]>([]);
  const [allAgents, setAllAgents] = useState<Agent[]>([]);
  const [agentId, setAgentId] = useState('');
  const [instruction, setInstruction] = useState('');
  const [source, setSource] = useState('');
  const [missions, setMissions] = useState<MissionSummary[]>([]);
  const [detail, setDetail] = useState<MissionDetailData | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [preferences, setPreferences] = useState<MissionPreferences | null>(null);
  const [filter, setFilter] = useState<MissionFilter>('review');
  const [showForm, setShowForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function refresh(): Promise<MissionSummary[]> {
    const [agentsList, list, settings] = await Promise.all([
      apiFetch<Agent[]>('/api/agents'),
      apiFetch<{ missions: MissionSummary[]; processing_enabled: boolean }>('/api/agent-missions'),
      // Réservé aux administrateurs : un refus ne doit pas empêcher les autres de voir leurs missions.
      apiFetch<MissionPreferences>('/api/agent-missions/settings').catch(() => null),
    ]);
    const active = agentsList.filter(a => a.is_active);
    setAllAgents(agentsList);
    setAgents(active);
    setAgentId(prev => prev || active[0]?.id || '');
    setMissions(list.missions);
    setEnabled(list.processing_enabled);
    setPreferences(settings);
    return list.missions;
  }
  useEffect(() => {
    void refresh()
      .then(list => {
        const target = initialMissionId ? list.find(m => m.id === initialMissionId) : undefined;
        if (initialMissionId) {
          if (target && !matchesFilter(target.status, 'review')) setFilter('all');
          return choose(initialMissionId);
        }
        // Rien à valider : on montre toute la liste plutôt qu'un écran vide.
        const firstReview = list.find(m => m.status === 'review');
        if (!firstReview) { setFilter('all'); if (list[0]) return choose(list[0].id); return; }
        return choose(firstReview.id);
      })
      .catch(e => setError(e.message || 'Lecture impossible'));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- une seule ouverture au montage
  }, []);

  const counts = useMemo(() => {
    const out: Record<MissionFilter, number> = { review: 0, progress: 0, closed: 0, all: missions.length };
    for (const m of missions) for (const f of ['review', 'progress', 'closed'] as const) if (matchesFilter(m.status, f)) out[f] += 1;
    return out;
  }, [missions]);
  const visible = missions.filter(m => matchesFilter(m.status, filter));
  const visibleIds = visible.map(m => m.id);
  const neighbours = missionNeighbours(visibleIds, detail?.id);

  // Flèches gauche et droite : mission précédente ou suivante, sauf pendant une saisie.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || busy) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return;
      const target = e.key === 'ArrowLeft' ? neighbours.prev : e.key === 'ArrowRight' ? neighbours.next : null;
      if (!target) return;
      e.preventDefault();
      void choose(target);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const agentName = (id: string | null | undefined) => (id ? allAgents.find(a => a.id === id)?.name || null : null);

  async function togglePreference(key: keyof MissionPreferences, value: boolean) {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await apiFetch<MissionPreferences>('/api/agent-missions/settings', {
        method: 'PATCH', body: JSON.stringify({ [key]: value }),
      });
      setPreferences(result);
      setEnabled(result.enabled);
      setNotice('Préférences du cabinet enregistrées.');
    } catch (e: any) { setError(e.message || 'Impossible de modifier le réglage.'); }
    finally { setBusy(false); }
  }
  async function choose(id: string) {
    try {
      setError('');
      setDetail(await apiFetch<MissionDetailData>('/api/agent-missions/' + encodeURIComponent(id)));
    } catch (e: any) { setError(e.message || 'Lecture impossible'); }
  }
  async function verifySource(ref: MissionReference): Promise<string> {
    if (!ref.source_url) throw new Error('Aucun lien de vérification pour cette référence.');
    const current = await apiFetch<{ document_name: string; version: number; excerpt: string; section_title: string | null }>(ref.source_url);
    return 'Version vérifiée : ' + current.document_name + ' v' + current.version
      + (current.section_title ? ', ' + current.section_title : '') + '.';
  }
  async function create() {
    if (!agentId || !source.trim() || !instruction.trim()) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await apiFetch<{ mission: MissionSummary; created: boolean }>('/api/agent-missions', {
        method: 'POST', body: JSON.stringify({
          agent_id: agentId, source_type: 'manual', source_excerpt: source, instruction,
        }),
      });
      setSource(''); setInstruction(''); setShowForm(false);
      setNotice('Mission enregistrée : ' + (STATUS_LABEL[response.mission.status] || response.mission.status).toLowerCase() + '.');
      setFilter('all');
      await refresh(); await choose(response.mission.id);
    } catch (e: any) { setError(e.message || 'Création impossible'); }
    finally { setBusy(false); }
  }
  const DONE_NOTICE: Record<MissionActionKind, string> = {
    'approve-task': 'Tâche créée après votre validation.',
    execute: 'Mail envoyé et tâche close.',
    cancel: 'Mission rejetée.',
    retry: 'Mission relancée.',
  };
  async function action(kind: MissionActionKind) {
    if (!detail) return;
    setBusy(true); setError(''); setNotice('');
    const id = detail.id;
    // Une mission traitée se ferme : on passe à la suivante de la liste affichée.
    const following = kind === 'retry' ? id : missionAfterHandling(visibleIds, id);
    try {
      await apiFetch('/api/agent-missions/' + encodeURIComponent(id) + '/' + kind, { method: 'POST' });
      setNotice(DONE_NOTICE[kind]);
      const list = await refresh();
      const stillThere = following && list.some(m => m.id === following && (following === id || matchesFilter(m.status, filter)));
      if (stillThere) await choose(following!);
      else setDetail(null);
      void refreshPending();
    } catch (e: any) { setError(e.message || 'Action impossible'); }
    finally { setBusy(false); }
  }
  async function afterEdit() {
    if (!detail) return;
    setNotice('Correction enregistrée.');
    await refresh().catch(() => undefined);
    await choose(detail.id);
  }

  return (
    <section className="space-y-4">
      {!enabled && (
        <p className="text-[0.8125rem]" style={{ color: 'var(--tblr-warning)' }}>
          L'autonomie est désactivée pour ce cabinet. Les missions existantes sont conservées et mises en attente.
        </p>
      )}
      {preferences && <MissionSettingsPanel preferences={preferences} busy={busy} onToggle={(k, v) => void togglePreference(k, v)} />}

      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Filtrer les missions" className="inline-flex gap-1 rounded-lg p-1"
          style={{ background: 'var(--tblr-surface-2)' }}>
          {FILTERS.map(f => {
            const active = filter === f.key;
            return (
              <button key={f.key} type="button" role="tab" aria-selected={active} onClick={() => setFilter(f.key)}
                className="press rounded px-3 py-1 text-[0.8125rem]"
                style={{
                  background: active ? 'var(--tblr-surface)' : 'transparent',
                  color: active ? 'var(--tblr-text)' : 'var(--tblr-muted)',
                  fontWeight: active ? 600 : 500,
                  boxShadow: active ? 'var(--tblr-shadow)' : 'none',
                }}>
                {f.label} <span className="tabular-nums" style={{ color: 'var(--tblr-muted)' }}>{counts[f.key]}</span>
              </button>
            );
          })}
        </div>
        <div className="ml-auto flex gap-2">
          <button type="button" disabled={busy} className="btn btn-ghost" title="Actualiser"
            onClick={() => void refresh().catch(e => setError(e.message))}>
            <IconRefresh size={16} aria-hidden /> <span className="sr-only sm:not-sr-only">Actualiser</span>
          </button>
          <button type="button" className="btn btn-secondary" aria-expanded={showForm} onClick={() => setShowForm(s => !s)}>
            <IconPlus size={16} aria-hidden /> Nouvelle mission
          </button>
        </div>
      </div>

      {error && <p role="alert" className="text-[0.8125rem]" style={{ color: 'var(--tblr-danger)' }}>{error}</p>}
      {notice && <p role="status" className="text-[0.8125rem]" style={{ color: 'var(--tblr-text)' }}>{notice}</p>}

      {showForm && (
        <div className="card space-y-3">
          <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
            <label className="block text-[0.75rem]" style={{ color: 'var(--tblr-muted)' }}>
              Agent coordinateur
              <select value={agentId} onChange={e => setAgentId(e.target.value)} className="tblr-input mt-1">
                {agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </label>
            <label className="block text-[0.75rem]" style={{ color: 'var(--tblr-muted)' }}>
              Consigne
              <input value={instruction} onChange={e => setInstruction(e.target.value)} maxLength={1000}
                placeholder="Identifier les suites à donner" className="tblr-input mt-1" />
            </label>
          </div>
          <label className="block text-[0.75rem]" style={{ color: 'var(--tblr-muted)' }}>
            Texte source (extrait de mail ou de document)
            <textarea rows={4} value={source} onChange={e => setSource(e.target.value)} maxLength={12000}
              placeholder="Collez ici le passage à analyser…" className="tblr-input mt-1" />
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" className="btn btn-ghost" onClick={() => setShowForm(false)}>Fermer</button>
            <button type="button" className="btn btn-primary"
              disabled={busy || !enabled || !agentId || !source.trim() || !instruction.trim()}
              onClick={() => void create()}>Créer la mission</button>
          </div>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-start">
        <ul aria-label="Missions" className="card !p-0 lg:sticky lg:top-[calc(var(--tblr-navbar-h)+1rem)] lg:max-h-[calc(100dvh-var(--tblr-navbar-h)-2rem)] overflow-y-auto">
          {visible.map(m => {
            const selected = detail?.id === m.id;
            return (
              <li key={m.id} style={{ borderBottom: '1px solid var(--tblr-border)' }}>
                <button type="button" onClick={() => void choose(m.id)} aria-current={selected ? 'true' : undefined}
                  className="block w-full px-4 py-3 text-left transition-colors hover:bg-[var(--tblr-surface-2)]"
                  style={{
                    background: selected ? 'var(--tblr-surface-2)' : undefined,
                    boxShadow: selected ? 'inset 2px 0 0 var(--tblr-text)' : undefined,
                  }}>
                  <div className="flex items-center justify-between gap-2">
                    <StatusBadge status={m.status} />
                    <span className="shrink-0 text-[0.6875rem]" style={{ color: 'var(--tblr-muted)' }}>{shortDate(m.created_at)}</span>
                  </div>
                  <p className="mt-1 text-sm font-medium leading-snug line-clamp-2" style={{ color: 'var(--tblr-text)' }}>{missionTitle(m)}</p>
                  <p className="mt-0.5 text-[0.75rem] truncate" style={{ color: 'var(--tblr-muted)' }}>{missionContext(m)}</p>
                </button>
              </li>
            );
          })}
          {visible.length === 0 && (
            <li className="px-4 py-6 text-[0.8125rem]" style={{ color: 'var(--tblr-muted)' }}>
              {missions.length === 0 ? 'Aucune mission enregistrée.' : 'Aucune mission dans cette catégorie.'}
            </li>
          )}
        </ul>
        {detail
          ? <MissionDetail key={detail.id} detail={detail} agentName={agentName} busy={busy}
              nav={neighbours.index >= 0 ? {
                position: neighbours.index + 1, total: visibleIds.length,
                onPrev: neighbours.prev ? () => void choose(neighbours.prev!) : null,
                onNext: neighbours.next ? () => void choose(neighbours.next!) : null,
              } : null}
              onAction={k => void action(k)} onVerify={verifySource} onEdited={() => void afterEdit()} />
          : <div className="card text-[0.8125rem]" style={{ color: 'var(--tblr-muted)' }}>
              {filter === 'review' && counts.review === 0 ? 'Toutes les propositions sont traitées.' : 'Choisissez une mission pour la consulter.'}
            </div>}
      </div>
    </section>
  );
}
