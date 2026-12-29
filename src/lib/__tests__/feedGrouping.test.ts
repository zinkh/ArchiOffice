import { describe, expect, it } from 'vitest';
import { groupFeedItems, likeTargets, parseAction, type GroupableItem } from '../feedGrouping';

const T0 = Date.parse('2026-12-29T10:00:00Z');
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

const doc = (id: string, minutes: number, over: Partial<GroupableItem> = {}): GroupableItem => ({
  id, kind: 'activity', user_id: 'u1', user_name: 'Alice Martin', action: `Ajout du document "${id}.pdf"`, target: `${id}.pdf`,
  project_id: 'p1', project_name: 'Projet A', created_at: at(minutes), likes_count: 0, liked: false, unread: false, ...over,
});

describe('parseAction', () => {
  it.each([
    ['Ajout du document "plan.pdf"', 'added', 'document'],
    ['Ajout du document "plan (2).pdf" (poste de travail)', 'added', 'document'],
    ["Création de l'observation N° 12", 'created', 'observation'],
    ['Création de la réserve N° 3 "Porte"', 'created', 'reserve'],
    ['Création du compte-rendu de chantier N° 4 (Projet A)', 'created', 'site_report'],
    ["Suppression de l'appel d'offres \"X\"", 'deleted', 'tender'],
  ])('reconnaît %s', (action, verb, noun) => {
    expect(parseAction(action)).toEqual({ verb, noun });
  });

  it.each(['DPGF : update_ligne (outil agent)', 'Création du DPGF du projet "X"', 'Connexion à la messagerie (IMAP)'])('laisse %s sans modèle', action => {
    expect(parseAction(action)).toBeNull();
  });
});

describe('groupFeedItems', () => {
  it('réunit les documents ajoutés en même temps, à la place du plus récent', () => {
    const post: GroupableItem = { ...doc('post', 2), kind: 'post', action: undefined };
    const lines = groupFeedItems([doc('c', 3), post, doc('b', 1), doc('a', 0)]);
    expect(lines.map(l => l.members.map(m => m.id))).toEqual([['c', 'b', 'a'], ['post']]);
    expect(lines[0].key).toBe('group:a');
    expect(lines[0].item.created_at).toBe(at(3));
  });

  it.each([
    ['un autre auteur', { user_id: 'u2' }],
    ['une autre affaire', { project_id: 'p2' }],
    ['une autre action', { action: 'Suppression du document "b.pdf"' }],
  ])('sépare %s', (_label, over) => {
    expect(groupFeedItems([doc('b', 1, over), doc('a', 0)])).toHaveLength(2);
  });

  it("mesure l'écart entre activités consécutives, pas depuis la première", () => {
    expect(groupFeedItems([doc('c', 18), doc('b', 9), doc('a', 0)])).toHaveLength(1);
    expect(groupFeedItems([doc('b', 11), doc('a', 0)])).toHaveLength(2);
  });

  it('ne réunit une phrase inconnue que si elle est identique', () => {
    const agent = (id: string, action: string) => doc(id, 0, { action, target: '' });
    const lines = groupFeedItems([
      agent('1', 'DPGF : update_ligne (outil agent)'), agent('2', 'DPGF : update_ligne (outil agent)'), agent('3', 'DPGF : add_lignes (outil agent)'),
    ]);
    expect(lines.map(l => l.members.length)).toEqual([2, 1]);
  });

  it("additionne les non lus et les j'aime du groupe", () => {
    const [line] = groupFeedItems([doc('c', 2, { unread: true }), doc('b', 1, { unread: true, likes_count: 1 }), doc('a', 0, { likes_count: 2, liked: true })]);
    expect(line.unreadCount).toBe(2);
    expect(line.item).toMatchObject({ unread: true, likes_count: 3, liked: true });
  });

  it('laisse une activité seule inchangée', () => {
    const only = doc('a', 0);
    expect(groupFeedItems([only])[0].item).toBe(only);
  });
});

describe('likeTargets', () => {
  it('aime une seule activité du groupe, puis retire tous ses j’aime', () => {
    expect(likeTargets(groupFeedItems([doc('b', 1), doc('a', 0)])[0]).map(m => m.id)).toEqual(['a']);
    const liked = groupFeedItems([doc('c', 2, { liked: true }), doc('b', 1), doc('a', 0, { liked: true })])[0];
    expect(likeTargets(liked).map(m => m.id)).toEqual(['c', 'a']);
  });
});
