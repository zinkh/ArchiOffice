import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import Ged from '../../src/pages/Ged';
import { UserProvider } from '../../src/UserContext';
import { i18nReady } from '../../src/i18n';
import '../../src/index.css';

document.documentElement.classList.toggle('dark', new URLSearchParams(location.search).has('dark'));
await i18nReady;
createRoot(document.getElementById('root')!).render(
  <MemoryRouter initialEntries={['/documents']}>
    <main className="p-4 min-w-0"><UserProvider><Ged /></UserProvider></main>
  </MemoryRouter>,
);
