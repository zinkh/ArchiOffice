import '../../src/index.css';
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { i18nReady } from '../../src/i18n';
import { UserProvider } from '../../src/UserContext';
import Invoices from '../../src/pages/Invoices';
import Specifications from '../../src/pages/Specifications';
import { CommercialStats } from '../../src/components/TenderAnalysis';
import { MobileAccordionTable } from '../../src/components/MobileAccordionTable';
import type { Tender } from '../../src/types';

function AccordionFixture() {
  const [count, setCount] = useState(0);
  return <>
    <MobileAccordionTable data={[{ id: 'synthetic', name: 'Ligne fictive' }]} keyField="id"
      columns={[{ label: 'Nom', primary: true, render: row => row.name }, { label: 'Détail', render: () => 'Détail fictif' }]}
      actions={() => <button type="button" onClick={() => setCount(c => c + 1)}>Action fictive</button>} />
    <output>{count}</output>
  </>;
}

const rows = [
  { id: 'ao-demo', title: 'Consultation synthétique', submission_deadline: '2026-01-15', status: 'Won',
    client: 'Maître d’ouvrage fictif ' + 'TrèsLongNomSynthétique'.repeat(8), honoraires_retenus_montant: 1000 },
] as Tender[];

const screen = new URLSearchParams(location.search).get('screen');
const entry = screen === 'invoices' ? '/invoices' : '/specifications';

i18nReady.then(() => {
  document.documentElement.classList.toggle('dark', localStorage.getItem('vite-ui-theme') === 'dark');
  createRoot(document.getElementById('root')!).render(
    <main className="min-w-0 p-4 md:ml-[224px]" style={{ minHeight: '100vh' }}>
      {screen === 'stats' ? <CommercialStats rows={rows} /> : screen === 'accordion' ? <AccordionFixture /> :
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/invoices" element={<UserProvider><Invoices /></UserProvider>} />
            <Route path="/specifications/:specId?" element={<Specifications />} />
          </Routes>
        </MemoryRouter>}
    </main>,
  );
});
