import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { i18nReady } from '../../src/i18n';
import Tenders from '../../src/pages/Tenders';
import '../../src/index.css';

const params = new URLSearchParams(location.search);
document.documentElement.classList.toggle('dark', params.has('dark'));

i18nReady.then(() => createRoot(document.getElementById('root')!).render(
  <MemoryRouter initialEntries={['/tenders']}>
    <main className="p-4 md:p-8">
      <Routes><Route path="/tenders" element={<Tenders />} /></Routes>
    </main>
  </MemoryRouter>,
));
