// @vitest-environment jsdom
// Atelier de métré : une lecture en échec ne laisse rien écrire, « non activé » n'est pas « vide ».
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  charger: vi.fn(), creerPoste: vi.fn(), creerForme: vi.fn(), creerPage: vi.fn(), sources: vi.fn(), lots: vi.fn(),
}));
vi.mock('../src/lib/metresApi', () => ({ metresApi: api }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'fr' } }) }));
vi.mock('../src/components/metres/MetrePlan', () => ({ MetrePlan: () => React.createElement('div', { 'data-plan': true }) }));
vi.mock('../src/components/metres/pdfMetre', () => ({ dimensionsPage: vi.fn(), nombreDePages: vi.fn() }));
import { MetresWorkspace } from '../src/components/metres/MetresWorkspace';

async function monter() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(MetresWorkspace, { projectId: 'p1', notify: vi.fn() })));
  return { host, fermer: async () => { await act(async () => root.unmount()); host.remove(); } };
}

beforeEach(() => { vi.clearAllMocks(); api.lots.mockResolvedValue([]); });
afterEach(() => vi.unstubAllGlobals());

it('n’offre aucune écriture quand la lecture échoue, et permet de réessayer', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  api.charger.mockRejectedValueOnce(Object.assign(new Error('panne'), { status: 500 }));
  api.charger.mockResolvedValueOnce({ disponible: true, pages: [], postes: [], formes: [] });
  const ecran = await monter();
  try {
    expect(ecran.host.querySelector('[role="alert"]')?.textContent).toContain('panne');
    expect(ecran.host.textContent).not.toContain('metres_nouveau_poste');
    const reessayer = [...ecran.host.querySelectorAll('button')].find(b => b.textContent === 'metres_reessayer')!;
    await act(async () => reessayer.click());
    expect(ecran.host.textContent).toContain('metres_nouveau_poste');
    expect(api.creerPoste).not.toHaveBeenCalled();
    expect(api.creerForme).not.toHaveBeenCalled();
  } finally { await ecran.fermer(); }
});

it('dit « non activé » sans faire croire à un métré vide', async () => {
  api.charger.mockResolvedValueOnce({ disponible: false, pages: [], postes: [], formes: [] });
  const ecran = await monter();
  try {
    expect(ecran.host.textContent).toContain('metres_indisponible');
    expect(ecran.host.textContent).not.toContain('metres_nouveau_poste');
  } finally { await ecran.fermer(); }
});

it('affiche pages, postes et totaux', async () => {
  api.charger.mockResolvedValueOnce({
    disponible: true,
    pages: [{ id: 'g', nom: 'RDC', page_number: 1, largeur: 100, hauteur: 100, metres_par_unite: null, calage: null, file_url: 'a.pdf', source_disponible: true, updated_at: 'x' }],
    postes: [{ id: 'po', repere: 'M01', nom: 'Parquet', type: 'surface', couleur: '#2563eb', total: 24.5, unite: 'm²', parPage: { g: 24.5 }, pagesSansEchelle: [], negatif: false }],
    formes: [],
  });
  const ecran = await monter();
  try {
    expect(ecran.host.textContent).toContain('RDC');
    expect(ecran.host.textContent).toContain('M01 Parquet');
    expect(ecran.host.textContent).toContain('24,5 m²');
    expect(ecran.host.querySelector('[data-plan]')).not.toBeNull();
    // Page non calée : une surface ne peut pas être tracée.
    const surface = ecran.host.querySelector<HTMLButtonElement>('button[aria-label="metres_outil_ajout"]')!;
    expect(surface.disabled).toBe(true);
  } finally { await ecran.fermer(); }
});
