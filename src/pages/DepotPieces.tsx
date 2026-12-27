// Page publique /pieces/:token : une société dépose ses pièces administratives
// avec son lien personnel, sans compte. Sobre et lisible sur téléphone.
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { IconAlertTriangle, IconCheck, IconLoader2, IconTrash, IconUpload } from '@tabler/icons-react';
import { formaterJour, type StatutPiece } from '../lib/piecesTiers';

interface Contexte {
  societe: string;
  cabinet: { nom: string | null; logo: string | null; adresse: string | null; email: string | null; telephone: string | null };
  instructions: string | null;
  pieces: Array<{ type: string; label: string; description: string; requise: boolean; statut: StatutPiece; expire_le: string | null; commentaire: string | null }>;
  documents: Array<{ id: string; type: string; nom: string; statut: string; recu_le: string; peut_retirer: boolean }>;
  accept: string;
  formats: string;
}

const ETAT: Record<StatutPiece, string> = {
  manquante: 'À fournir', a_verifier: 'Reçue, en cours de vérification', valide: 'À jour',
  expire_bientot: 'À renouveler', expiree: 'Périmée', refusee: 'Refusée',
};

const appelPublic = (url: string, init?: RequestInit) => ((window as any)._originalFetch || window.fetch)(url, init);

async function lireReponse(res: Response): Promise<any> {
  const corps = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(corps?.error || 'Une erreur est survenue.');
  return corps;
}

export default function DepotPieces() {
  const { token = '' } = useParams<{ token: string }>();
  const base = `/api/public/pieces/${encodeURIComponent(token)}`;
  const [ctx, setCtx] = useState<Contexte | null>(null);
  const [fermeture, setFermeture] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [succes, setSucces] = useState<string | null>(null);
  const [envoi, setEnvoi] = useState<string | null>(null);

  const charger = useCallback(async () => {
    try {
      setCtx(await lireReponse(await appelPublic(base)));
      setFermeture(null);
    } catch (e: any) {
      setFermeture(e?.message || 'Ce lien est indisponible.');
    }
  }, [base]);
  useEffect(() => { void charger(); }, [charger]);
  useEffect(() => { document.title = 'Dépôt des pièces administratives'; }, []);

  if (fermeture) {
    return (
      <main className="min-h-dvh flex items-center justify-center p-6" style={{ background: 'var(--tblr-bg)', color: 'var(--tblr-text)' }}>
        <div className="max-w-md text-center space-y-2">
          <IconAlertTriangle size={28} className="mx-auto" aria-hidden />
          <h1 className="text-lg font-bold">Espace de dépôt indisponible</h1>
          <p className="text-sm" role="alert" style={{ color: 'var(--tblr-muted)' }}>{fermeture}</p>
        </div>
      </main>
    );
  }
  if (!ctx) {
    return <main className="min-h-dvh flex items-center justify-center" style={{ color: 'var(--tblr-muted)' }}><IconLoader2 className="animate-spin" aria-label="Chargement" /></main>;
  }

  async function deposer(type: string, form: HTMLFormElement) {
    const donnees = new FormData(form);
    donnees.set('doc_type', type);
    setErreur(null);
    setSucces(null);
    setEnvoi(type);
    try {
      await lireReponse(await appelPublic(`${base}/fichiers`, { method: 'POST', body: donnees }));
      form.reset();
      setSucces('Vos documents ont bien été enregistrés.');
      await charger();
    } catch (e: any) {
      setErreur(e?.message || "L'envoi a échoué.");
    } finally {
      setEnvoi(null);
    }
  }

  async function retirer(id: string) {
    setErreur(null);
    try {
      await lireReponse(await appelPublic(`${base}/documents/${id}`, { method: 'DELETE' }));
      await charger();
    } catch (e: any) {
      setErreur(e?.message || 'Le retrait a échoué.');
    }
  }

  const contact = [ctx.cabinet.nom, ctx.cabinet.adresse, ctx.cabinet.telephone, ctx.cabinet.email].filter(Boolean).join(' · ');
  const muted = { color: 'var(--tblr-muted)' };

  return (
    <main className="min-h-dvh pb-16" style={{ background: 'var(--tblr-bg)', color: 'var(--tblr-text)' }}>
      <div className="mx-auto w-full max-w-3xl px-4 sm:px-6 py-6 space-y-5">
        <header className="flex items-center gap-4 pb-4" style={{ borderBottom: '1px solid var(--tblr-border)' }}>
          {ctx.cabinet.logo && <img src={ctx.cabinet.logo} alt="" className="h-12 w-auto max-w-[8rem] object-contain" />}
          <div className="min-w-0">
            <p className="text-xs" style={muted}>{ctx.cabinet.nom || 'Maîtrise d’œuvre'}</p>
            <h1 className="text-xl font-bold">Pièces administratives</h1>
            <p className="text-sm break-words">{ctx.societe}</p>
          </div>
        </header>

        {ctx.instructions && <p className="card p-4 text-sm whitespace-pre-line">{ctx.instructions}</p>}
        <p className="text-sm" style={muted}>Formats acceptés : {ctx.formats}.</p>
        {erreur && <p role="alert" className="card p-3 text-sm font-semibold" style={{ color: 'var(--tblr-danger)' }}>{erreur}</p>}
        {succes && <p role="status" className="card p-3 text-sm flex items-center gap-2"><IconCheck size={16} aria-hidden /> {succes}</p>}

        {ctx.pieces.map(p => {
          const depots = ctx.documents.filter(d => d.type === p.type);
          return (
            <section key={p.type} className="card p-4 space-y-3" aria-label={p.label}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1 basis-60">
                  <h2 className="text-sm font-bold">{p.label}{!p.requise && <span className="font-normal" style={muted}> (facultative)</span>}</h2>
                  <p className="text-xs" style={muted}>{p.description}</p>
                </div>
                <p className="text-xs font-bold">{ETAT[p.statut]}{p.expire_le ? ` (échéance ${formaterJour(p.expire_le)})` : ''}</p>
              </div>
              {p.statut === 'refusee' && p.commentaire && <p className="text-xs">Motif du refus : {p.commentaire}</p>}
              {depots.length > 0 && (
                <ul className="text-xs space-y-1">
                  {depots.map(d => (
                    <li key={d.id} className="flex items-center justify-between gap-2">
                      <span className="break-all">{d.nom} ({formaterJour(d.recu_le.slice(0, 10))})</span>
                      {d.peut_retirer && (
                        <button type="button" className="btn btn-ghost" onClick={() => retirer(d.id)} aria-label={`Retirer ${d.nom}`}>
                          <IconTrash size={14} aria-hidden />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              <Depot accept={ctx.accept} enCours={envoi === p.type} bloque={envoi !== null} onEnvoi={form => deposer(p.type, form)} />
            </section>
          );
        })}

        {contact && <footer className="text-xs text-center pt-4" style={muted}>{contact}</footer>}
      </div>
    </main>
  );
}

function Depot({ accept, enCours, bloque, onEnvoi }: { accept: string; enCours: boolean; bloque: boolean; onEnvoi: (f: HTMLFormElement) => void }) {
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); onEnvoi(e.currentTarget); }}>
      <label className="text-xs space-y-1 basis-full">
        <span>Fichier</span>
        <input type="file" name="files" multiple required accept={accept} className="tblr-input w-full" />
      </label>
      <label className="text-xs space-y-1">
        <span className="block">Date d’émission</span>
        <input type="date" name="date_emission" className="tblr-input" />
      </label>
      <label className="text-xs space-y-1">
        <span className="block">Date d’expiration</span>
        <input type="date" name="date_expiration" className="tblr-input" />
      </label>
      <button type="submit" className="btn btn-primary" disabled={bloque}>
        {enCours ? <IconLoader2 size={16} className="animate-spin" /> : <IconUpload size={16} />} Envoyer
      </button>
    </form>
  );
}
