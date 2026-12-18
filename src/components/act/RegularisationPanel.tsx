import { useCallback, useEffect, useMemo, useState } from 'react';
import { IconRefresh } from '@tabler/icons-react';
import { LIBELLES_IRREGULARITE, MOTIF_MIN, motifValide, type CodeIrregularite } from '../../lib/actRegularite';
import {
  LIBELLES_STATUT, LIBELLES_TYPE, classerChangement, estRegularisable, estTerminee, verifierRegularisation,
  type ElementsOffre,
} from '../../lib/actRegularisation';
import {
  demanderRegularisation, faireAvancerRegularisation, lireRegularisations, type DemandeStockee,
} from '../../lib/actRegularisationsApi';

/** Une offre signalée dont l'irrégularité peut se régulariser (calculée par l'écran appelant). */
export interface CandidatRegularisation {
  lotId: string;
  lotLibelle: string;
  entrepriseId: string;
  entrepriseNom: string;
  offreId: string;
  code: CodeIrregularite;
  motif: string;
}

interface Props {
  projectId: string;
  candidats: CandidatRegularisation[];
  /** Noms affichés dans l'historique (les demandes ne portent que des identifiants). */
  nomEntreprise: (id: string | null) => string;
  libelleLot: (id: string | null) => string;
}

const dateFr = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' }) : '';

/**
 * Assistant de régularisation (ACT, F3). Une demande suit : demandée, réponse reçue, acceptée ou refusée.
 * La réponse est classée PAR LE SERVEUR : un simple ajout est une régularisation, tout changement d'un prix déjà remis
 * est une modification de l'offre, qui ne s'accepte pas comme régularisation. Aucune décision n'est prise sans motif écrit.
 * Rien n'est écrit tant que la lecture n'a pas réussi.
 */
export default function RegularisationPanel({ projectId, candidats, nomEntreprise, libelleLot }: Props) {
  const [demandes, setDemandes] = useState<DemandeStockee[] | null>(null);
  const [erreurLecture, setErreurLecture] = useState<string | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [enCours, setEnCours] = useState(false);

  const [choix, setChoix] = useState('');
  const [motif, setMotif] = useState('');
  const [delai, setDelai] = useState('');

  const [ouverte, setOuverte] = useState<{ id: string; mode: 'reponse' | 'decision' } | null>(null);
  const [postes, setPostes] = useState('0');
  const [pieces, setPieces] = useState('');
  const [prixModifies, setPrixModifies] = useState(false);
  const [totalModifie, setTotalModifie] = useState(false);
  const [decisionMotif, setDecisionMotif] = useState('');

  const charger = useCallback(async () => {
    setErreurLecture(null);
    try {
      setDemandes(await lireRegularisations(projectId));
    } catch (e: any) {
      setDemandes(null);
      setErreurLecture(e?.message || 'Lecture des régularisations impossible.');
    }
  }, [projectId]);

  useEffect(() => { void charger(); }, [charger]);

  const candidatsOuverts = useMemo(
    () => candidats.filter(c => estRegularisable(c.code)),
    [candidats],
  );
  const candidat = candidatsOuverts.find(c => `${c.offreId}|${c.code}` === choix) ?? null;

  const executer = async (action: () => Promise<DemandeStockee>) => {
    setEnCours(true);
    setErreur(null);
    try {
      const maj = await action();
      setDemandes(prev => [maj, ...(prev ?? []).filter(d => d.id !== maj.id)].sort((a, b) => b.demandee_le.localeCompare(a.demandee_le)));
      return true;
    } catch (e: any) {
      setErreur(e?.message || 'Opération non enregistrée.');
      return false;
    } finally {
      setEnCours(false);
    }
  };

  const demander = async () => {
    if (!candidat) { setErreur('Choisissez l\'offre concernée.'); return; }
    if (!motifValide(motif)) { setErreur(`Un motif écrit d'au moins ${MOTIF_MIN} caractères est exigé.`); return; }
    const ok = await executer(() => demanderRegularisation(projectId, {
      lot_id: candidat.lotId, entreprise_id: candidat.entrepriseId, offre_id: candidat.offreId,
      signalement_code: candidat.code, objet: `${LIBELLES_IRREGULARITE[candidat.code]} : ${candidat.entrepriseNom}`,
      motif: motif.trim(), delai_le: delai ? new Date(`${delai}T23:59:00`).toISOString() : undefined,
    }));
    if (ok) { setChoix(''); setMotif(''); setDelai(''); }
  };

  /** Ce que l'entreprise a remis, déclaré par l'architecte : reconstitué en éléments comparables pour le serveur. */
  const elementsDeclares = (): { avant: ElementsOffre; apres: ElementsOffre } => {
    const n = Math.max(0, Math.floor(Number(postes) || 0));
    const avant: ElementsOffre = { prix: { existant: 1 }, pieces: [] };
    const apres: ElementsOffre = { prix: { existant: prixModifies ? 2 : 1 }, pieces: [] };
    for (let i = 0; i < n; i += 1) apres.prix![`ajoute_${i + 1}`] = 1;
    apres.pieces = pieces.split('\n').map(p => p.trim()).filter(Boolean);
    if (totalModifie) { avant.montant_base = 1; apres.montant_base = 2; }
    return { avant, apres };
  };

  const apercu = useMemo(() => {
    const { avant, apres } = elementsDeclares();
    return classerChangement(avant, apres);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postes, pieces, prixModifies, totalModifie]);

  const fermer = () => {
    setOuverte(null); setDecisionMotif(''); setPostes('0'); setPieces(''); setPrixModifies(false); setTotalModifie(false); setErreur(null);
  };

  const enregistrerReponse = async (d: DemandeStockee) => {
    const { avant, apres } = elementsDeclares();
    if (await executer(() => faireAvancerRegularisation(projectId, d.id, { statut: 'recue', avant, apres }))) fermer();
  };

  const decider = async (d: DemandeStockee, statut: 'acceptee' | 'refusee') => {
    if (!motifValide(decisionMotif)) { setErreur(`Un motif écrit d'au moins ${MOTIF_MIN} caractères est exigé.`); return; }
    if (await executer(() => faireAvancerRegularisation(projectId, d.id, { statut, decision_motif: decisionMotif.trim() }))) fermer();
  };

  if (erreurLecture) {
    return (
      <div role="alert" className="card p-4 text-sm">
        <p className="font-bold">Régularisations indisponibles</p>
        <p className="text-[var(--tblr-muted)]">{erreurLecture} Aucune demande ne peut être créée ni modifiée tant que la lecture n'a pas réussi.</p>
        <button type="button" onClick={() => void charger()} className="btn btn-sm mt-2"><IconRefresh size={14} aria-hidden /> Réessayer</button>
      </div>
    );
  }
  if (!demandes) return <div className="card p-4 text-sm text-[var(--tblr-muted)]">Lecture des régularisations…</div>;
  if (!candidatsOuverts.length && !demandes.length) return null;

  return (
    <div className="card p-4 space-y-4 text-sm">
      <div>
        <p className="font-bold">Régularisation des offres irrégulières</p>
        <p className="text-[0.6875rem] text-[var(--tblr-muted)]">
          Une régularisation complète une offre (poste ou pièce manquant) sans changer ce qui a été remis. Un prix déjà remis
          qui bouge est une modification de l'offre : elle ne s'accepte pas comme régularisation.
        </p>
      </div>

      {candidatsOuverts.length > 0 && (
        <fieldset className="space-y-2">
          <legend className="text-[0.6875rem] font-bold uppercase text-[var(--tblr-muted)]">Nouvelle demande</legend>
          <select className="tblr-input w-full" aria-label="Offre à régulariser" value={choix} onChange={e => setChoix(e.target.value)}>
            <option value="">Choisir l'offre concernée</option>
            {candidatsOuverts.map(c => (
              <option key={`${c.offreId}|${c.code}`} value={`${c.offreId}|${c.code}`}>
                {c.lotLibelle} : {c.entrepriseNom} ({LIBELLES_IRREGULARITE[c.code]})
              </option>
            ))}
          </select>
          {candidat && <p className="text-[0.6875rem] text-[var(--tblr-muted)]">{candidat.motif}</p>}
          <textarea className="tblr-input w-full" rows={2} value={motif} onChange={e => setMotif(e.target.value)}
            aria-label="Motif de la demande" placeholder="Ce qui est demandé à l'entreprise (repris au rapport d'analyse)" />
          <label className="flex items-center gap-2 text-xs">
            Réponse attendue avant le
            <input type="date" className="tblr-input" value={delai} onChange={e => setDelai(e.target.value)} />
          </label>
          <button type="button" disabled={enCours} onClick={() => void demander()} className="btn btn-primary btn-sm">
            Enregistrer la demande
          </button>
          <p className="text-[0.6875rem] text-[var(--tblr-muted)]">Aucun message n'est envoyé : la demande est consignée, l'envoi reste votre geste.</p>
        </fieldset>
      )}

      {erreur && <div role="alert" className="text-red-700 text-xs">{erreur}</div>}

      {demandes.length > 0 && (
        <ul className="space-y-2">
          {demandes.map(d => {
            const termine = estTerminee(d.statut);
            const verdict = d.avant && d.apres ? verifierRegularisation(d.signalement_code, classerChangement(d.avant, d.apres)) : null;
            return (
              <li key={d.id} className="rounded border border-[var(--tblr-border)] p-3 space-y-1">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-bold">{nomEntreprise(d.entreprise_id)} · {libelleLot(d.lot_id)}</span>
                  <span className="text-xs font-bold">{LIBELLES_STATUT[d.statut]}{d.statut !== 'demandee' ? ` (${LIBELLES_TYPE[d.type].toLowerCase()})` : ''}</span>
                </div>
                <p className="text-xs text-[var(--tblr-muted)]">
                  {LIBELLES_IRREGULARITE[d.signalement_code]}. Demandée le {dateFr(d.demandee_le)} par {d.demande_par}
                  {d.delai_le ? `, réponse attendue avant le ${dateFr(d.delai_le)}` : ''} : {d.motif}
                </p>
                {d.reponse_le && <p className="text-xs">Réponse reçue le {dateFr(d.reponse_le)}.</p>}
                {verdict && !verdict.ok && <p className="text-xs text-red-700">{verdict.message}</p>}
                {termine && (
                  <p className="text-xs">
                    {LIBELLES_STATUT[d.statut]} le {dateFr(d.decide_le)} par {d.decide_par} : {d.decision_motif}
                  </p>
                )}
                {!termine && ouverte?.id !== d.id && (
                  <div className="flex gap-2 pt-1">
                    {d.statut === 'demandee' && (
                      <button type="button" className="btn btn-sm" onClick={() => { fermer(); setOuverte({ id: d.id, mode: 'reponse' }); }}>
                        Enregistrer la réponse
                      </button>
                    )}
                    <button type="button" className="btn btn-sm" onClick={() => { fermer(); setOuverte({ id: d.id, mode: 'decision' }); }}>
                      Décider
                    </button>
                  </div>
                )}
                {ouverte?.id === d.id && ouverte.mode === 'reponse' && (
                  <div className="space-y-2 pt-1">
                    <label className="flex items-center gap-2 text-xs">
                      Postes ou prix ajoutés
                      <input type="number" min={0} className="tblr-input w-20" value={postes} onChange={e => setPostes(e.target.value)} />
                    </label>
                    <textarea className="tblr-input w-full" rows={2} value={pieces} onChange={e => setPieces(e.target.value)}
                      aria-label="Pièces ajoutées" placeholder="Pièces ajoutées, une par ligne" />
                    <label className="flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={prixModifies} onChange={e => setPrixModifies(e.target.checked)} />
                      Un prix déjà remis a été modifié ou retiré
                    </label>
                    <label className="flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={totalModifie} onChange={e => setTotalModifie(e.target.checked)} />
                      Le total déjà remis a été modifié
                    </label>
                    <p className="text-xs font-bold">
                      Lecture : {LIBELLES_TYPE[apercu.type].toLowerCase()}
                    </p>
                    <div className="flex gap-2">
                      <button type="button" disabled={enCours} className="btn btn-primary btn-sm" onClick={() => void enregistrerReponse(d)}>Enregistrer</button>
                      <button type="button" disabled={enCours} className="btn btn-sm" onClick={fermer}>Annuler</button>
                    </div>
                  </div>
                )}
                {ouverte?.id === d.id && ouverte.mode === 'decision' && (
                  <div className="space-y-2 pt-1">
                    <textarea className="tblr-input w-full" rows={2} value={decisionMotif} onChange={e => setDecisionMotif(e.target.value)}
                      aria-label="Motif de la décision" placeholder="Motif écrit de la décision (repris au rapport d'analyse)" />
                    <div className="flex gap-2">
                      <button type="button" disabled={enCours} className="btn btn-primary btn-sm" onClick={() => void decider(d, 'acceptee')}>Accepter la régularisation</button>
                      <button type="button" disabled={enCours} className="btn btn-sm" onClick={() => void decider(d, 'refusee')}>Refuser</button>
                      <button type="button" disabled={enCours} className="btn btn-sm" onClick={fermer}>Annuler</button>
                    </div>
                    <p className="text-[0.6875rem] text-[var(--tblr-muted)]">
                      Une décision est définitive. Accepter ne lève pas le signalement : la levée se fait sur l'offre, avec son motif.
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
