// @vitest-environment jsdom
// Le pied de la grille de répartition donne la même TVA et le même TTC que le total du devis, remise comprise.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { FeeDistributionGrid } from '../src/components/FeeDistributionGrid';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k }) }));

it('déduit la remise avant la TVA et le TTC', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.createElement('div');
  const root = createRoot(el);
  const doc = {
    vat_rate: 20, fee_gross: 10368, discount_mode: 'percent', discount_value: 5,
    fee_distribution: JSON.stringify({ montants: 'bruts', missions: [
      { id: 'a', name: 'A', category: 'Mission base', amount: 10368, percentages: { architect: 100 } },
      { id: 'b', name: 'B', category: 'Mission Exécution', amount: 7000, percentages: { architect: 100 } },
    ] }),
  };
  await act(async () => root.render(React.createElement(FeeDistributionGrid, {
    doc, contacts: [], onChange: () => {}, milestones: [], onMilestonesChange: () => {}, milestoneEntityField: 'proposal_id',
  })));
  const texte = el.textContent!.replace(/\s/g, '');
  for (const montant of ['-868,4', '16499,6', '3299,92', '19799,52']) expect(texte).toContain(montant);
  await act(async () => root.unmount());
});
