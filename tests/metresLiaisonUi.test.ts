// @vitest-environment jsdom
// Métré d'un article repris des plans : la quantité saisie n'est pas comptée deux fois, et le bandeau
// n'écrit rien tant qu'on ne demande pas l'actualisation.
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: { language: 'fr' } }) }));
vi.mock('../src/lib/metresApi', () => ({ metresApi: {} }));
import { MetreDialog } from '../src/components/pro/MetreDialog';
import { BandeauMesures, MesuresContext, type MesuresPlans } from '../src/components/metres/mesuresPlans';
import { ligneDeMesure, type MesurePlan } from '../src/lib/metreLiaison';

const mesure = (valeur: number): MesurePlan => ({
  posteId: 'po', pageId: 'g', repere: 'M01', poste: 'Parquet', page: 'RDC', valeur, unite: 'm²', couleur: '#2563eb', lotId: null,
});
const plans = (valeur: number): MesuresPlans => ({ etat: 'pret', mesures: [mesure(valeur)], lots: [], rafraichir: () => {} });
const article = { id: 'a', numero: '1.1', designation: 'Parquet', unite: 'm²', quantite: 10, prixUnitaire: 2, prixTotal: 20, type: 'ouvrage' };

async function monter(element: React.ReactElement) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  const cliquer = async (texte: string) => {
    const b = [...host.querySelectorAll('button')].find(x => x.textContent === texte);
    if (!b) throw new Error(`bouton absent : ${texte}`);
    await act(async () => b.click());
  };
  return { host, cliquer, fermer: async () => { await act(async () => root.unmount()); host.remove(); } };
}

afterEach(() => vi.unstubAllGlobals());

it('remplace la quantité saisie par la mesure ajoutée', async () => {
  const onSave = vi.fn();
  const ecran = await monter(React.createElement(MesuresContext.Provider, { value: plans(24) },
    React.createElement(MetreDialog, { ligne: article as any, onClose: () => {}, onSave })));
  try {
    await ecran.cliquer('metres_depuis_plans');
    await act(async () => ecran.host.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click());
    await ecran.cliquer('metres_ajouter_au_metre');
    await ecran.cliquer('pro_metre_apply');
    const patch = onSave.mock.calls[0][0];
    expect(patch.quantite).toBe(24);
    expect(patch.quantiteDetails).toHaveLength(1);
    expect(patch.quantiteDetails[0].mesure).toEqual({ posteId: 'po', pageId: 'g', valeur: 24 });
  } finally { await ecran.fermer(); }
});

it('ne propose rien sans contexte de plans (document partagé)', async () => {
  const ecran = await monter(React.createElement(MetreDialog, { ligne: article as any, onClose: () => {}, onSave: vi.fn() }));
  try {
    expect(ecran.host.textContent).not.toContain('metres_depuis_plans');
  } finally { await ecran.fermer(); }
});

it('n’actualise le document que sur demande', async () => {
  const onActualiser = vi.fn();
  const lots = [{ id: 'l', numero: '1', titre: 'x', sousTotal: 20, chapitres: [{ id: 'c', numero: '1', titre: 'y', lignes: [{ ...article, quantiteDetails: [ligneDeMesure(mesure(10))] }] }] }];
  const ecran = await monter(React.createElement(BandeauMesures, { plans: plans(24), lots: lots as any, onActualiser }));
  try {
    expect(ecran.host.textContent).toContain('metres_bandeau_perimes');
    expect(onActualiser).not.toHaveBeenCalled();
    await ecran.cliquer('metres_actualiser');
    expect(onActualiser.mock.calls[0][0][0].chapitres[0].lignes[0].quantite).toBe(24);
  } finally { await ecran.fermer(); }
});
