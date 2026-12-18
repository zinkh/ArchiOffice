import { useCallback, useEffect, useState } from 'react';
import { IconRefresh } from '@tabler/icons-react';
import { MOTIF_MIN, motifValide } from '../../lib/actRegularite';
import { prochainIndice } from '../../lib/actRaoIndices';
import {
  comparerIndicesRao, diffuserIndiceRao, lireIndicesRao, type ComparaisonIndices, type IndiceRao,
} from '../../lib/actRaoIndicesApi';
import { useConfirmDialog } from '../ui/ConfirmDialog';

interface Props { projectId: string }

const TRAVAIL = 'travail';
const dateFr = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });

/**
 * Indices du RAO (ACT, F5). Le RAO de travail est UN SEUL et se modifie en place ; un indice (A, B, C...) n'existe qu'à la
 * diffusion, qui fige le récapitulatif avec un motif écrit. La comparaison de deux indices est en lecture seule.
 * Rien n'est écrit tant que la lecture n'a pas réussi.
 */
export default function RaoIndicesPanel({ projectId }: Props) {
  const { confirm, dialog: confirmDialog } = useConfirmDialog();
  const [indices, setIndices] = useState<IndiceRao[] | null>(null);
  const [erreurLecture, setErreurLecture] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);
  const [motif, setMotif] = useState('');
  const [de, setDe] = useState('');
  const [vers, setVers] = useState(TRAVAIL);
  const [comparaison, setComparaison] = useState<ComparaisonIndices | null>(null);

  const charger = useCallback(async () => {
    setErreurLecture(null);
    try {
      setIndices(await lireIndicesRao(projectId));
    } catch (e: any) {
      setIndices(null);
      setErreurLecture(e?.message || 'Lecture des indices du RAO impossible.');
    }
  }, [projectId]);

  useEffect(() => { void charger(); }, [charger]);

  const suivant = indices ? prochainIndice(indices.map(i => i.indice)) : null;

  const diffuser = async () => {
    if (!suivant) return;
    if (!motifValide(motif)) { setErreur(`Un motif écrit d'au moins ${MOTIF_MIN} caractères est exigé.`); return; }
    const ok = await confirm({
      title: `Diffuser l'indice ${suivant} du RAO ? Le récapitulatif actuel sera figé et ne pourra plus être modifié.`,
      confirmLabel: `Diffuser l'indice ${suivant}`, cancelLabel: 'Annuler',
    });
    if (!ok) return;
    setEnCours(true);
    setErreur(null);
    try {
      const cree = await diffuserIndiceRao(projectId, motif.trim());
      setIndices(prev => [...(prev ?? []), cree]);
      setMotif('');
      setComparaison(null);
    } catch (e: any) {
      setErreur(e?.message || "Diffusion impossible : aucun indice n'a été créé.");
    } finally {
      setEnCours(false);
    }
  };

  const comparer = async () => {
    const depart = de || indices?.[indices.length - 1]?.indice;
    if (!depart) return;
    setEnCours(true);
    setErreur(null);
    try {
      setComparaison(await comparerIndicesRao(projectId, depart, vers));
    } catch (e: any) {
      setComparaison(null);
      setErreur(e?.message || 'Comparaison impossible.');
    } finally {
      setEnCours(false);
    }
  };

  if (erreurLecture) {
    return (
      <div role="alert" className="card p-4 text-sm">
        <p className="font-bold">Indices du RAO indisponibles</p>
        <p className="text-[var(--tblr-muted)]">{erreurLecture} Aucun indice ne peut être diffusé tant que la lecture n'a pas réussi.</p>
        <button type="button" onClick={() => void charger()} className="btn btn-sm mt-2"><IconRefresh size={14} aria-hidden /> Réessayer</button>
      </div>
    );
  }
  if (!indices) return <div className="card p-4 text-sm text-[var(--tblr-muted)]">Lecture des indices du RAO…</div>;

  const options = [...indices.map(i => ({ valeur: i.indice, libelle: `Indice ${i.indice}` })), { valeur: TRAVAIL, libelle: 'RAO de travail' }];

  return (
    <div className="card p-4 space-y-4 text-sm">
      {confirmDialog}
      <div>
        <p className="font-bold">Indices du RAO</p>
        <p className="text-[0.6875rem] text-[var(--tblr-muted)]">
          Le RAO de travail est unique et se modifie en place. Un indice n'est créé qu'à la diffusion : il fige le récapitulatif
          et ne se modifie plus.
        </p>
      </div>

      {indices.length > 0 ? (
        <ul className="space-y-1">
          {indices.map(i => (
            <li key={i.id} className="flex flex-wrap items-baseline gap-2 text-xs">
              <span className="font-bold">Indice {i.indice}</span>
              <span className="text-[var(--tblr-muted)]">diffusé le {dateFr(i.diffuse_le)} par {i.diffuse_par} : {i.motif}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-[var(--tblr-muted)]">Aucun indice diffusé : le RAO de travail n'a pas encore été figé.</p>
      )}

      <fieldset className="space-y-2">
        <legend className="text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">Diffuser un nouvel indice</legend>
        {suivant ? (
          <>
            <textarea className="tblr-input w-full" rows={2} value={motif} onChange={e => setMotif(e.target.value)}
              aria-label="Motif de la diffusion" placeholder="Motif de la diffusion (repris dans l'historique des indices)" />
            <button type="button" disabled={enCours} onClick={() => void diffuser()} className="btn btn-primary btn-sm">
              Diffuser l'indice {suivant}
            </button>
          </>
        ) : (
          <p className="text-xs text-[var(--tblr-muted)]">Les 26 indices sont diffusés.</p>
        )}
      </fieldset>

      {indices.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">Comparer (lecture seule)</legend>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select className="tblr-input" aria-label="Indice de départ" value={de || indices[indices.length - 1].indice} onChange={e => setDe(e.target.value)}>
              {indices.map(i => <option key={i.id} value={i.indice}>Indice {i.indice}</option>)}
            </select>
            <span>et</span>
            <select className="tblr-input" aria-label="Indice d'arrivée" value={vers} onChange={e => setVers(e.target.value)}>
              {options.map(o => <option key={o.valeur} value={o.valeur}>{o.libelle}</option>)}
            </select>
            <button type="button" disabled={enCours} onClick={() => void comparer()} className="btn btn-sm">Comparer</button>
          </div>
        </fieldset>
      )}

      {erreur && <div role="alert" className="text-red-700 text-xs">{erreur}</div>}

      {comparaison && (
        comparaison.identique ? (
          <p className="text-xs">Aucune différence entre l'indice {comparaison.de} et {comparaison.vers === TRAVAIL ? 'le RAO de travail' : `l'indice ${comparaison.vers}`}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-[var(--tblr-muted)]">
                  <th className="py-1 pr-3">Lot</th><th className="py-1 pr-3">Entreprise</th><th className="py-1 pr-3">Point</th>
                  <th className="py-1 pr-3">Indice {comparaison.de}</th>
                  <th className="py-1">{comparaison.vers === TRAVAIL ? 'RAO de travail' : `Indice ${comparaison.vers}`}</th>
                </tr>
              </thead>
              <tbody>
                {comparaison.changements.map((c, k) => (
                  <tr key={k} className="border-t border-[var(--tblr-border)] align-top">
                    <td className="py-1 pr-3">{c.lot ?? 'Total'}</td>
                    <td className="py-1 pr-3">{c.entreprise ?? ''}</td>
                    <td className="py-1 pr-3">{c.champ}</td>
                    <td className="py-1 pr-3">{c.avant}</td>
                    <td className="py-1 font-bold">{c.apres}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </div>
  );
}
