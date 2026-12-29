import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { i18nReady } from '../../src/i18n';
import { UserProvider } from '../../src/UserContext';
import { activeFeedCache } from '../../src/lib/feedCache';
import ActivityFeed from '../../src/components/ActivityFeed';
import Notifications from '../../src/pages/Notifications';
import '../../src/index.css';

const params = new URLSearchParams(location.search);
if (params.has('dark')) document.documentElement.classList.add('dark');

// Sans session, l'écran ne lance pas sa lecture : il part du cache partagé, comme après un passage par le tableau de bord.
Promise.all([i18nReady, activeFeedCache.fetch('/api/feed')]).then(() => createRoot(document.getElementById('root')!).render(
  <MemoryRouter><UserProvider><main className="p-4">{params.has('widget') ? <ActivityFeed /> : <Notifications />}</main></UserProvider></MemoryRouter>,
));
