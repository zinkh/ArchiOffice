// Page de chat, panneau flottant et annonces des agents, dans leur vrai assemblage.
import React from 'react';
import { createRoot } from 'react-dom/client';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import '../../src/index.css';
import { i18nReady } from '../../src/i18n';
import { AgentChatProvider, AgentChatPage } from '@zinkh/archioffice-agents/client';
import AgentPendingToasts from '../../src/components/agents/AgentPendingToasts';

function OtherScreen() {
  return <div className="p-6"><h1 className="text-xl font-semibold">Projets</h1><Link to="/agents/sophie/chat">Assistants IA</Link></div>;
}

i18nReady.then(() => createRoot(document.getElementById('root')!).render(
  <MemoryRouter initialEntries={[new URLSearchParams(location.search).get('ecran') ?? '/agents/sophie/chat']}>
    <AgentChatProvider>
      <div className="h-screen">
        <Routes>
          <Route path="/agents/:id/chat" element={<><Link className="sr-only" to="/projects">Changer d'écran</Link><AgentChatPage /></>} />
          <Route path="*" element={<OtherScreen />} />
        </Routes>
      </div>
      <AgentPendingToasts />
    </AgentChatProvider>
  </MemoryRouter>,
));
