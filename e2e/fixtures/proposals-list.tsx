import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { i18nReady } from '../../src/i18n';
import Proposals from '../../src/pages/Proposals';
import '../../src/index.css';

if (location.search === '?dark') document.documentElement.classList.add('dark');

i18nReady.then(() => createRoot(document.getElementById('root')!).render(
  <MemoryRouter><main className="p-4"><Proposals /></main></MemoryRouter>,
));
