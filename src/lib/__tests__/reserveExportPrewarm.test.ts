import { describe, it, expect, vi } from 'vitest';
import { prewarmJobs, scheduleIdlePrewarm, type PrewarmJob } from '../reserveExportPrewarm';

const plans = [{ id: 'p1', file_url: 't/plans/p1.pdf' }, { id: 'p2', file_url: 't/plans/p2.pdf' }];

describe('prewarmJobs', () => {
  it('liste les plans utilisés puis les photos, sans doublon ni photo en attente', () => {
    const jobs = prewarmJobs([
      { plan_id: 'p1', x: 10, y: 20, photos: [{ file_url: 't/r1/a.jpg' }, { file_url: 'blob:local', pendingSync: true }] },
      { plan_id: 'p1', x: 30, y: 40, photos: [{ file_url: 't/r1/a.jpg' }, { file_url: 't/r2/b.jpg' }] },
      { plan_id: 'p2', x: null, y: null, photos: [] },
      { plan_id: 'inconnu', x: 1, y: 1 },
    ], plans);
    expect(jobs).toEqual([
      { kind: 'plan', fileUrl: 't/plans/p1.pdf' },
      { kind: 'photo', fileUrl: 't/r1/a.jpg' },
      { kind: 'photo', fileUrl: 't/r2/b.jpg' },
    ]);
  });
});

/** Ordonnanceur manuel : chaque créneau d'inactivité est donné à la main par `tick`. */
function manualScheduler(timeRemaining = 50) {
  const queue: Array<(d: { timeRemaining: () => number }) => void> = [];
  return {
    schedule: (cb: (d: { timeRemaining: () => number }) => void) => { queue.push(cb); return () => { const i = queue.indexOf(cb); if (i >= 0) queue.splice(i, 1); }; },
    async tick() { const cb = queue.shift(); if (cb) { cb({ timeRemaining: () => timeRemaining }); await new Promise(r => setTimeout(r, 0)); } },
    get pending() { return queue.length; },
  };
}

const jobs: PrewarmJob[] = [
  { kind: 'plan', fileUrl: 'plan.pdf' },
  { kind: 'photo', fileUrl: 'a.jpg' },
  { kind: 'photo', fileUrl: 'b.jpg' },
];

describe('scheduleIdlePrewarm', () => {
  it('prépare une image par créneau libre et passe celles déjà prêtes', async () => {
    const s = manualScheduler();
    const preparePlan = vi.fn(async () => {});
    const preparePhoto = vi.fn(async () => {});
    scheduleIdlePrewarm(jobs, { preparePlan, preparePhoto, schedule: s.schedule, shouldPause: () => false, isReady: async j => j.fileUrl === 'a.jpg' });
    await s.tick();
    expect(preparePlan).toHaveBeenCalledWith('plan.pdf');
    expect(preparePhoto).not.toHaveBeenCalled();
    await s.tick();
    await s.tick();
    expect(preparePhoto).toHaveBeenCalledTimes(1);
    expect(preparePhoto).toHaveBeenCalledWith('b.jpg');
    expect(s.pending).toBe(0);
  });

  it("attend tant que l'application est occupée ou hors ligne", async () => {
    const s = manualScheduler();
    let pause = true;
    const preparePhoto = vi.fn(async () => {});
    scheduleIdlePrewarm([{ kind: 'photo', fileUrl: 'a.jpg' }], { preparePlan: vi.fn(), preparePhoto, schedule: s.schedule, shouldPause: () => pause, isReady: async () => false });
    await s.tick();
    await s.tick();
    expect(preparePhoto).not.toHaveBeenCalled();
    pause = false;
    await s.tick();
    expect(preparePhoto).toHaveBeenCalledTimes(1);
  });

  it("n'utilise pas un créneau trop court", async () => {
    const s = manualScheduler(1);
    const preparePhoto = vi.fn(async () => {});
    scheduleIdlePrewarm([{ kind: 'photo', fileUrl: 'a.jpg' }], { preparePlan: vi.fn(), preparePhoto, schedule: s.schedule, shouldPause: () => false, isReady: async () => false });
    await s.tick();
    expect(preparePhoto).not.toHaveBeenCalled();
    expect(s.pending).toBe(1);
  });

  it("s'arrête au démontage et continue après un échec", async () => {
    const s = manualScheduler();
    const preparePhoto = vi.fn(async (url: string) => { if (url === 'a.jpg') throw new Error('réseau'); });
    const stop = scheduleIdlePrewarm(jobs.slice(1), { preparePlan: vi.fn(), preparePhoto, schedule: s.schedule, shouldPause: () => false, isReady: async () => false });
    await s.tick();
    expect(s.pending).toBe(1);
    stop();
    expect(s.pending).toBe(0);
    expect(preparePhoto).toHaveBeenCalledTimes(1);
  });
});
