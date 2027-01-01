// @vitest-environment jsdom
// Onglet RDT : ouvrir une situation de travaux ne doit pas faire planter la page.
// Un useState placé après le `return null` de SituationDialog ajoutait un hook au
// second rendu (« Rendered more hooks than during the previous render ») et la
// fiche affaire entière tombait sur « Une erreur est survenue ».
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SituationDialog } from '../src/components/projectDetail/situations/SituationDialog';
import type { MarcheTravaux, SituationTravaux } from '../src/lib/certificatPaiement';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../src/components/projectDetail/situations/FactureEntrepriseLink', () => ({ FactureEntrepriseLink: () => null }));

const marche: MarcheTravaux = { id: 'm1', entreprise_nom: 'Maçonnerie Dupont', lot_numero: '02', montant_ht: 100000, tva_rate: 20 };
const brouillon: SituationTravaux = { id: 's1', marche_id: 'm1', numero_situation: 1, etat: 'Brouillon', montant_presente_ht: 10000 };
const payee: SituationTravaux = { id: 's2', marche_id: 'm1', numero_situation: 2, etat: 'Payée', montant_presente_ht: 20000, date_paiement: '2026-11-30' };

let root: Root;
let container: HTMLDivElement;
afterEach(async () => { if (root) await act(async () => root.unmount()); container?.remove(); vi.unstubAllGlobals(); });

function props(situation: SituationTravaux | null) {
  return {
    situation, marche: situation ? marche : null, situations: [brouillon, payee],
    plateforme: null, dpgf: null, offres: [],
    onClose: vi.fn(), onSave: vi.fn(), onDownload: vi.fn(), onDelete: vi.fn(), onLinked: vi.fn(),
    confirmDiscard: vi.fn(async () => true),
  };
}

async function monter() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => { root.render(React.createElement(SituationDialog, props(null))); });
}
async function ouvrir(situation: SituationTravaux | null) {
  await act(async () => { root.render(React.createElement(SituationDialog, props(situation))); });
}

describe('SituationDialog : sélection d\'une situation', () => {
  it('s\'ouvre sans erreur quand on choisit une situation, puis une autre', async () => {
    const erreurs = vi.spyOn(console, 'error').mockImplementation(() => {});
    await monter();
    expect(container.innerHTML).toBe('');
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    await ouvrir(brouillon);
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    expect(document.body.textContent).toContain('situations_travaux_issue_certificate');

    await ouvrir(null);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    await ouvrir(payee);
    expect(document.body.textContent).toContain('Payée le 30/11/2026');

    expect(erreurs).not.toHaveBeenCalled();
    erreurs.mockRestore();
  });

  it('la date de paiement proposée suit la situation ouverte', async () => {
    await monter();
    const valide: SituationTravaux = { ...payee, id: 's3', etat: 'Validée', date_paiement: '2026-10-15' };
    await ouvrir(valide);
    const champ = document.body.querySelector<HTMLInputElement>('input[aria-label="Date de paiement"]');
    expect(champ?.value).toBe('2026-10-15');
  });
});
