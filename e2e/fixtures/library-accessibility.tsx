import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import Specifications from '../../src/pages/Specifications';
import { i18nReady } from '../../src/i18n';
import '../../src/index.css';

await i18nReady;
document.documentElement.classList.toggle('dark', localStorage.getItem('vite-ui-theme') === 'dark');
createRoot(document.getElementById('root')!).render(
  <MemoryRouter initialEntries={['/specifications']}>
    <div className="flex min-w-0">
      <aside aria-hidden="true" className="hidden lg:block shrink-0 w-56" />
      <main className="flex-1 min-w-0 p-4">
        <Routes>
          <Route path="/specifications/:specId?" element={<Specifications />} />
        </Routes>
      </main>
    </div>
  </MemoryRouter>,
);