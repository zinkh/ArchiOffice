import '../../src/index.css';
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { i18nReady } from '../../src/i18n';
import TeamTabs, { type TeamTab } from '../../src/components/team/TeamTabs';
import { NewConversationModal } from '../../src/pages/Messages';

const members = [
  { id: 'alice-demo', name: 'Alice Fictive' },
  { id: 'bob-demo', name: 'Bob Fictif' },
];

function Fixture() {
  const [tab, onTab] = useState<TeamTab>('team');
  const [show, setShow] = useState(false);
  const admin = new URLSearchParams(location.search).has('admin');
  return <main className="min-w-0 p-4">
    <TeamTabs tab={tab} onTab={onTab} pendingLeave={2} canSeeStagiaires={admin} />
    <button type="button" onClick={() => setShow(true)}>Ouvrir une conversation fictive</button>
    <button type="button">Action extérieure</button>
    {show && <NewConversationModal teamMembers={members} onClose={() => setShow(false)} onCreated={() => setShow(false)} />}
  </main>;
}

i18nReady.then(() => {
  document.documentElement.classList.toggle('dark', localStorage.getItem('vite-ui-theme') === 'dark');
  createRoot(document.getElementById('root')!).render(<Fixture />);
});
