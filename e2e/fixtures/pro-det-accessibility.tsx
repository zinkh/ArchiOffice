import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { i18nReady } from '../../src/i18n';
import '../../src/index.css';
import { DPGFWorkspace } from '../../src/components/pro/DPGFWorkspace';
import { BPUWorkspace } from '../../src/components/pro/BPUWorkspace';
import { EstimationEditor } from '../../src/components/pro/EstimationEditor';
import ObservationsTable from '../../src/components/ObservationsTable';
import type { DPGF } from '../../src/types/dpgf';
import { EMPTY_BPU, type BPU } from '../../src/types/bpu';

const projectId = 'affaire-fictive';
const doc: DPGF = {
  id: 'document-fictif', projectId, titre: 'Document fictif', version: '1.0',
  dateCreation: '2026-01-01', statut: 'draft', TVA: 20, totalHT: 480, totalTTC: 576,
  lots: [{
    id: 'lot-fictif', numero: '01', titre: 'Lot fictif', sousTotal: 480,
    chapitres: [{
      id: 'chap-fictif', numero: '01.1', titre: 'Chapitre fictif',
      lignes: Array.from({ length: 24 }, (_, i) => ({
        id: 'ligne-' + i, numero: '01.1.' + (i + 1), designation: 'Ouvrage fictif ' + (i + 1),
        type: 'ouvrage' as const, unite: 'm²', quantite: 2, prixUnitaire: 10, prixTotal: 20,
      })),
    }],
  }],
};

function Fixture() {
  const view = new URLSearchParams(location.search).get('view') ?? 'dpgf';
  const [dpgf, setDpgf] = useState<DPGF>(doc);
  const [bpu, setBpu] = useState<BPU>({ ...EMPTY_BPU(projectId), lots: doc.lots, totalHT: 480, totalTTC: 576 });
  const [changes, setChanges] = useState(0);
  const isBpu = view === 'dqe' || view === 'bpu';
  const line = (isBpu ? bpu : dpgf).lots[0].chapitres[0].lignes[0];
  const changeDpgf = (next: DPGF) => { setDpgf(next); setChanges(n => n + 1); };
  const changeBpu = (next: BPU) => { setBpu(next); setChanges(n => n + 1); };

  return (
    <main className="h-dvh min-w-0 p-4 flex flex-col">
      <output data-testid="fixture-state">{[line.quantite, line.prixTotal, changes].join('|')}</output>
      <div className="flex-1 min-h-0 min-w-0">
        {view === 'observations' ? <ObservationsTable projectId={projectId} lots={[]} />
          : isBpu ? <BPUWorkspace bpu={bpu} onChange={changeBpu} mode={view === 'bpu' ? 'bpu' : 'dqe'} showTree />
          : view === 'estimation' ? <EstimationEditor dpgf={dpgf} onChange={changeDpgf} showTree />
          : <DPGFWorkspace dpgf={dpgf} onChange={changeDpgf} showTree />}
      </div>
    </main>
  );
}

void i18nReady.then(() => {
  document.documentElement.classList.toggle('dark', localStorage.getItem('vite-ui-theme') === 'dark');
  createRoot(document.getElementById('root')!).render(<Fixture />);
});
