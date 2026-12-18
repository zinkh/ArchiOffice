// Notes de réunion en blocs (éditeur de la Base de données, src/components/kb/BlockEditor.tsx) :
// logique pure, sans Tiptap ni React.
//
// Le document Tiptap (JSON) est rangé dans `meetings.notes_doc`. `meetings.notes` garde le texte brut,
// recalculé ici à chaque enregistrement : agents, recherche, transcription et exports continuent de le lire.
// Une tâche des notes est un bloc `meetingTask` qui porte l'id de la vraie tâche du projet (table `tasks`)
// et une copie de ce qu'il faut pour l'afficher et l'exporter hors ligne.
import type { JSONContent } from '@tiptap/core';

export const MEETING_TASK_NODE = 'meetingTask';

export type MeetingTaskAssigneeKind = 'membre' | 'entreprise' | 'cotraitant';

/** Attributs du bloc `meetingTask` : copie de la tâche au moment de la dernière modification. */
export interface MeetingTaskAttrs {
  taskId: string;
  title: string;
  assigneeKind: MeetingTaskAssigneeKind | null;
  /** Membre de l'équipe (assignee_id) ou fiche contact de l'entreprise ou du cotraitant. */
  assigneeId: string | null;
  assigneeLabel: string;
  /** AAAA-MM-JJ. */
  dueDate: string | null;
  done: boolean;
}

export const EMPTY_DOC: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };

function paragraph(line: string): JSONContent {
  return line ? { type: 'paragraph', content: [{ type: 'text', text: line }] } : { type: 'paragraph' };
}

/** Texte brut (anciennes notes, transcription) → paragraphes, une ligne par paragraphe. */
export function textToDoc(text: string | null | undefined): JSONContent {
  const value = (text ?? '').replace(/\r\n?/g, '\n');
  if (!value.trim()) return { ...EMPTY_DOC, content: [{ type: 'paragraph' }] };
  return { type: 'doc', content: value.split('\n').map(paragraph) };
}

function isDoc(value: unknown): value is JSONContent {
  return !!value && typeof value === 'object' && (value as JSONContent).type === 'doc';
}

/** Document à ouvrir : le document enregistré, sinon les notes en texte des réunions plus anciennes. */
export function meetingNotesDoc(meeting: { notes_doc?: unknown; notes?: string | null }): JSONContent {
  return isDoc(meeting.notes_doc) ? meeting.notes_doc : textToDoc(meeting.notes);
}

/** Ajoute du texte (transcription) à la fin du document, après une ligne vide. */
export function appendTextToDoc(doc: JSONContent, text: string): JSONContent {
  const added = text.trim();
  if (!added) return doc;
  const content = [...(doc.content ?? [])];
  while (content.length && content[content.length - 1].type === 'paragraph' && !content[content.length - 1].content?.length) content.pop();
  const lines = added.replace(/\r\n?/g, '\n').split('\n').map(paragraph);
  return { ...doc, type: 'doc', content: content.length ? [...content, paragraph(''), ...lines] : lines };
}

/** Le texte se termine-t-il déjà par cet ajout ? (Un nouvel essai après un accusé perdu n'ajoute pas deux fois.) */
export function docEndsWithText(doc: JSONContent, text: string): boolean {
  return docToText(doc).trimEnd().endsWith(text.trim());
}

function readAttrs(node: JSONContent): MeetingTaskAttrs | null {
  const a = (node.attrs ?? {}) as Record<string, unknown>;
  if (typeof a.taskId !== 'string' || !a.taskId) return null;
  const kind = a.assigneeKind;
  return {
    taskId: a.taskId,
    title: typeof a.title === 'string' ? a.title : '',
    assigneeKind: kind === 'membre' || kind === 'entreprise' || kind === 'cotraitant' ? kind : null,
    assigneeId: typeof a.assigneeId === 'string' && a.assigneeId ? a.assigneeId : null,
    assigneeLabel: typeof a.assigneeLabel === 'string' ? a.assigneeLabel : '',
    dueDate: typeof a.dueDate === 'string' && a.dueDate ? a.dueDate : null,
    done: a.done === true,
  };
}

/** Tâches des notes, dans l'ordre du document (sans doublon d'une même tâche). */
export function collectMeetingTasks(doc: JSONContent | null | undefined): MeetingTaskAttrs[] {
  const out: MeetingTaskAttrs[] = [];
  const seen = new Set<string>();
  const walk = (node: JSONContent | undefined) => {
    if (!node) return;
    if (node.type === MEETING_TASK_NODE) {
      const attrs = readAttrs(node);
      if (attrs && !seen.has(attrs.taskId)) { seen.add(attrs.taskId); out.push(attrs); }
      return;
    }
    node.content?.forEach(walk);
  };
  walk(doc ?? undefined);
  return out;
}

/** 2027-01-22 → 22/01/2027. */
export function formatDueDate(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

/** Ligne de texte d'une tâche : « Tâche : Renvoyer les cartes (Lorr'Elec, pour le 22/01/2027) ». */
export function meetingTaskLine(task: Pick<MeetingTaskAttrs, 'title' | 'assigneeLabel' | 'dueDate' | 'done'>): string {
  const details = [task.assigneeLabel.trim(), task.dueDate ? `pour le ${formatDueDate(task.dueDate)}` : '']
    .filter(Boolean).join(', ');
  return `${task.done ? 'Tâche faite' : 'Tâche'} : ${task.title.trim()}${details ? ` (${details})` : ''}`;
}

function inlineText(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? '';
  if (node.type === 'hardBreak') return '\n';
  return (node.content ?? []).map(inlineText).join('');
}

/** Lignes de texte d'un bloc, avec un préfixe de liste et un retrait pour les listes imbriquées. */
function blockLines(node: JSONContent, indent: string, out: string[]): void {
  switch (node.type) {
    case MEETING_TASK_NODE: {
      const attrs = readAttrs(node);
      if (attrs) out.push(indent + meetingTaskLine(attrs));
      return;
    }
    case 'paragraph':
    case 'heading':
    case 'codeBlock':
    case 'detailsSummary':
      inlineText(node).split('\n').forEach(line => out.push(indent + line));
      return;
    case 'horizontalRule':
      out.push(indent + '---');
      return;
    case 'image':
    case 'kbFile':
      return;
    case 'bulletList':
    case 'orderedList':
    case 'taskList': {
      let n = Number((node.attrs as Record<string, unknown> | undefined)?.start) || 1;
      for (const item of node.content ?? []) {
        const prefix = node.type === 'orderedList' ? `${n++}. `
          : node.type === 'taskList' ? ((item.attrs as Record<string, unknown> | undefined)?.checked ? '[x] ' : '[ ] ')
          : '- ';
        const inner: string[] = [];
        for (const child of item.content ?? []) blockLines(child, '', inner);
        inner.forEach((line, i) => out.push(i === 0 ? indent + prefix + line : indent + '  ' + line));
      }
      return;
    }
    case 'table':
      for (const row of node.content ?? []) {
        out.push(indent + (row.content ?? []).map(cell => (cell.content ?? []).map(inlineText).join(' ').trim()).join(' | '));
      }
      return;
    default:
      for (const child of node.content ?? []) blockLines(child, indent, out);
  }
}

/** Texte brut du document (colonne `meetings.notes`) : un bloc par ligne, tâches comprises. */
export function docToText(doc: JSONContent | null | undefined): string {
  const out: string[] = [];
  for (const node of doc?.content ?? []) blockLines(node, '', out);
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Remplace la copie d'une tâche dans le document (statut, titre, attribution modifiés ailleurs). */
export function updateTaskInDoc(doc: JSONContent, taskId: string, patch: Partial<MeetingTaskAttrs>): JSONContent {
  const walk = (node: JSONContent): JSONContent => {
    if (node.type === MEETING_TASK_NODE && (node.attrs as Record<string, unknown> | undefined)?.taskId === taskId) {
      return { ...node, attrs: { ...node.attrs, ...patch } };
    }
    return node.content ? { ...node, content: node.content.map(walk) } : node;
  };
  return walk(doc);
}
