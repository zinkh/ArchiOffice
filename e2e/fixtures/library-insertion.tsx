import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { PostesAssociesEditor } from '../../src/components/pro/PostesAssociesEditor';
import { PriceLibraryPanel } from '../../src/components/pro/PriceLibraryPanel';
import type { PosteAssocie } from '../../src/lib/postesAssocies';
import { i18nReady } from '../../src/i18n';
import '../../src/index.css';

function Fixture() {
  const [associes, setAssocies] = useState<PosteAssocie[]>([]);
  const [open, setOpen] = useState(false);
  const [canInsert, setCanInsert] = useState(false);
  const [inserted, setInserted] = useState<string[][]>([]);
  return (
    <main className="p-4 min-w-0">
      <PostesAssociesEditor articleId="principal-fictif" value={associes} onChange={setAssocies} />
      <button type="button" onClick={() => setOpen(true)}>Ouvrir la bibliothèque fictive</button>
      <output aria-label="Insertions fictives">{JSON.stringify(inserted)}</output>
      {open && <div className="flex justify-end h-[650px]">
        <PriceLibraryPanel avecClauses canInsert={canInsert} onClose={() => setOpen(false)}
          targetSelector={<label><input type="checkbox" checked={canInsert} onChange={e => setCanInsert(e.target.checked)} /> Destination fictive</label>}
          onInsert={articles => { setInserted(prev => [...prev, articles.map(a => a.id)]); return true; }} />
      </div>}
    </main>
  );
}

await i18nReady;
document.documentElement.classList.toggle('dark', localStorage.getItem('vite-ui-theme') === 'dark');
createRoot(document.getElementById('root')!).render(<MemoryRouter><Fixture /></MemoryRouter>);