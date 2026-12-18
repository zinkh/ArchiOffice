import { describe, expect, it } from 'vitest';
import {
  appendTextToDoc, collectMeetingTasks, docEndsWithText, docToText, meetingNotesDoc, meetingTaskLine, textToDoc, updateTaskInDoc,
} from '../meetingNotesDoc';

const task = (taskId: string, extra: Record<string, unknown> = {}) => ({
  type: 'meetingTask',
  attrs: { taskId, title: 'Renvoyer les cartes', assigneeKind: 'entreprise', assigneeId: 'c1', assigneeLabel: "Lorr'Elec", dueDate: '2027-01-22', done: false, ...extra },
});

describe('notes de réunion en blocs', () => {
  it('ouvre les anciennes notes en texte, une ligne par paragraphe', () => {
    const doc = meetingNotesDoc({ notes: 'Attributaire Lot 08\nMarchés,', notes_doc: null });
    expect(doc.content).toHaveLength(2);
    expect(docToText(doc)).toBe('Attributaire Lot 08\nMarchés,');
  });

  it('préfère le document enregistré au texte brut', () => {
    const notes_doc = { type: 'doc', content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Planning' }] }] };
    expect(docToText(meetingNotesDoc({ notes: 'ancien', notes_doc }))).toBe('Planning');
  });

  it('écrit les tâches et les listes dans le texte brut', () => {
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Marchés' }] },
        task('t1'),
        { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'OS le 11/01' }] }] }] },
        { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Convocation' }] }] }] },
      ],
    };
    expect(docToText(doc)).toBe("Marchés\nTâche : Renvoyer les cartes (Lorr'Elec, pour le 22/01/2027)\n- OS le 11/01\n[x] Convocation");
  });

  it('recense les tâches, y compris dans un bloc repliable, sans doublon', () => {
    const doc = { type: 'doc', content: [task('t1'), { type: 'details', content: [{ type: 'detailsContent', content: [task('t2', { done: true }), task('t1')] }] }] };
    expect(collectMeetingTasks(doc).map(t => [t.taskId, t.done])).toEqual([['t1', false], ['t2', true]]);
  });

  it('ajoute la transcription à la fin, une seule fois', () => {
    const doc = appendTextToDoc(textToDoc('Notes'), 'Point 1\nPoint 2');
    expect(docToText(doc)).toBe('Notes\n\nPoint 1\nPoint 2');
    expect(docEndsWithText(doc, 'Point 1\nPoint 2')).toBe(true);
    expect(docToText(appendTextToDoc(textToDoc(''), 'Seul'))).toBe('Seul');
  });

  it('met à jour la copie d’une tâche', () => {
    const doc = updateTaskInDoc({ type: 'doc', content: [task('t1')] }, 't1', { done: true });
    expect(collectMeetingTasks(doc)[0].done).toBe(true);
    expect(meetingTaskLine({ title: 'X', assigneeLabel: '', dueDate: null, done: true })).toBe('Tâche faite : X');
  });
});
