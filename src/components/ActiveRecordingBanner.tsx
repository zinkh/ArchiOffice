import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IconMicrophone, IconPlayerStop } from '@tabler/icons-react';
import { useUser } from '../UserContext';
import { stopRecording, useActiveRecording } from '../lib/activeRecording';

// Rappelle qu'un enregistrement de réunion continue quand on a quitté son écran, avec retour et arrêt.
export default function ActiveRecordingBanner() {
  const active = useActiveRecording();
  const { currentUser, activeTenantId } = useUser();
  const navigate = useNavigate();
  const [now, setNow] = useState(Date.now());

  // Un autre compte ou un autre cabinet ne doit jamais hériter du micro ouvert par le précédent.
  useEffect(() => {
    if (!active) return;
    try {
      const [userId, tenantId] = JSON.parse(active.key) as [string, string | null];
      if (userId !== currentUser?.id || tenantId !== activeTenantId) stopRecording();
    } catch { stopRecording(); }
  }, [active?.key, currentUser?.id, activeTenantId]);

  useEffect(() => {
    if (active?.phase !== 'recording') return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active?.phase]);

  if (!active || active.attached) return null;
  const seconds = Math.max(0, Math.floor((now - active.startedAt) / 1000));
  return (
    <div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 sm:px-6 py-1.5 text-sm border-b" style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface)' }}>
      <IconMicrophone size={16} />
      <span className="font-medium">● Enregistrement en cours · {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}</span>
      <button type="button" className="underline" onClick={() => navigate(active.href)}>Retourner à la réunion</button>
      <button type="button" className="inline-flex items-center gap-1 underline" onClick={stopRecording}><IconPlayerStop size={14} /> Arrêter</button>
      {active.error && <span role="alert" className="text-red-600">{active.error}</span>}
    </div>
  );
}
