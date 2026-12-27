import { describe, expect, it } from 'vitest';
import { agentDraft, inspirationDeposits, materializeFiles, shareTitle, sharedLinks, type PendingShare } from '../pendingShare';

const share = (over: Partial<PendingShare> = {}): PendingShare =>
  ({ id: 's1', createdAt: 1, title: '', text: '', url: '', files: [], ...over });
const image = (name: string) => ({ name, type: 'image/jpeg', lastModified: 1, blob: new Blob(['x'], { type: 'image/jpeg' }) });

describe('partage Android', () => {
  it('trouve le lien placé dans le texte, une seule fois', () => {
    expect(sharedLinks(share({ text: 'À voir https://exemple.fr/a', url: 'https://exemple.fr/a' }))).toEqual(['https://exemple.fr/a']);
  });

  it('donne le lien à l’agent dans le message', () => {
    expect(agentDraft(share({ text: 'https://exemple.fr/a' }))).toContain('fetch_url : https://exemple.fr/a');
  });

  it('prend le titre d’Android, sinon le texte sans le lien', () => {
    expect(shareTitle(share({ title: 'Pavillon', text: 'x' }))).toBe('Pavillon');
    expect(shareTitle(share({ text: 'Machum House https://exemple.fr/a' }))).toBe('Machum House');
    expect(shareTitle(share({ text: 'https://exemple.fr/a' }))).toBe('');
  });

  it('fait une inspiration par image, avec le lien qui l’accompagne', () => {
    const received = share({ text: 'https://exemple.fr/a', files: [image('1.jpg'), image('2.jpg')] });
    const deposits = inspirationDeposits(received, materializeFiles(received), { projectId: '', tags: ['Bois'] });
    expect(deposits.map(d => d.fields)).toEqual([
      { general: '1', tags: '["Bois"]', id: 's1-0', source_url: 'https://exemple.fr/a' },
      { general: '1', tags: '["Bois"]', id: 's1-1', source_url: 'https://exemple.fr/a' },
    ]);
    expect(deposits.every(d => d.file)).toBe(true);
  });

  it('demande le visuel de la page pour un lien seul, dans l’affaire choisie', () => {
    const received = share({ title: 'Pavillon', text: 'https://exemple.fr/a' });
    expect(inspirationDeposits(received, materializeFiles(received), { projectId: 'p1', tags: [] })).toEqual([
      { file: null, fields: { project_id: 'p1', title: 'Pavillon', id: 's1-0', source_url: 'https://exemple.fr/a', fetch_preview: '1' } },
    ]);
  });
});
