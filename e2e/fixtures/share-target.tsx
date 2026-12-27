// Écran de réception d'un partage Android et panneau des agents, dans leur vrai assemblage (historique du navigateur).
import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import '../../src/index.css';
import { i18nReady } from '../../src/i18n';
import { UserProvider } from '../../src/UserContext';
import { AgentChatProvider } from '@zinkh/archioffice-agents/client';
import ShareTarget from '../../src/pages/ShareTarget';

const Screen = ({ name }: { name: string }) => <h1 className="p-6 text-xl font-semibold">{name}</h1>;

i18nReady.then(() => createRoot(document.getElementById('root')!).render(
  <UserProvider>
    <BrowserRouter>
      <AgentChatProvider>
        <Routes>
          <Route path="/e2e/fixtures/share-target.html" element={<ShareTarget />} />
          <Route path="/documents" element={<Screen name="Documents" />} />
          <Route path="/inspirations" element={<Screen name="Inspirations" />} />
          <Route path="*" element={<Screen name="Accueil" />} />
        </Routes>
      </AgentChatProvider>
    </BrowserRouter>
  </UserProvider>,
));
