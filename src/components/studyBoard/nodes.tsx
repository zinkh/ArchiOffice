// Éléments du tableau d'étude dessinés avec React Flow. Nuances de gris seulement (DESIGN.md) :
// les images sont la seule couleur du tableau.
import { useEffect, useState } from 'react';
import { Handle, NodeResizeControl, NodeResizer, Position, type Node, type NodeProps } from '@xyflow/react';
import { useTranslation } from 'react-i18next';
import { IconPhotoOff } from '@tabler/icons-react';
import { SignedImage } from '../SignedImage';
import { MAX_STUDY_TEXT, STROKE_WIDTHS, STUDY_MIN_SIDE, type StudyNode, type StudyNodeType } from '../../lib/studyBoard';

export interface StudyImageRef {
  /** Fichier du cabinet (URL signée à la demande). */
  fileUrl?: string | null;
  /** Lien externe d'une référence. */
  externalUrl?: string | null;
  title: string;
}

export interface StudyNodeData extends Record<string, unknown> {
  node: StudyNode;
  image?: StudyImageRef;
  onResize: (id: string, box: { x: number; y: number; w: number; h: number }, done: boolean) => void;
  onText: (id: string, text: string) => void;
}

export type StudyFlowNode = Node<StudyNodeData, StudyNodeType>;

export const STUDY_TONES = [
  { background: 'var(--tblr-surface)', color: 'var(--tblr-text)' },
  { background: 'var(--tblr-surface-2)', color: 'var(--tblr-text)' },
  { background: 'var(--tblr-text)', color: 'var(--tblr-surface)' },
] as const;

const TEXT_SIZES = { s: '0.8125rem', m: '1rem', l: '1.75rem' } as const;

const SIDES = [
  ['top', Position.Top], ['right', Position.Right], ['bottom', Position.Bottom], ['left', Position.Left],
] as const;

function Frame({ id, data, selected, keepRatio, linkable = true, children }: {
  id: string; data: StudyNodeData; selected?: boolean; keepRatio?: boolean; linkable?: boolean; children: React.ReactNode;
}) {
  const report = (done: boolean) => (_: unknown, p: { x: number; y: number; width: number; height: number }) =>
    data.onResize(id, { x: p.x, y: p.y, w: p.width, h: p.height }, done);
  return (
    <>
      <NodeResizer
        isVisible={!!selected} keepAspectRatio={keepRatio} minWidth={STUDY_MIN_SIDE} minHeight={STUDY_MIN_SIDE}
        color="var(--tblr-primary)" onResize={report(false)} onResizeEnd={report(true)}
      />
      {/* Poignées de côté : une seule dimension à la fois, y compris pour une image (elle est alors rognée). */}
      {selected && SIDES.map(([side]) => (
        <NodeResizeControl
          key={`resize-${side}`} position={side} minWidth={STUDY_MIN_SIDE} minHeight={STUDY_MIN_SIDE}
          color="var(--tblr-primary)" onResize={report(false)} onResizeEnd={report(true)}
        />
      ))}
      {children}
      {linkable && SIDES.map(([side, position]) => <Handle key={side} id={side} type="source" position={position} />)}
    </>
  );
}

/** Texte modifiable par double-clic ; enregistré à la sortie du champ. */
function EditableText({ id, data, className, style }: { id: string; data: StudyNodeData; className?: string; style?: React.CSSProperties }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(data.node.text ?? '');
  useEffect(() => { if (!editing) setValue(data.node.text ?? ''); }, [data.node.text, editing]);
  const commit = () => {
    setEditing(false);
    if (value !== (data.node.text ?? '')) data.onText(id, value);
  };
  if (editing) {
    return (
      <textarea
        autoFocus value={value} maxLength={MAX_STUDY_TEXT} aria-label={t('studyboard_text_label')}
        className={`nodrag nowheel w-full h-full resize-none bg-transparent outline-none ${className ?? ''}`} style={style}
        onChange={e => setValue(e.target.value)} onBlur={commit}
        onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); e.currentTarget.blur(); } }}
      />
    );
  }
  return (
    <div
      className={`w-full h-full overflow-hidden whitespace-pre-wrap break-words ${className ?? ''}`} style={style}
      onDoubleClick={() => setEditing(true)}
    >
      {data.node.text || <span className="opacity-50">{t('studyboard_text_hint')}</span>}
    </div>
  );
}

function ImageNode({ id, data, selected }: NodeProps<StudyFlowNode>) {
  const { t } = useTranslation();
  const image = data.image;
  const [failed, setFailed] = useState(false);
  const source = image?.fileUrl || image?.externalUrl || '';
  useEffect(() => setFailed(false), [source]);
  return (
    <Frame id={id} data={data} selected={selected} keepRatio>
      <div className="w-full h-full overflow-hidden" style={{ borderRadius: 4, border: '1px solid var(--tblr-border)', background: 'var(--tblr-surface-2)' }}>
        {!source || failed ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 p-2 text-center text-[var(--tblr-muted)]">
            <IconPhotoOff size={20} aria-hidden />
            <span className="text-xs">{image?.title || t('studyboard_image_missing')}</span>
          </div>
        ) : image?.fileUrl ? (
          <SignedImage src={source} alt={image.title} className="w-full h-full object-cover pointer-events-none" onLoadError={() => setFailed(true)} />
        ) : (
          <img src={source} alt={image?.title ?? ''} className="w-full h-full object-cover pointer-events-none" onError={() => setFailed(true)} referrerPolicy="no-referrer" />
        )}
      </div>
    </Frame>
  );
}

function TextNode({ id, data, selected }: NodeProps<StudyFlowNode>) {
  const size = data.node.size ?? 'm';
  return (
    <Frame id={id} data={data} selected={selected}>
      <EditableText id={id} data={data} className={size === 'l' ? 'font-bold' : ''} style={{ fontSize: TEXT_SIZES[size], color: 'var(--tblr-text)' }} />
    </Frame>
  );
}

function NoteNode({ id, data, selected }: NodeProps<StudyFlowNode>) {
  const tone = STUDY_TONES[data.node.tone ?? 1];
  return (
    <Frame id={id} data={data} selected={selected}>
      <div className="w-full h-full p-2" style={{ ...tone, borderRadius: 4, border: '1px solid var(--tblr-border)' }}>
        <EditableText id={id} data={data} style={{ fontSize: TEXT_SIZES[data.node.size ?? 's'] }} />
      </div>
    </Frame>
  );
}

function ShapeNode({ id, data, selected }: NodeProps<StudyFlowNode>) {
  const tone = STUDY_TONES[data.node.tone ?? 0];
  return (
    <Frame id={id} data={data} selected={selected}>
      <div
        className="w-full h-full flex items-center justify-center p-2 text-center"
        style={{ ...tone, border: '1.5px solid var(--tblr-text)', borderRadius: data.node.shape === 'ellipse' ? '50%' : 4 }}
      >
        <EditableText id={id} data={data} className="!h-auto max-h-full" style={{ fontSize: TEXT_SIZES[data.node.size ?? 's'] }} />
      </div>
    </Frame>
  );
}

/** Cadre : une planche à l'export. Le titre se modifie par double-clic. */
function FrameNode({ id, data, selected }: NodeProps<StudyFlowNode>) {
  return (
    <Frame id={id} data={data} selected={selected} linkable={false}>
      <div className="w-full h-full p-2" style={{ border: '1.5px dashed var(--tblr-muted)', borderRadius: 4 }}>
        <div className="h-7">
          <EditableText id={id} data={data} className="font-bold" style={{ fontSize: TEXT_SIZES.s, color: 'var(--tblr-text)' }} />
        </div>
      </div>
    </Frame>
  );
}

/** Trait à main levée. Seul le trait capte le pointeur (voir .react-flow__node-draw dans index.css). */
function DrawNode({ id, data, selected }: NodeProps<StudyFlowNode>) {
  const { node } = data;
  const points = node.points ?? [];
  const path = points.reduce((d, v, i) => d + (i % 2 ? ` ${v}` : `${i ? ' L' : 'M'} ${v}`), '');
  const width = STROKE_WIDTHS[node.size ?? 'm'];
  return (
    <Frame id={id} data={data} selected={selected} linkable={false}>
      <svg className="block w-full h-full overflow-visible" viewBox={`0 0 ${node.bw ?? node.w} ${node.bh ?? node.h}`} preserveAspectRatio="none" aria-hidden>
        <path className="study-stroke-hit" d={path} fill="none" stroke="transparent" strokeWidth={width + 14} />
        <path d={path} fill="none" stroke={node.tone === 1 ? 'var(--tblr-muted)' : 'var(--tblr-text)'} strokeWidth={width} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </Frame>
  );
}

export const STUDY_NODE_COMPONENTS = { image: ImageNode, text: TextNode, note: NoteNode, shape: ShapeNode, frame: FrameNode, draw: DrawNode };
