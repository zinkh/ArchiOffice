// @vitest-environment jsdom
// Saisie des honoraires (proposition et appel d'offres) : la base ne bouge pas quand un forfait est ajouté.
import React, { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useTotalHonoraires, type HonorairesEdites } from '../src/hooks/useTotalHonoraires';

let root: Root;
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

const mission = (id: string, category: string, amount?: number, default_pct?: number) => ({ id, name: id, category, amount, default_pct, percentages: { architect: 100 } });
const montants = (doc: HonorairesEdites) => JSON.parse(doc.fee_distribution!).missions.map((m: { amount?: number }) => m.amount);

async function monter(initial: HonorairesEdites) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let doc!: HonorairesEdites; let net = 0; let set!: React.Dispatch<React.SetStateAction<HonorairesEdites>>;
  function Harness() {
    const [d, setD] = useState(initial);
    doc = d; set = setD;
    net = useTotalHonoraires(d, 'doc', p => setD(prev => ({ ...prev, ...p }))).netHT;
    return null;
  }
  root = createRoot(document.createElement('div'));
  await act(async () => { root.render(React.createElement(Harness)); });
  return { doc: () => doc, net: () => net, modifier: (p: Partial<HonorairesEdites>) => act(async () => set(prev => ({ ...prev, ...p }))) };
}
const facteurs = { construction_cost: 100000, base_fee_percent: 10, complexity_rate: 1 };

describe('useTotalHonoraires', () => {
  it('chiffre les missions vides depuis les facteurs, puis ajoute un forfait sans toucher à la base', async () => {
    const h = await monter({ ...facteurs, fee_distribution: JSON.stringify({ missions: [mission('a', 'Mission base', undefined, 40), mission('b', 'Mission base', undefined, 60)] }) });
    expect(montants(h.doc())).toEqual([4000, 6000]);
    const d = JSON.parse(h.doc().fee_distribution!);
    await h.modifier({ fee_distribution: JSON.stringify({ ...d, missions: [...d.missions, mission('opc', 'Mission Exécution', 2500)] }) });
    expect(montants(h.doc())).toEqual([4000, 6000, 2500]);
    expect(h.doc()).toMatchObject({ amount: 12500, fee_gross: 10000 });
    await h.modifier({ construction_cost: 200000 });
    expect(montants(h.doc())).toEqual([8000, 12000, 2500]);
    expect(h.net()).toBe(22500);
  });

  it('garde des missions de base volontairement différentes de la base à l’ouverture', async () => {
    const h = await monter({ ...facteurs, fee_gross: 10000, amount: 9000, fee_distribution: JSON.stringify({ montants: 'bruts', missions: [mission('a', 'Mission base', 9000)] }) });
    expect(montants(h.doc())).toEqual([9000]);
    expect(h.doc().amount).toBe(9000);
  });

  it('une remise change le total, pas les missions', async () => {
    const h = await monter({ ...facteurs, fee_gross: 10000, amount: 10000, fee_distribution: JSON.stringify({ montants: 'bruts', missions: [mission('a', 'Mission base', 10000)] }) });
    await h.modifier({ discount_mode: 'percent', discount_value: 10 });
    expect(montants(h.doc())).toEqual([10000]);
    expect(h.doc().amount).toBe(9000);
  });
});
