import { useState } from 'react';
import { IconSparkles } from '@tabler/icons-react';
import { OBSERVATIONS_MAX, type DemandeAppreciation } from '../../lib/actAppreciation';
import { proposerAppreciation } from '../../lib/actAppreciationApi';

interface Props {
  projectId: string;
  /** Demande sans les observations, que la personne saisit ici. */
  demande: Omit<DemandeAppreciation, 'observations'>;
  /** Texte déjà présent dans l'analyse technique : la proposition s'y AJOUTE, elle ne le remplace pas. */
  onInsert: (texte: string) => void;
}

const CHAMP = 'tblr-input w-full text-sm';

/**
 * Rédaction assistée d'une appréciation (F6). Le modèle ne reçoit que les notes et les observations saisies ici ;
 * sa réponse est une PROPOSITION relue et modifiable, qui n'entre dans l'offre que sur « Insérer ».
 */
export default function AppreciationAssistant({ projectId, demande, onInsert }: Props) {
  const [observations, setObservations] = useState('');
  const [proposition, setProposition] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const proposer = async () => {
    setEnCours(true);
    setErreur(null);
    try {
      const r = await proposerAppreciation(projectId, { ...demande, observations });
      setProposition(r.proposition);
    } catch (e: any) {
      setProposition(null);
      setErreur(e?.message || 'Rédaction impossible.');
    } finally {
      setEnCours(false);
    }
  };

  const inserer = () => {
    if (!proposition?.trim()) return;
    onInsert(proposition.trim());
    setProposition(null);
    setObservations('');
  };

  return (
    <div className="space-y-2 border-t border-[var(--tblr-border)] pt-3">
      <label htmlFor={`obs-${demande.critere.nom}-${demande.entreprise}`} className="block text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">
        Observations sur le mémoire ({demande.critere.nom})
      </label>
      <textarea id={`obs-${demande.critere.nom}-${demande.entreprise}`} rows={3} maxLength={OBSERVATIONS_MAX} className={CHAMP}
        value={observations} onChange={e => setObservations(e.target.value)}
        placeholder="Faits relevés dans le mémoire : la rédaction ne repose que sur ce texte et sur les notes." />
      <button type="button" className="btn btn-sm" disabled={enCours || !observations.trim()} onClick={() => void proposer()}>
        <IconSparkles size={14} aria-hidden /> {enCours ? 'Rédaction en cours…' : 'Proposer une rédaction'}
      </button>
      {erreur && <p role="alert" className="text-xs text-red-700">{erreur}</p>}
      {proposition !== null && (
        <div className="card p-3 space-y-2">
          <p className="text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">Proposition générée par IA, à relire avant insertion</p>
          <textarea aria-label="Proposition de l'IA, modifiable" rows={5} className={CHAMP} value={proposition} onChange={e => setProposition(e.target.value)} />
          <div className="flex gap-2">
            <button type="button" className="btn btn-primary btn-sm" disabled={!proposition.trim()} onClick={inserer}>Insérer dans l'analyse technique</button>
            <button type="button" className="btn btn-sm" onClick={() => setProposition(null)}>Ignorer</button>
          </div>
        </div>
      )}
    </div>
  );
}
