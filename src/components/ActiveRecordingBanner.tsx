import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IconPlayerStop } from '@tabler/icons-react';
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
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  // Une petite pastille dans le coin, pas un bandeau : elle ne pousse rien et reste hors du contenu.
  return (
    <div role="status" className="fixed right-3 bottom-20 md:bottom-3 z-40 inline-flex items-center gap-1.5 rounded border px-2 py-1 text-xs"
      style={{ borderColor: 'var(--tblr-border)', background: 'var(--tblr-surface)', color: 'var(--tblr-muted)' }}>
      <span aria-hidden className="inline-block w-1.5 h-1.5 rounded-full" style={{ background: 'var(--tblr-red, #d63939)' }} />
      <button type="button" className="tabular-nums hover:underline" title="Retourner à la réunion" aria-label={`Enregistrement en cours, ${time}. Retourner à la réunion`} onClick={() => navigate(active.href)}>{time}</button>
      <button type="button" className="inline-flex items-center" title="Arrêter l’enregistrement" aria-label="Arrêter l’enregistrement" onClick={stopRecording}><IconPlayerStop size={14} /></button>
      {active.error && <span role="alert" className="text-red-600">{active.error}</span>}
    </div>
  );
}
