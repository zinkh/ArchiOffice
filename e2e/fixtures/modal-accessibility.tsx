import '../../src/index.css';
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AnimatePresence } from 'motion/react';
import { i18nReady } from '../../src/i18n';
import { ModalShell } from '../../src/components/ui/ModalShell';

import { BottomSheet, SheetOption } from '../../src/components/ui/BottomSheet';
import { DialogShell } from '../../src/components/chantier/LotEventsDialog';

function Fixture() {
  const [legacy, setLegacy] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [mode, setMode] = useState<'normal' | 'dirty' | 'busy' | null>(null);
  return <>
    <button onClick={() => setMode('normal')}>Ouvrir la fiche fictive</button>
    <button onClick={() => setMode('dirty')}>Ouvrir la fiche modifiée</button>
    <button onClick={() => setMode('busy')}>Ouvrir la fiche occupée</button>
    <button>Action arrière-plan</button>
    <button onClick={() => setLegacy(true)}>Ouvrir chantier fictif</button>
    {legacy && <DialogShell titre="Chantier fictif" onClose={() => setLegacy(false)}>
      <button onClick={() => setSheet(true)}>Ouvrir choix fictif</button>
    </DialogShell>}
    <BottomSheet open={sheet} onClose={() => setSheet(false)} title="Choix fictif">
      <SheetOption selected={false} onSelect={() => setSheet(false)}>Option A</SheetOption>
      <SheetOption selected onSelect={() => setSheet(false)}>Option B</SheetOption>
    </BottomSheet>
    <AnimatePresence>
      {mode && <ModalShell key="fixture" title="Fiche fictive" onClose={() => setMode(null)} dirty={mode === 'dirty'} busy={mode === 'busy'}
        footer={mode !== 'busy' ? <button type="button" onClick={() => setMode(null)}>Terminer</button> : undefined}>
        {mode !== 'busy' && <label>Intitulé <input defaultValue="Donnée synthétique" /></label>}
      </ModalShell>}
    </AnimatePresence>
  </>;
}
i18nReady.then(() => createRoot(document.getElementById('root')!).render(<Fixture />));
