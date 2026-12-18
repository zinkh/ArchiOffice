import type { ContratSousTraitant, NoteHonoraireSousTraitant, NoteHonoraires } from '../types';

type Line = Pick<NoteHonoraireSousTraitant, 'contact_id' | 'nom' | 'montant_ht' | 'phases'> & { contrat_st_id?: string };
type Note = Pick<NoteHonoraires, 'id' | 'contrat_id'> & { sous_traitants_facturation?: Line[] };

export const centsHT = (value: number | undefined) => Math.round((Number(value) || 0) * 100);

export function subcontractorBilling(contractId: string | null, members: ContratSousTraitant[],
  notes: Note[], editingId?: string, current: Line[] = []) {
  const rows = members.map(member => ({
    key: member.id, name: member.contact_name || member.specialty || 'Sous-traitant',
    limit: member.montant == null ? null : centsHT(member.montant),
    prior: 0, current: 0,
  }));
  const resolve = (line: Line) => {
    let index = line.contrat_st_id ? members.findIndex(m => m.id === line.contrat_st_id) : -1;
    if (index < 0 && line.contact_id) index = members.findIndex(m => m.contact_id === line.contact_id);
    if (index < 0 && line.nom) index = members.findIndex(m =>
      (!line.contact_id || !m.contact_id) && line.nom === (m.contact_name || m.specialty));
    if (index >= 0) return rows[index];
    // Un intervenant retiré du contrat reste visible avec son historique.
    const key = 'archive:' + (line.contrat_st_id || line.contact_id || line.nom);
    const existing = rows.find(row => row.key === key);
    if (existing) return existing;
    const row = { key, name: line.nom, limit: null, prior: 0, current: 0 };
    rows.push(row);
    return row;
  };
  const amount = (line: Line) => centsHT(line.montant_ht ??
    line.phases?.reduce((sum, p) => sum + Number(p.montant_phase || 0), 0));
  for (const note of notes) {
    if ((note.contrat_id ?? null) !== contractId || note.id === editingId) continue;
    for (const line of note.sous_traitants_facturation ?? []) resolve(line).prior += amount(line);
  }
  const byLine = current.map(line => {
    const row = resolve(line);
    row.current += amount(line);
    return row;
  });
  return { rows, byLine };
}

// Tous les calculs et les plafonds de saisie sont en centimes HT.
export function subcontractorAllowance(row: { prior: number; current: number; limit: number | null },
  entered: number, phaseBudget: number, phaseTotal: number) {
  const other = row.prior + row.current - entered;
  const available = Math.max(0, (row.limit ?? 0) - other);
  const mission = Math.max(0, phaseBudget - phaseTotal + entered);
  return { other, stCap: Math.min(available, mission) };
}
