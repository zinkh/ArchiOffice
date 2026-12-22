import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { ContactsView } from '../../src/pages/Contacts';
import { i18nReady } from '../../src/i18n';
import '../../src/index.css';

const canMerge = new URLSearchParams(location.search).get('merge') === '1';
await i18nReady;
document.documentElement.classList.toggle('dark', localStorage.getItem('vite-ui-theme') === 'dark');
createRoot(document.getElementById('root')!).render(
  <MemoryRouter initialEntries={['/contacts?vue=table']}>
    <main className="p-4 min-w-0"><ContactsView canMerge={canMerge} /></main>
  </MemoryRouter>,
);
