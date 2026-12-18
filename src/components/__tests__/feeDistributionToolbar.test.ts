import { describe, it, expect, vi } from 'vitest';
import { feeToolbarEntries } from '../FeeDistributionToolbar';
import { defaultFeeDistribution } from '../../lib/feeDistribution';
import { activerTranches, ajouterTranche, tranchesActives, type DonneesTranches } from '../../lib/tranches';

const t = (k: string) => k;
const action = (entries: any[], id: string) => entries.find(e => e.id === id);

function setup(donnees: DonneesTranches) {
  let last: DonneesTranches | null = null;
  const apply = (fn: (d: DonneesTranches) => DonneesTranches) => { last = fn(donnees); };
  const onAddMission = vi.fn();
  const onLoadMop = vi.fn();
  const entries = feeToolbarEntries({ t, donnees, apply, onAddMission, onLoadMop });
  return { entries, onAddMission, onLoadMop, result: () => last };
}

describe('barre d’outils de la répartition des honoraires', () => {
  it('regroupe les ajouts de missions dans le menu « Ajouter »', () => {
    const { entries, onAddMission } = setup(defaultFeeDistribution() as DonneesTranches);
    action(entries.add, 'add-base').onClick();
    action(entries.add, 'add-exe').onClick();
    action(entries.add, 'add-comp').onClick();
    expect(onAddMission.mock.calls.map(c => c[0])).toEqual(['Mission base', 'Mission Exécution', 'Missions complémentaires']);
  });

  it('ajouter une tranche découpe la répartition si elle ne l’était pas', () => {
    const base = defaultFeeDistribution() as DonneesTranches;
    expect(tranchesActives(base)).toBe(false);
    const { entries, result } = setup(base);
    action(entries.add, 'add-cond').onClick();
    const r = result()!;
    expect(tranchesActives(r)).toBe(true);
    expect(r.tranches!.some(x => x.type === 'conditionnelle')).toBe(true);
  });

  it('l’interrupteur des tranches est coché et grisé tant qu’une tranche conditionnelle existe', () => {
    const avecCond = ajouterTranche(activerTranches(defaultFeeDistribution() as DonneesTranches), 'conditionnelle');
    const toggle = action(setup(avecCond).entries.more, 'toggle-tranches');
    expect(toggle.checked).toBe(true);
    expect(toggle.disabled).toBe(true);
    expect(toggle.hint).toBe('fee_tranches_cannot_disable');
  });

  it('l’interrupteur active puis désactive le découpage', () => {
    const base = defaultFeeDistribution() as DonneesTranches;
    const s1 = setup(base);
    action(s1.entries.more, 'toggle-tranches').onClick();
    expect(tranchesActives(s1.result()!)).toBe(true);
    const s2 = setup(s1.result()!);
    expect(action(s2.entries.more, 'toggle-tranches').disabled).toBe(false);
    action(s2.entries.more, 'toggle-tranches').onClick();
    expect(tranchesActives(s2.result()!)).toBe(false);
  });

  it('le guide MOP passe dans le menu « ⋯ »', () => {
    const { entries, onLoadMop } = setup(defaultFeeDistribution() as DonneesTranches);
    action(entries.more, 'load-mop').onClick();
    expect(onLoadMop).toHaveBeenCalledOnce();
  });
});
