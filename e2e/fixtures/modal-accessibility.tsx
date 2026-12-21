import '../../src/index.css';
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AnimatePresence } from 'motion/react';
import { i18nReady } from '../../src/i18n';
import { ModalShell } from '../../src/components/ui/ModalShell';

function Fixture() {
  const [mode, setMode] = useState<'normal' | 'dirty' | 'busy' | null>(null);
  return <>
    <button onClick={() => setMode('normal')}>Ouvrir la fiche fictive</button>
    <button onClick={() => setMode('dirty')}>Ouvrir la fiche modifiée</button>
    <button onClick={() => setMode('busy')}>Ouvrir la fiche occupée</button>
    <button>Action arrière-plan</button>
    <AnimatePresence>
      {mode && <ModalShell key="fixture" title="Fiche fictive" onClose={() => setMode(null)} dirty={mode === 'dirty'} busy={mode === 'busy'}
        footer={mode !== 'busy' ? <button type="button" onClick={() => setMode(null)}>Terminer</button> : undefined}>
        {mode !== 'busy' && <label>Intitulé <input defaultValue="Donnée synthétique" /></label>}
      </ModalShell>}
    </AnimatePresence>
  </>;
}
i18nReady.then(() => createRoot(document.getElementById('root')!).render(<Fixture />));
