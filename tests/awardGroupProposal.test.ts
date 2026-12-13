import { describe, expect, it } from 'vitest';
import { proposeGroup, attachContacts } from '../server/awardGroupProposal';

const notices = [
  { id: 'n1', notice_date: '2025-03-10', buyer_name: 'Ville A', buyer_normalized: 'ville a', department: '67' },
  { id: 'n2', notice_date: '2026-01-20', buyer_name: 'Ville A', buyer_normalized: 'ville a', department: '67' },
  { id: 'n3', notice_date: '2020-02-02', buyer_name: 'Ville B', buyer_normalized: 'ville b', department: '54' },
  { id: 'n4', notice_date: '2026-02-02', buyer_name: 'Ville C', buyer_normalized: 'ville c', department: '54' },
];
const members = [
  { notice_id: 'n1', name: 'BET X', name_normalized: 'bet x', role: 'structure' },
  { notice_id: 'n2', name: 'BET X', name_normalized: 'bet x', role: 'structure' },
  { notice_id: 'n2', name: 'Fluides Y', name_normalized: 'fluides y', role: 'fluides' },
  { notice_id: 'n3', name: 'BET Z', name_normalized: 'bet z', role: 'structure' },
  { notice_id: 'n3', name: 'BET Z', name_normalized: 'bet z', role: 'structure' },
  { notice_id: 'n4', name: 'BET Z', name_normalized: 'bet z', role: 'structure' },
  { notice_id: 'n4', name: 'Archi', name_normalized: 'archi', role: 'architecte' },
];
const now = new Date('2026-06-01');

describe('proposeGroup', () => {
  it("classe les candidats par score, avec le poids du maître d'ouvrage visé", () => {
    const p = proposeGroup({ notices, members }, { buyer: 'ville a', now });
    const structure = p.roles.find(r => r.role === 'structure')!;
    expect(structure.candidates[0].key).toBe('bet x');
    expect(structure.candidates[0]).toMatchObject({ total: 2, atBuyer: 2 });
  });

  it("compte un bureau d'études une fois par avis", () => {
    const p = proposeGroup({ notices, members }, { now });
    const z = p.roles.find(r => r.role === 'structure')!.candidates.find(c => c.key === 'bet z')!;
    expect(z.total).toBe(2);
  });

  it('le département pèse sur le classement', () => {
    const p = proposeGroup({ notices, members }, { department: '54', now });
    expect(p.roles.find(r => r.role === 'structure')!.candidates[0].key).toBe('bet z');
  });

  it('marque les spécialités présentes dans au moins un quart des avis lus', () => {
    const p = proposeGroup({ notices, members }, { now });
    expect(p.roles.find(r => r.role === 'structure')!.suggested).toBe(true);
    expect(p.roles.find(r => r.role === 'paysage')!.suggested).toBe(false);
    expect(p.basis.noticesWithGroup).toBe(4);
  });

  it("ignore l'architecte et ne propose rien sans historique", () => {
    const p = proposeGroup({ notices: [], members: [] }, { now });
    expect(p.basis.noticesWithGroup).toBe(0);
    expect(p.roles.every(r => r.candidates.length === 0 && !r.suggested)).toBe(true);
    expect(p.roles.some(r => (r.role as string) === 'architecte')).toBe(false);
  });

  it('relève les binômes fréquents', () => {
    const p = proposeGroup({ notices, members }, { now });
    expect(p.pairs).toEqual([]);
    const withPair = proposeGroup({ notices, members: [...members, { notice_id: 'n1', name: 'Fluides Y', name_normalized: 'fluides y', role: 'fluides' }] }, { now });
    expect(withPair.pairs[0]).toMatchObject({ count: 2 });
  });
});

describe('attachContacts', () => {
  it("rattache un candidat à un contact du cabinet par le nom d'entreprise", () => {
    const p = proposeGroup({ notices, members }, { now });
    const out = attachContacts(p, [{ id: 'c1', company_name: 'BET X SAS', first_name: 'Ana', last_name: 'Roy' }]);
    const candidates = out.roles.find(r => r.role === 'structure')!.candidates;
    expect(candidates.find(c => c.key === 'bet x')!.contact).toEqual({ id: 'c1', name: 'Ana Roy' });
    expect(candidates.find(c => c.key === 'bet z')!.contact).toBeNull();
  });
});
