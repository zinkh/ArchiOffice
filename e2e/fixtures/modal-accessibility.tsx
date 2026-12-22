import '../../src/index.css';
import React, { useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AnimatePresence } from 'motion/react';
import { i18nReady } from '../../src/i18n';
import { ModalShell } from '../../src/components/ui/ModalShell';

import { BottomSheet, SheetOption } from '../../src/components/ui/BottomSheet';
import { DialogShell } from '../../src/components/chantier/LotEventsDialog';

import { createPortal } from 'react-dom';
import { useDialogFocus } from '../../src/hooks/useDialogFocus';
import { PhotoSourcePicker } from '../../src/components/PhotoSourcePicker';

function DrawingFixture({ onClose }: { onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const [selected, setSelected] = useState(true);
  const [nested, setNested] = useState(false);
  useDialogFocus({ active: true, panelRef, onEscape: null });
  return createPortal(<div ref={panelRef} role="dialog" aria-label="Dessin synthétique" tabIndex={-1}
    onKeyDown={e => { if (e.key === 'Escape' && !nested) setSelected(false); }}>
    <button onClick={onClose}>Fermer dessin</button>
    <span>{selected ? 'Sélection active' : 'Sélection vide'}</span>
    <button onClick={() => setNested(true)}>Ouvrir fond fictif</button>
    {nested && <ModalShell title="Fond fictif" onClose={() => setNested(false)}><button>Fond A</button></ModalShell>}
  </div>, document.body);
}

function Fixture() {
  const [drawing, setDrawing] = useState(false);
  const [fileName, setFileName] = useState('');
  const [legacy, setLegacy] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [mode, setMode] = useState<'normal' | 'dirty' | 'busy' | null>(null);
  return <>
    <button onClick={() => setMode('normal')}>Ouvrir la fiche fictive</button>
    <button onClick={() => setMode('dirty')}>Ouvrir la fiche modifiée</button>
    <button onClick={() => setMode('busy')}>Ouvrir la fiche occupée</button>
    <button>Action arrière-plan</button>
    <button onClick={() => setDrawing(true)}>Ouvrir dessin fictif</button>
    {drawing && <DrawingFixture onClose={() => setDrawing(false)} />}
    <PhotoSourcePicker onFiles={files => setFileName(files[0]?.name ?? '')}>
      {open => <button onClick={open}>Ouvrir photo fictive</button>}
    </PhotoSourcePicker>
    <output>{fileName}</output>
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
