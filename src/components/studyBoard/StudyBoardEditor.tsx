// Éditeur d'un tableau d'étude (React Flow). Enregistrement automatique par useAutosavedDoc : rien
// n'est écrit avant une lecture réussie, et un tableau modifié ailleurs n'est jamais écrasé.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ReactFlow, Background, Controls, ConnectionMode, MarkerType,
  type Connection, type Edge, type EdgeChangeset, type NodeChangeset, type ReactFlowInstance,
} from '@xyflow/react';
import '@xyflow/react/dist/base.css';
import { useTranslation } from 'react-i18next';
import {
  IconArrowBackUp, IconArrowForwardUp, IconCircle, IconCopy, IconFileTypePdf, IconLayersIntersect, IconLayersSubtract,
  IconFrame, IconLoader2, IconNote, IconPencil, IconPhoto, IconPresentation, IconSquare, IconTrash, IconTypography,
} from '@tabler/icons-react';
import { apiFetch } from '../../lib/api';
import { useAutosavedDoc } from '../../hooks/useAutosavedDoc';
import { canRedo, canUndo, createHistory, pushHistory, redoHistory, undoHistory, type History } from '../../lib/croquis/history';
import {
  createStrokeNode, createStudyNode, duplicateStudyNodes, emptyStudyScene, frameMembers, MAX_BOARD_VALUES, strokeValues, MAX_STUDY_NODES, orderedFrames, STROKE_WIDTHS, removeFromStudyScene, reorderStudyNodes, updateStudyNode,
  type StudyNode, type StudyNodeType, type StudyScene, type StudySide, type StudyTextSize,
} from '../../lib/studyBoard';
import { useModeSombre } from '../validation/CircuitNodes';
import { STUDY_NODE_COMPONENTS, type StudyFlowNode, type StudyNodeData } from './nodes';
import { ImagePicker, type PickableImage } from './ImagePicker';
import { DrawLayer } from './DrawLayer';

interface Props {
  projectId: string;
  projectName?: string;
  projectCode?: string;
  boardId: string;
  boardTitle: string;
  /** Repart de la version enregistrée : l'éditeur est remonté (autosauvegarde et annulation remises à zéro). */
  onReload: () => void;
}

interface ImagesPayload {
  inspirations: { id: string; title: string | null; file_url: string | null; source_url: string | null }[];
  croquis: { id: string; title: string; preview_path: string | null; bg_path: string | null }[];
}

const newId = () => crypto.randomUUID();
const lsKey = (id: string) => `study-board:${id}`;

export function StudyBoardEditor({ projectId, projectName, projectCode, boardId, boardTitle, onReload }: Props) {
  const { t } = useTranslation();
  const dark = useModeSombre();
  const revision = useRef(0);
  const flow = useRef<ReactFlowInstance<StudyFlowNode, Edge> | null>(null);
  const area = useRef<HTMLDivElement>(null);

  const load = useCallback(async (id: string) => {
    const board = await apiFetch<{ scene: StudyScene; revision: number }>(`/api/study-boards/${encodeURIComponent(id)}`);
    revision.current = board.revision;
    return board.scene;
  }, []);
  const save = useCallback(async (id: string, scene: StudyScene, opts?: { confirmEmpty?: boolean }) => {
    const board = await apiFetch<{ revision: number }>(
      `/api/study-boards/${encodeURIComponent(id)}${opts?.confirmEmpty ? '?confirmEmpty=1' : ''}`,
      { method: 'PUT', body: JSON.stringify({ scene, baseRevision: revision.current }) },
    );
    revision.current = board.revision;
  }, []);

  const {
    doc, setDoc, loading, loadError, retryLoad, saveStatus, emptyRefused, confirmEmptySave, saveNow,
    recovered, restoreRecovered, discardRecovered,
  } = useAutosavedDoc<StudyScene>({ key: boardId, load, save, empty: emptyStudyScene, lsKey, debounceMs: 1200 });

  // La scène courante, à jour avant le rendu : plusieurs évènements React Flow s'enchaînent dans le même tour.
  const scene = useRef<StudyScene | null>(null);
  scene.current = doc;
  const [history, setHistory] = useState<History<StudyScene> | null>(null);
  useEffect(() => { if (doc && !history) setHistory(createHistory(doc)); }, [doc, history]);

  const gesture = useRef(false);
  /** `commit` : l'action est terminée, elle devient une étape d'annulation. */
  const apply = useCallback((next: StudyScene, commit = true) => {
    scene.current = next;
    setDoc(next);
    if (!commit) return;
    // Plusieurs changements d'un même geste (éléments puis flèches supprimés) ne font qu'une étape d'annulation.
    const sameGesture = gesture.current;
    gesture.current = true;
    queueMicrotask(() => { gesture.current = false; });
    setHistory(h => (!h ? createHistory(next) : sameGesture ? { ...h, present: next } : pushHistory(h, next)));
  }, [setDoc]);

  const step = (move: (h: History<StudyScene>) => History<StudyScene>) => {
    if (!history) return;
    const moved = move(history);
    setHistory(moved);
    scene.current = moved.present;
    setDoc(moved.present);
  };

  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [measured, setMeasured] = useState<Record<string, { width: number; height: number }>>({});

  // ── Images de l'affaire ──
  const [images, setImages] = useState<PickableImage[]>([]);
  const [picker, setPicker] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const loadImages = useCallback(async () => {
    const data = await apiFetch<ImagesPayload>(`/api/projects/${encodeURIComponent(projectId)}/study-board-images`);
    const list: PickableImage[] = [
      ...data.inspirations.map(i => ({ source: 'inspiration' as const, refId: i.id, title: i.title || t('studyboard_untitled_image'), fileUrl: i.file_url, externalUrl: i.source_url })),
      ...data.croquis.map(c => ({ source: 'croquis' as const, refId: c.id, title: c.title, fileUrl: c.preview_path || c.bg_path })),
    ];
    setImages(list);
    return list;
  }, [projectId, t]);
  useEffect(() => { loadImages().catch(() => setMessage(t('studyboard_images_failed'))); }, [loadImages, t]);
  const imagesByKey = useMemo(() => new Map(images.map(i => [`${i.source}:${i.refId}`, i])), [images]);

  const center = () => {
    const box = area.current?.getBoundingClientRect();
    if (!box || !flow.current) return { x: 0, y: 0 };
    return flow.current.screenToFlowPosition({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
  };

  const add = (type: StudyNodeType, extra: Partial<StudyNode> = {}, shift = 0) => {
    const current = scene.current;
    if (!current) return;
    const c = center();
    const node = createStudyNode(type, newId(), { x: c.x + shift, y: c.y + shift }, extra);
    apply({ ...current, nodes: [...current.nodes, node] });
    setSelected(new Set([node.id]));
  };

  const upload = async (files: File[]) => {
    setMessage(null);
    const added: string[] = [];
    for (const file of files) {
      const form = new FormData();
      form.append('project_id', projectId);
      form.append('file', file);
      const res = await fetch('/api/inspiration-items', { method: 'POST', body: form });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.item?.id) {
        setMessage(body?.error || t('studyboard_upload_failed', { name: file.name }));
        continue;
      }
      added.push(body.item.id);
    }
    if (!added.length) return;
    const list = await loadImages();
    added.forEach((id, i) => {
      const image = list.find(x => x.source === 'inspiration' && x.refId === id);
      if (image) add('image', { source: image.source, refId: image.refId }, i * 32);
    });
    setPicker(false);
  };

  // ── React Flow ──
  const onResize = useCallback<StudyNodeData['onResize']>((id, box, done) => {
    if (scene.current) apply(updateStudyNode(scene.current, id, box), done);
  }, [apply]);
  const onText = useCallback<StudyNodeData['onText']>((id, text) => {
    if (scene.current) apply(updateStudyNode(scene.current, id, { text }));
  }, [apply]);

  // Les cadres sont dessinés sous les éléments qu'ils contiennent.
  const nodes = useMemo<StudyFlowNode[]>(() => [...(doc?.nodes ?? [])]
    .sort((a, b) => Number(b.type === 'frame') - Number(a.type === 'frame'))
    .map(node => ({
    id: node.id, type: node.type, position: { x: node.x, y: node.y }, width: node.w, height: node.h,
    selected: selected.has(node.id), measured: measured[node.id],
    data: {
      node, onResize, onText,
      image: node.type === 'image' ? imagesByKey.get(`${node.source}:${node.refId}`) : undefined,
    },
  })), [doc, selected, measured, imagesByKey, onResize, onText]);

  const edges = useMemo<Edge[]>(() => (doc?.edges ?? []).map(e => ({
    id: e.id, source: e.source, target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle,
    selected: selected.has(e.id),
    style: { stroke: 'var(--tblr-text)', strokeWidth: 1.5 },
    markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--tblr-text)', width: 18, height: 18 },
  })), [doc, selected]);

  const select = (changes: { id: string; selected: boolean }[]) => {
    if (!changes.length) return;
    setSelected(previous => {
      const next = new Set(previous);
      for (const c of changes) if (c.selected) next.add(c.id); else next.delete(c.id);
      return next;
    });
  };

  /** Contenu de chaque cadre en cours de déplacement, relevé au premier mouvement. */
  const carried = useRef(new Map<string, string[]>());

  const onNodesChange = (changeset: NodeChangeset<StudyFlowNode>) => {
    const current = scene.current;
    if (!current) return;
    let next = current;
    let commit = false;
    const removed = new Set<string>();
    const selection: { id: string; selected: boolean }[] = [];
    const sizes: Record<string, { width: number; height: number }> = {};
    const changes = changeset.toArray();
    const moving = new Set(changes.filter(c => c.type === 'position').map(c => (c as { id: string }).id));
    for (const c of changes) {
      if (c.type === 'select') selection.push(c);
      else if (c.type === 'remove') removed.add(c.id);
      else if (c.type === 'dimensions' && c.dimensions) sizes[c.id] = c.dimensions;
      else if (c.type === 'position') {
        const moved = next.nodes.find(n => n.id === c.id);
        if (c.position && moved && (moved.x !== c.position.x || moved.y !== c.position.y)) {
          if (moved.type === 'frame') {
            const members = carried.current.get(c.id) ?? frameMembers(next, moved).map(n => n.id);
            carried.current.set(c.id, members);
            const [dx, dy] = [c.position.x - moved.x, c.position.y - moved.y];
            // Un élément lui aussi sélectionné se déplace déjà par son propre changement.
            const follow = new Set(members.filter(id => !moving.has(id)));
            next = { ...next, nodes: next.nodes.map(n => (follow.has(n.id) ? { ...n, x: n.x + dx, y: n.y + dy } : n)) };
          }
          next = updateStudyNode(next, c.id, { x: c.position.x, y: c.position.y });
        }
        if (c.dragging === false) { commit = true; carried.current.delete(c.id); }
      }
    }
    select(selection);
    if (Object.keys(sizes).length) setMeasured(m => ({ ...m, ...sizes }));
    if (removed.size) { next = removeFromStudyScene(next, removed); commit = true; }
    if (next !== current || commit) apply(next, commit);
  };

  const onEdgesChange = (changeset: EdgeChangeset<Edge>) => {
    const current = scene.current;
    if (!current) return;
    const changes = changeset.toArray();
    select(changes.filter(c => c.type === 'select'));
    const removed = new Set(changes.filter(c => c.type === 'remove').map(c => c.id));
    const next = removeFromStudyScene(current, removed);
    if (next !== current) apply(next);
  };

  const onConnect = (c: Connection) => {
    const current = scene.current;
    if (!current || !c.source || !c.target || c.source === c.target) return;
    apply({
      ...current,
      edges: [...current.edges, {
        id: newId(), source: c.source, target: c.target,
        sourceHandle: (c.sourceHandle ?? undefined) as StudySide | undefined,
        targetHandle: (c.targetHandle ?? undefined) as StudySide | undefined,
      }],
    });
  };

  // Dessin libre : chaque trait est un élément, donc une étape d'annulation.
  const [drawing, setDrawing] = useState(false);
  const [pen, setPen] = useState<StudyTextSize>('m');
  const addStroke = (screen: { x: number; y: number }[]) => {
    const current = scene.current;
    if (!current || !flow.current) return;
    const points = screen.map(p => flow.current!.screenToFlowPosition(p));
    const node = createStrokeNode(newId(), points, pen, 2 / flow.current.getZoom());
    if (!node) return;
    if (current.nodes.length >= MAX_STUDY_NODES || strokeValues(current.nodes) + node.points!.length > MAX_BOARD_VALUES) {
      setMessage(t('studyboard_full'));
      return;
    }
    apply({ ...current, nodes: [...current.nodes, node] });
  };

  const chosen = doc?.nodes.filter(n => selected.has(n.id)) ?? [];
  const patchChosen = (patch: Partial<StudyNode>) => {
    if (!scene.current) return;
    apply({ ...scene.current, nodes: scene.current.nodes.map(n => (selected.has(n.id) ? { ...n, ...patch } : n)) });
  };
  const duplicate = () => {
    if (!scene.current) return;
    const result = duplicateStudyNodes(scene.current, selected, newId);
    if (!result.created.length) return;
    apply(result.scene);
    setSelected(new Set(result.created));
  };
  const restack = (to: 'front' | 'back') => {
    if (scene.current) apply(reorderStudyNodes(scene.current, selected, to));
  };
  const removeSelected = () => {
    if (scene.current) apply(removeFromStudyScene(scene.current, selected));
    setSelected(new Set());
  };

  // Écouté sur la fenêtre : après une suppression, le focus ne reste pas dans le tableau.
  const shortcut = useRef<(e: KeyboardEvent) => void>(() => {});
  shortcut.current = e => {
    if (e.key === 'Escape') setDrawing(false);
    if (picker || !(e.ctrlKey || e.metaKey) || (e.target as HTMLElement).closest?.('textarea, input, select, [role="dialog"]')) return;
    const key = e.key.toLowerCase();
    if (key === 'z') { e.preventDefault(); step(e.shiftKey ? redoHistory : undoHistory); }
    if (key === 'd') { e.preventDefault(); duplicate(); }
  };
  useEffect(() => {
    const listen = (e: KeyboardEvent) => shortcut.current(e);
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);

  const [exporting, setExporting] = useState(false);
  const exportPdf = async (planches: boolean) => {
    if (!scene.current) return;
    setExporting(true);
    setMessage(null);
    try {
      const [{ exportStudyBoardToPDF }, { fetchAgencySettings }] = await Promise.all([
        import('../../lib/studyBoardPdf'), import('../../lib/pdfLetterhead'),
      ]);
      await exportStudyBoardToPDF({
        title: boardTitle, scene: scene.current, images: imagesByKey,
        project: { name: projectName ?? '', code: projectCode }, settings: await fetchAgencySettings(),
      }, planches);
    } catch (e) {
      console.error('[StudyBoardEditor] export PDF', e);
      setMessage(t('studyboard_export_failed'));
    } finally {
      setExporting(false);
    }
  };

  if (loadError) {
    return (
      <div role="alert" className="card p-4 space-y-2">
        <p className="text-sm">{t('studyboard_load_failed')}</p>
        <button type="button" className="btn btn-secondary text-xs" onClick={retryLoad}>{t('studyboard_retry')}</button>
      </div>
    );
  }
  if (loading || !doc) {
    return <div className="flex justify-center p-10"><IconLoader2 className="animate-spin" aria-label={t('studyboard_loading')} /></div>;
  }

  const tool = (label: string, Icon: React.ElementType, onClick: () => void, disabled = false) => (
    <button type="button" className="btn btn-ghost" aria-label={label} title={label} onClick={onClick} disabled={disabled}>
      <Icon size={17} />
    </button>
  );

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1">
        <button type="button" className="btn btn-secondary text-xs" onClick={() => setPicker(true)}><IconPhoto size={15} /> {t('studyboard_image')}</button>
        <button type="button" className="btn btn-secondary text-xs" onClick={() => add('text')}><IconTypography size={15} /> {t('studyboard_text')}</button>
        <button type="button" className="btn btn-secondary text-xs" onClick={() => add('note')}><IconNote size={15} /> {t('studyboard_note')}</button>
        {tool(t('studyboard_rect'), IconSquare, () => add('shape', { shape: 'rect' }))}
        {tool(t('studyboard_ellipse'), IconCircle, () => add('shape', { shape: 'ellipse' }))}
        <button type="button" className="btn btn-secondary text-xs" onClick={() => add('frame', { text: t('studyboard_frame_title', { n: orderedFrames(doc).length + 1 }) })}><IconFrame size={15} /> {t('studyboard_frame')}</button>
        <button type="button" className={`btn text-xs ${drawing ? 'btn-primary' : 'btn-secondary'}`} aria-pressed={drawing} onClick={() => { setDrawing(d => !d); setSelected(new Set()); }}><IconPencil size={15} /> {t('studyboard_draw')}</button>
        {drawing && (
          <select aria-label={t('studyboard_pen')} className="tblr-input text-xs" style={{ width: 'auto' }} value={pen} onChange={e => setPen(e.target.value as StudyTextSize)}>
            <option value="s">{t('studyboard_pen_s')}</option>
            <option value="m">{t('studyboard_pen_m')}</option>
            <option value="l">{t('studyboard_pen_l')}</option>
          </select>
        )}
        {tool(t('studyboard_undo'), IconArrowBackUp, () => step(undoHistory), !history || !canUndo(history))}
        {tool(t('studyboard_redo'), IconArrowForwardUp, () => step(redoHistory), !history || !canRedo(history))}
        {selected.size > 0 && (
          <>
            {chosen.length > 0 && (
              <>
                {tool(t('studyboard_duplicate'), IconCopy, duplicate)}
                {tool(t('studyboard_front'), IconLayersIntersect, () => restack('front'))}
                {tool(t('studyboard_back'), IconLayersSubtract, () => restack('back'))}
              </>
            )}
            {chosen.some(n => n.type !== 'image') && (
              <select aria-label={t('studyboard_size')} className="tblr-input text-xs" style={{ width: 'auto' }} value="" onChange={e => e.target.value && patchChosen({ size: e.target.value as StudyNode['size'] })}>
                <option value="">{t('studyboard_size')}</option>
                <option value="s">{t('studyboard_size_s')}</option>
                <option value="m">{t('studyboard_size_m')}</option>
                <option value="l">{t('studyboard_size_l')}</option>
              </select>
            )}
            {chosen.some(n => n.type === 'note' || n.type === 'shape' || n.type === 'draw') && (
              <select aria-label={t('studyboard_tone')} className="tblr-input text-xs" style={{ width: 'auto' }} value="" onChange={e => e.target.value && patchChosen({ tone: Number(e.target.value) as StudyNode['tone'] })}>
                <option value="">{t('studyboard_tone')}</option>
                <option value="0">{t('studyboard_tone_0')}</option>
                <option value="1">{t('studyboard_tone_1')}</option>
                <option value="2">{t('studyboard_tone_2')}</option>
              </select>
            )}
            {tool(t('studyboard_delete_selection'), IconTrash, removeSelected)}
          </>
        )}
        <span className="ml-auto text-xs text-[var(--tblr-muted)]" aria-live="polite">
          {saveStatus === 'saving' && t('studyboard_saving')}
          {saveStatus === 'saved' && t('studyboard_saved')}
          {saveStatus === 'error' && <button type="button" className="underline" onClick={() => void saveNow().catch(() => {})}>{t('studyboard_save_failed')}</button>}
        </span>
        <button type="button" className="btn btn-secondary text-xs" onClick={() => void exportPdf(false)} disabled={exporting || !doc.nodes.length}>
          {exporting ? <IconLoader2 size={15} className="animate-spin" /> : <IconFileTypePdf size={15} />} PDF
        </button>
        {doc.nodes.some(n => n.type === 'frame') && (
          <button type="button" className="btn btn-secondary text-xs" onClick={() => void exportPdf(true)} disabled={exporting}>
            <IconPresentation size={15} /> {t('studyboard_boards')}
          </button>
        )}
      </div>

      {message && <p role="alert" className="text-xs" style={{ color: 'var(--tblr-danger)' }}>{message}</p>}
      {saveStatus === 'conflict' && (
        <div role="alert" className="card p-3 flex flex-wrap items-center gap-2 text-sm">
          <span>{t('studyboard_conflict')}</span>
          <button type="button" className="btn btn-secondary text-xs" onClick={onReload}>{t('studyboard_reload')}</button>
        </div>
      )}
      {emptyRefused && (
        <div role="alert" className="card p-3 flex flex-wrap items-center gap-2 text-sm">
          <span>{t('studyboard_empty_refused')}</span>
          <button type="button" className="btn btn-secondary text-xs" onClick={() => void confirmEmptySave()}>{t('studyboard_empty_confirm')}</button>
          <button type="button" className="btn btn-ghost text-xs" onClick={onReload}>{t('studyboard_reload')}</button>
        </div>
      )}
      {recovered && (
        <div role="alert" className="card p-3 flex flex-wrap items-center gap-2 text-sm">
          <span>{t('studyboard_recovered')}</span>
          <button type="button" className="btn btn-secondary text-xs" onClick={() => void restoreRecovered().then(() => setHistory(null))}>{t('studyboard_restore')}</button>
          <button type="button" className="btn btn-ghost text-xs" onClick={() => void discardRecovered()}>{t('studyboard_discard')}</button>
        </div>
      )}

      <div ref={area} className="study-flow relative h-[70dvh] min-h-[420px]" style={{ border: '1px solid var(--tblr-border)', borderRadius: 8, background: 'var(--tblr-bg)' }}>
        <ReactFlow<StudyFlowNode, Edge>
          nodes={nodes}
          edges={edges}
          nodeTypes={STUDY_NODE_COMPONENTS}
          onInit={instance => { flow.current = instance; }}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          connectionMode={ConnectionMode.Loose}
          elevateNodesOnSelect={false}
          forceColorMode={dark ? 'dark' : 'light'}
          deleteKeyCode={['Backspace', 'Delete']}
          fitView
          fitViewOptions={{ padding: 0.15, maxZoom: 1 }}
          minZoom={0.05}
          maxZoom={3}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={24} size={1} color="var(--tblr-border)" />
          <Controls showInteractive={false} />
        </ReactFlow>
        {drawing && <DrawLayer width={STROKE_WIDTHS[pen]} zoom={() => flow.current?.getZoom() ?? 1} onStroke={addStroke} />}
      </div>
      <p className="text-[0.6875rem] text-[var(--tblr-muted)]">{t('studyboard_help')}</p>

      {picker && (
        <ImagePicker
          images={images}
          onPick={image => { add('image', { source: image.source, refId: image.refId }); setPicker(false); }}
          onUpload={upload}
          onClose={() => setPicker(false)}
        />
      )}
    </div>
  );
}
