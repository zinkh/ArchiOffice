import { useState } from 'react';
import { IconAlertTriangle, IconShieldCheck } from '@tabler/icons-react';
import {
  LIBELLES_IRREGULARITE, MOTIF_MIN, irregularitesActives, leverIrregularite, motifValide,
  type CodeIrregularite, type OffreRegulable,
} from '../../lib/actRegularite';
import { journaliserDecision } from '../../lib/actJournalApi';

interface Props {
  projectId: string;
  lotId: string;
  entrepriseId: string;
  entrepriseNom: string;
  offre: OffreRegulable & { id?: string };
  /** Reçoit l'offre mise à jour (signalement levé, `conforme` resynchronisé) : l'écran l'enregistre. */
  onChange: (offre: OffreRegulable) => void;
}

/**
 * Signalements d'irrégularité d'une offre (non titulaire, hors secteur, pièce tardive, offre incomplète...).
 * Lever un signalement exige un motif écrit : la décision est JOURNALISÉE d'abord (le serveur pose l'auteur et la
 * date), puis appliquée à l'offre. Si le journal échoue, rien n'est levé.
 */
export default function OffreRegularite({ projectId, lotId, entrepriseId, entrepriseNom, offre, onChange }: Props) {
  const [ouvert, setOuvert] = useState<CodeIrregularite | null>(null);
  const [motif, setMotif] = useState('');
  const [enCours, setEnCours] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const actives = irregularitesActives(offre);
  const levees = (offre.irregularites ?? []).filter(i => i.levee);
  if (!actives.length && !levees.length) return null;

  const lever = async (code: CodeIrregularite) => {
    if (!motifValide(motif)) { setErreur(`Un motif écrit d'au moins ${MOTIF_MIN} caractères est exigé.`); return; }
    setEnCours(true);
    setErreur(null);
    try {
      const entree = await journaliserDecision(projectId, {
        type: 'irregularite_levee', lot_id: lotId, entreprise_id: entrepriseId, offre_id: offre.id,
        objet: `${LIBELLES_IRREGULARITE[code]} : ${entrepriseNom}`, motif: motif.trim(),
        avant: { code, motif: actives.find(i => i.code === code)?.motif },
      });
      onChange(leverIrregularite(offre, code, { motif: motif.trim(), par: entree.auteur_nom, le: entree.created_at }));
      setOuvert(null);
      setMotif('');
    } catch (e: any) {
      setErreur(e?.message || 'Décision non enregistrée : le signalement reste actif.');
    } finally {
      setEnCours(false);
    }
  };

  return (
    <div className="mt-1.5 space-y-1.5 text-xs">
      {actives.map(i => (
        <div key={i.code} className="rounded border border-red-300 p-2">
          <div className="flex items-start gap-1.5 font-bold text-red-700">
            <IconAlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
            <span>{LIBELLES_IRREGULARITE[i.code]}</span>
          </div>
          <div className="text-[var(--tblr-muted)]">{i.motif}</div>
          {ouvert === i.code ? (
            <div className="mt-1.5 space-y-1.5">
              <textarea
                className="w-full rounded border border-[var(--tblr-border)] bg-white px-2 py-1.5 text-xs dark:bg-zinc-900"
                rows={2} value={motif} onChange={e => setMotif(e.target.value)}
                aria-label={`Motif de la levée, ${entrepriseNom}`}
                placeholder="Motif écrit de la levée (repris au rapport d'analyse)" />
              {erreur && <div role="alert" className="text-red-700">{erreur}</div>}
              <div className="flex gap-1.5">
                <button type="button" disabled={enCours} onClick={() => lever(i.code)} className="btn btn-primary btn-sm">Lever le signalement</button>
                <button type="button" disabled={enCours} onClick={() => { setOuvert(null); setMotif(''); setErreur(null); }} className="btn btn-sm">Annuler</button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => { setOuvert(i.code); setErreur(null); }} className="mt-1 font-bold underline">
              Lever avec un motif écrit
            </button>
          )}
        </div>
      ))}
      {levees.map(i => (
        <div key={`${i.code}-levee`} className="flex items-start gap-1.5 text-[var(--tblr-muted)]">
          <IconShieldCheck size={14} className="mt-0.5 shrink-0" aria-hidden />
          <span>
            {LIBELLES_IRREGULARITE[i.code]} levée par {i.levee!.par} le {new Date(i.levee!.le).toLocaleDateString('fr-FR')} : {i.levee!.motif}
          </span>
        </div>
      ))}
    </div>
  );
}
