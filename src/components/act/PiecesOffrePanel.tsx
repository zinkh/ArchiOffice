import { useState } from 'react';
import { IconClock, IconTrash } from '@tabler/icons-react';
import {
  LIBELLES_PIECE_OFFRE, TYPES_PIECE_OFFRE, controlerPiece, decider, instantParis,
  type LimiteRemise, type PieceOffre, type TypePieceOffre,
} from '../../lib/actDateLimite';
import { MOTIF_MIN, motifValide } from '../../lib/actRegularite';
import { journaliserDecision } from '../../lib/actJournalApi';

interface Props {
  projectId: string;
  lotId: string;
  entrepriseId: string;
  entrepriseNom: string;
  pieces: PieceOffre[];
  limite: LimiteRemise;
  /** Reçoit la liste de pièces mise à jour ; l'écran l'enregistre avec la consultation. */
  onChange: (pieces: PieceOffre[]) => void;
}

const ETATS: Record<string, string> = {
  dans_les_delais: 'Dans les délais', tardive: 'Hors délai', a_verifier: 'À vérifier', sans_date: 'Sans date', sans_limite: 'Pas de date limite',
};

/**
 * Pièces d'une offre avec leur horodatage (dépôt, signature) et contrôle de la date limite de remise.
 * Une pièce tardive reste bloquée tant qu'une décision motivée n'est pas prise ; la décision est journalisée d'abord
 * (le serveur pose l'auteur et la date) et reprise au rapport d'analyse.
 */
export default function PiecesOffrePanel({ projectId, lotId, entrepriseId, entrepriseNom, pieces, limite, onChange }: Props) {
  const [ouvert, setOuvert] = useState(false);
  const [type, setType] = useState<TypePieceOffre>('acte_engagement');
  const [libelle, setLibelle] = useState('');
  const [jour, setJour] = useState('');
  const [heure, setHeure] = useState('');
  const [signe, setSigne] = useState('');
  const [decisionSur, setDecisionSur] = useState<string | null>(null);
  const [motif, setMotif] = useState('');
  const [occupe, setOccupe] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);

  const tardives = pieces.filter(p => controlerPiece(p, limite).etat === 'tardive' && p.decision_tardive?.decision !== 'acceptee').length;

  const ajouter = () => {
    // Sans heure, la date seule est gardée telle quelle : le contrôle ne conclut pas à tort un retard le jour dit.
    const depose = jour ? (heure ? instantParis(jour, heure)?.toISOString() ?? jour : jour) : undefined;
    const piece: PieceOffre = {
      id: crypto.randomUUID(), type, libelle: libelle.trim() || undefined, depose_le: depose, signe_le: signe || undefined, source_depot: 'saisie',
    };
    onChange([...pieces, piece]);
    setLibelle(''); setJour(''); setHeure(''); setSigne('');
  };

  const trancher = async (piece: PieceOffre, decision: 'acceptee' | 'refusee') => {
    if (!motifValide(motif)) { setErreur(`Un motif écrit d'au moins ${MOTIF_MIN} caractères est exigé.`); return; }
    setOccupe(true); setErreur(null);
    try {
      const entree = await journaliserDecision(projectId, {
        type: decision === 'acceptee' ? 'piece_tardive_acceptee' : 'piece_tardive_refusee',
        lot_id: lotId, entreprise_id: entrepriseId, objet: `${LIBELLES_PIECE_OFFRE[piece.type]} hors délai : ${entrepriseNom}`, motif: motif.trim(),
        avant: { depose_le: piece.depose_le, signe_le: piece.signe_le },
      });
      onChange(pieces.map(p => (p.id === piece.id ? decider(p, { decision, motif: motif.trim(), par: entree.auteur_nom, le: entree.created_at }) : p)));
      setDecisionSur(null); setMotif('');
    } catch (e: any) {
      setErreur(e?.message || 'Décision non enregistrée : la pièce reste bloquée.');
    } finally { setOccupe(false); }
  };

  return (
    <div className="mt-1.5 text-xs">
      <button type="button" onClick={() => setOuvert(o => !o)} className="inline-flex items-center gap-1 font-bold underline" aria-expanded={ouvert}>
        <IconClock size={13} aria-hidden /> Pièces et dépôt ({pieces.length}){tardives > 0 && <span className="text-red-700"> · {tardives} hors délai</span>}
      </button>
      {ouvert && (
        <div className="mt-1.5 space-y-2 rounded border border-[var(--tblr-border)] p-2">
          {pieces.map(p => {
            const c = controlerPiece(p, limite);
            const tardive = c.etat === 'tardive';
            return (
              <div key={p.id} className="space-y-1 border-b border-[var(--tblr-border)] pb-2 last:border-0">
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="font-bold">{LIBELLES_PIECE_OFFRE[p.type]}{p.libelle ? ` (${p.libelle})` : ''}</span>
                  <span className={tardive ? 'font-bold text-red-700' : 'text-[var(--tblr-muted)]'}>{ETATS[c.etat]}</span>
                  <button type="button" className="btn btn-sm" aria-label="Retirer la pièce" onClick={() => onChange(pieces.filter(x => x.id !== p.id))}><IconTrash size={12} aria-hidden /></button>
                </div>
                <div className="text-[var(--tblr-muted)]">{c.message}</div>
                {p.decision_tardive && (
                  <div>Décision : {p.decision_tardive.decision === 'acceptee' ? 'acceptée' : 'refusée'} par {p.decision_tardive.par} le {new Date(p.decision_tardive.le).toLocaleDateString('fr-FR')} : {p.decision_tardive.motif}</div>
                )}
                {tardive && p.decision_tardive?.decision !== 'acceptee' && (decisionSur === p.id ? (
                  <div className="space-y-1.5">
                    <textarea className="w-full rounded border border-[var(--tblr-border)] px-2 py-1.5 text-xs" rows={2} value={motif} onChange={e => setMotif(e.target.value)}
                      aria-label="Motif de la décision" placeholder="Motif écrit (repris au rapport d'analyse)" />
                    {erreur && <div role="alert" className="text-red-700">{erreur}</div>}
                    <div className="flex gap-1.5">
                      <button type="button" disabled={occupe} className="btn btn-primary btn-sm" onClick={() => trancher(p, 'acceptee')}>Accepter la pièce</button>
                      <button type="button" disabled={occupe} className="btn btn-sm" onClick={() => trancher(p, 'refusee')}>Maintenir le refus</button>
                      <button type="button" disabled={occupe} className="btn btn-sm" onClick={() => { setDecisionSur(null); setMotif(''); setErreur(null); }}>Annuler</button>
                    </div>
                  </div>
                ) : (
                  <button type="button" className="font-bold underline" onClick={() => { setDecisionSur(p.id); setErreur(null); }}>Décider avec un motif écrit</button>
                ))}
              </div>
            );
          })}
          <div className="grid gap-1.5 sm:grid-cols-2">
            <select className="tblr-input" aria-label="Type de pièce" value={type} onChange={e => setType(e.target.value as TypePieceOffre)}>
              {TYPES_PIECE_OFFRE.map(t => <option key={t} value={t}>{LIBELLES_PIECE_OFFRE[t]}</option>)}
            </select>
            <input className="tblr-input" aria-label="Intitulé de la pièce" placeholder="Intitulé (facultatif)" value={libelle} onChange={e => setLibelle(e.target.value)} />
            <input type="date" className="tblr-input" aria-label="Date de dépôt" value={jour} onChange={e => setJour(e.target.value)} />
            <input type="time" className="tblr-input" aria-label="Heure de dépôt (heure de Paris)" value={heure} onChange={e => setHeure(e.target.value)} />
            <input type="date" className="tblr-input" aria-label="Date de signature" value={signe} onChange={e => setSigne(e.target.value)} />
            <button type="button" className="btn btn-sm" onClick={ajouter}>Ajouter la pièce</button>
          </div>
        </div>
      )}
    </div>
  );
}
