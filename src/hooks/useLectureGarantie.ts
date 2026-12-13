// Lecture d'un bloc de données AVANT toute écriture : l'écran n'est « prêt » (et l'enregistrement automatique ne peut
// partir) que si la lecture a réussi.
//
// Incident SELIA (ACT, 11/12/2026) : l'écran déclarait « chargé » même quand la lecture échouait (`catch` vide puis
// `finally { setLoaded(true) }`). L'état vide par défaut était alors enregistré automatiquement PAR-DESSUS la vraie
// consultation (80 entreprises, 10 offres, 23 documents DCE perdus). Ce hook rend ce défaut impossible à reproduire
// par oubli : il n'y a que trois états, et « prêt » ne s'atteint que par une lecture réussie ou par un « n'existe pas
// encore » explicite.
//
//   'chargement' : lecture en cours, rien à afficher ni à écrire ;
//   'pret'       : lecture réussie (document lu), ou ligne absente (`null` ou 404) = première ouverture légitime ;
//   'erreur'     : lecture impossible (réseau, serveur, accès refusé, données illisibles) : aucun document de repli,
//                  rien ne s'écrit, `reessayer()` relance la lecture.
//
// Une 404 et un `null` sont la PREMIÈRE OUVERTURE (le bloc n'existe pas encore) ; toute autre erreur, un 401, un 403,
// un 500, un réseau coupé ou des données que `appliquer` refuse est une ERREUR et jamais un document vide.
import { useCallback, useEffect, useRef, useState } from 'react';

export type EtatLecture = 'chargement' | 'pret' | 'erreur';

export interface ErreurLecture {
  message: string;
  status?: number;
}

export interface LectureGarantie {
  etat: EtatLecture;
  /** Vrai seulement après une lecture réussie : la condition pour écrire. */
  pret: boolean;
  erreur: ErreurLecture | null;
  /** Relance la lecture (bouton « Réessayer »). */
  reessayer: () => void;
}

/** Une ligne qui n'existe pas encore : première ouverture, pas une panne. */
const estAbsent = (e: unknown): boolean => (e as { status?: number } | null)?.status === 404;

/**
 * @param lire      lit le bloc ; rend `null` quand il n'existe pas encore. Doit LEVER en cas d'échec (jamais de `catch` vide).
 * @param appliquer pose le bloc lu dans l'état de l'écran (`null` = première ouverture). Si elle lève, la lecture est
 *                  une erreur : des données illisibles ne doivent pas être remplacées par des valeurs par défaut.
 */
export function useLectureGarantie<T>(
  lire: () => Promise<T | null>,
  appliquer: (donnees: T | null) => void,
): LectureGarantie {
  const [etat, setEtat] = useState<EtatLecture>('chargement');
  const [erreur, setErreur] = useState<ErreurLecture | null>(null);
  const [essai, setEssai] = useState(0);
  const appliquerRef = useRef(appliquer);
  appliquerRef.current = appliquer;

  useEffect(() => {
    let annule = false;
    setEtat('chargement');
    setErreur(null);
    (async () => {
      try {
        const donnees = await lire();
        if (annule) return;
        appliquerRef.current(donnees ?? null);
        setEtat('pret');
      } catch (e) {
        if (annule) return;
        if (estAbsent(e)) {
          try { appliquerRef.current(null); setEtat('pret'); return; } catch { /* retombe sur l'erreur */ }
        }
        console.error('[lecture] impossible', e);
        setErreur({ message: (e as { message?: string } | null)?.message || 'Lecture impossible.', status: (e as { status?: number } | null)?.status });
        setEtat('erreur');
      }
    })();
    return () => { annule = true; };
  }, [lire, essai]);

  const reessayer = useCallback(() => setEssai(n => n + 1), []);
  return { etat, pret: etat === 'pret', erreur, reessayer };
}
