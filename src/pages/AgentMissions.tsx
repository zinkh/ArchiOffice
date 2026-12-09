// Propositions des agents : l'écran où l'on valide ou rejette ce que les agents proposent.
// Jusqu'ici la carte n'était montée que dans les Réglages, donc introuvable pour la personne concernée.
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AgentMissionsCard } from '../components/AgentMissionsCard';

export default function AgentMissions() {
  const { t } = useTranslation();
  const [params] = useSearchParams();
  const missionId = params.get('mission') || undefined;

  return (
    <div className="space-y-5 max-w-6xl">
      <div className="pb-4" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
        <h1 className="text-xl font-bold" style={{ color: 'var(--tblr-text)' }}>{t('agent_pending_page_title')}</h1>
        <p className="text-[0.75rem] mt-0.5" style={{ color: 'var(--tblr-muted)' }}>{t('agent_pending_banner_hint')}</p>
      </div>
      {/* `key` : un nouveau lien ?mission=… depuis un toast rouvre la bonne mission sans recharger la page. */}
      <AgentMissionsCard key={missionId || 'all'} initialMissionId={missionId} />
    </div>
  );
}
