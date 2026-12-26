// @vitest-environment jsdom
// Import d'une offre remise en ZIP : le DPGF trouvé dans l'archive est proposé à l'analyse, les autres pièces sont
// classées, et le DPGF analysé reste rangé avec le dossier. Vraie fenêtre, vrai ZIP, vrai classeur.
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import JSZip from 'jszip';
import * as XLSX from 'xlsx';
import { OffreImportDialog } from '../src/components/pro/OffreImportDialog';
import type { PieceRecue } from '../src/lib/offresRecues';

const doc: any = {
  version: 1, totalHT: 1000,
  lots: [{
    id: 'lot3', numero: '03', titre: 'Carrelage', sousTotal: 1000, projectLotId: 'L3',
    chapitres: [{ id: 'c', numero: '3.1', titre: 'Sols', lignes: [
      { id: 'a1', numero: '3.1.1', designation: 'Carrelage grès cérame', unite: 'm2', quantite: 20, prixUnitaire: 50, prixTotal: 1000, type: 'ouvrage' },
    ] }],
  }],
};

const classeur = (): ArrayBuffer => {
  const ws = XLSX.utils.aoa_to_sheet([
    ['N°', 'Désignation', 'Unité', 'Quantité', 'Prix unitaire HT', 'Total HT'],
    ['3.1.1', 'Carrelage grès cérame', 'm2', 20, 48, 960],
  ]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'DPGF');
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
};

const archive = async (tableurs: string[]): Promise<File> => {
  const zip = new JSZip();
  for (const t of tableurs) zip.file(t, classeur());
  zip.file('Offre/Mémoire technique.pdf', 'pdf');
  zip.file('Offre/Kbis.pdf', 'pdf');
  zip.file('Offre/scan001.pdf', 'pdf');
  return new File([await zip.generateAsync({ type: 'arraybuffer' })], 'offre.zip');
};

let root: Root;
let container: HTMLDivElement;
afterEach(async () => { if (root) await act(async () => root.unmount()); container?.remove(); vi.unstubAllGlobals(); });

const onConfirm = vi.fn(async (_offre: any) => {});
const onDocumentsRecus = vi.fn(async (_pieces: PieceRecue[], _contexte: any): Promise<PieceRecue[]> => []);

/** Laisse passer lecture du ZIP et rendus, un acte à la fois, jusqu'à ce que l'écran soit prêt. */
async function jusqua(pret: () => boolean) {
  for (let i = 0; i < 200 && !pret(); i++) await act(async () => { await new Promise(r => setTimeout(r, 10)); });
  expect(pret()).toBe(true);
}

async function deposer(fichiers: File[]) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  onConfirm.mockClear(); onDocumentsRecus.mockClear();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(OffreImportDialog, {
      doc, docLabel: 'DPGF', entreprises: [{ id: 'e1', nom: 'SOLS EST', lots_ids: ['L3'] }],
      entrepriseInitiale: { id: 'e1', nom: 'SOLS EST' }, onClose: () => {}, onConfirm, onDocumentsRecus,
    }));
  });
  const champ = container.querySelector<HTMLInputElement>('input[type="file"]')!;
  Object.defineProperty(champ, 'files', { value: fichiers });
  await act(async () => { champ.dispatchEvent(new Event('change', { bubbles: true })); });
  await jusqua(() => !!container.textContent?.includes('Kbis.pdf'));
}
const bouton = (texte: string) => [...container.querySelectorAll('button')].find(b => b.textContent?.trim() === texte);
const cliquer = async (texte: string) => { await act(async () => { bouton(texte)!.click(); }); };
const attendre = (texte: string) => jusqua(() => !!bouton(texte));
const nature = (chemin: string) => container.querySelector<HTMLSelectElement>(`select[aria-label="Nature de ${chemin}"]`)!;

describe('import d’une offre en ZIP', () => {
  it('analyse le DPGF du ZIP, puis range tout le dossier, DPGF compris', async () => {
    await deposer([await archive(['Offre/DPGF lot 03.xlsx'])]);
    expect(container.textContent).toContain('Bordereau à analyser');
    expect(nature('Offre/Mémoire technique.pdf').value).toBe('technique');
    expect(nature('Offre/Kbis.pdf').value).toBe('administratif');
    expect(nature('Offre/scan001.pdf').value).toBe('autre');

    await cliquer('Analyser le fichier');
    await attendre("Enregistrer l'offre");
    await cliquer("Enregistrer l'offre");
    await vi.waitFor(() => expect(onDocumentsRecus).toHaveBeenCalledTimes(1));

    expect(onConfirm.mock.calls[0][0]).toMatchObject({ prix: { a1: 48 }, totalOffreHT: 960, fichierNom: 'DPGF lot 03.xlsx' });
    const rangees = onDocumentsRecus.mock.calls[0][0];
    expect(rangees).toHaveLength(4);
    expect(rangees.filter(p => p.traitee).map(p => p.chemin)).toEqual(['Offre/DPGF lot 03.xlsx']);
  });

  it('deux DPGF : demande lequel analyser, l’autre reste une pièce', async () => {
    await deposer([await archive(['DPGF lot 03.xlsx', 'DPGF lot 04.xlsx'])]);
    expect(container.textContent).toContain('Désignez celui à analyser');
    expect(bouton('Enregistrer 5 documents')).toBeTruthy();
    await cliquer('Analyser ce tableur');
    expect(container.textContent).not.toContain('Désignez celui à analyser');
    expect(bouton('Analyser le fichier')).toBeTruthy();
    await cliquer('Ne pas analyser');
    expect(bouton('Enregistrer 5 documents')).toBeTruthy();
  });

  it('une nature corrigée à la main est transmise', async () => {
    await deposer([await archive([])]);
    const select = nature('Offre/scan001.pdf');
    await act(async () => { select.value = 'technique'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await cliquer('Enregistrer 3 documents');
    await vi.waitFor(() => expect(onDocumentsRecus).toHaveBeenCalledTimes(1));
    expect(onDocumentsRecus.mock.calls[0][0].find(p => p.chemin === 'Offre/scan001.pdf')?.nature).toBe('technique');
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
