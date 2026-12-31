// État de l'atelier de métré : lecture garantie, page et poste actifs, tracé en cours et écritures.
// Chaque écriture ne touche qu'une ligne (page, poste ou forme) puis relit : aucun bloc n'est réécrit.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLectureGarantie } from '../../hooks/useLectureGarantie';
import { accrocher, contraindreOrtho, formeSousLePoint, pointsMinimum, sansDoublons } from '../../lib/atelierMetre';
import { calculerForme, type NatureForme, type Point } from '../../lib/metreGeometrie';
import { metresApi, type DonneesMetres } from '../../lib/metresApi';
import type { ProNotify } from '../pro/DPGFWorkspace';
import { formatNombre } from './formatMetre';
import type { TracePlan } from './MetrePlan';

export type Outil = 'selection' | 'calage' | 'controle' | 'ajout' | 'deduction';

/** Rayon d'accrochage et de sélection, en pixels d'écran. */
const TOLERANCE_PX = 8;
const DOUBLON_PX = 3;

export function useAtelierMetre(projectId: string, notify: ProNotify) {
  const { t, i18n } = useTranslation();
  const [donnees, setDonnees] = useState<DonneesMetres | null>(null);
  const [pageId, setPageId] = useState<string | null>(null);
  const [posteId, setPosteId] = useState<string | null>(null);
  const [outil, setOutil] = useState<Outil>('selection');
  const [ortho, setOrtho] = useState(false);
  const [accroche, setAccroche] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [brouillon, setBrouillon] = useState<Point[]>([]);
  const [curseur, setCurseur] = useState<Point | null>(null);
  const [selection, setSelection] = useState<string | null>(null);
  const [cote, setCote] = useState<{ pour: 'calage' | 'controle'; a: Point; b: Point } | null>(null);
  const [ouverture, setOuverture] = useState<Point[] | null>(null);
  const [busy, setBusy] = useState(false);
  const occupe = useRef(false);

  const lire = useCallback(() => metresApi.charger(projectId), [projectId]);
  const lecture = useLectureGarantie<DonneesMetres>(lire, setDonnees);

  const pages = donnees?.pages ?? [];
  const postes = donnees?.postes ?? [];
  const page = pages.find(p => p.id === pageId) ?? pages[0] ?? null;
  const poste = postes.find(p => p.id === posteId) ?? null;
  const formesPage = (donnees?.formes ?? []).filter(f => f.page_id === page?.id);
  const traces: TracePlan[] = formesPage.flatMap(f => {
    const p = postes.find(x => x.id === f.poste_id);
    return p ? [{ id: f.id, type: p.type, couleur: p.couleur, deduction: f.nature === 'deduction', points: f.points }] : [];
  });
  const mesurable = !!page && !!poste && (poste.type === 'comptage' || !!page.metres_par_unite);

  const abandonner = () => { setBrouillon([]); setCurseur(null); };
  const choisirOutil = (o: Outil) => { abandonner(); setSelection(null); setOutil(o); };
  const choisirPage = (id: string) => { abandonner(); setSelection(null); setOutil('selection'); setPageId(id); };
  const choisirPoste = (id: string) => { abandonner(); setPosteId(id); };

  const rafraichir = async () => { setDonnees(await metresApi.charger(projectId)); };

  /** Une écriture à la fois ; vrai si elle a réussi. En cas d'échec le tracé en cours est conservé. */
  const executer = async (action: () => Promise<unknown>): Promise<boolean> => {
    if (occupe.current || !lecture.pret) return false;
    occupe.current = true;
    setBusy(true);
    let ok = false;
    try {
      await action();
      ok = true;
    } catch (e: any) {
      notify(e?.message || t('metres_erreur'), { type: 'error' });
    }
    try {
      await rafraichir();
    } catch {
      notify(t('metres_relecture_impossible'), { type: 'error' });
    }
    occupe.current = false;
    setBusy(false);
    return ok;
  };

  const creerForme = async (nature: NatureForme, points: Point[], hauteur?: number) => {
    if (!page || !poste) return;
    const ok = await executer(() => metresApi.creerForme(projectId, {
      poste_id: poste.id, page_id: page.id, nature, points, ...(hauteur ? { hauteur } : {}),
    }));
    if (ok) { abandonner(); setOuverture(null); }
  };

  const terminer = () => {
    if (!poste || (outil !== 'ajout' && outil !== 'deduction')) return;
    const points = sansDoublons(brouillon, DOUBLON_PX / zoom);
    if (points.length < pointsMinimum(poste.type)) return;
    // Une ouverture dans un mur a sa hauteur propre : sans elle on déduirait tout le mur.
    if (outil === 'deduction' && poste.type === 'lineaire' && poste.hauteur) { setOuverture(points); return; }
    void creerForme(outil, points);
  };

  const placer = (p: Point, shift: boolean): Point => {
    if (accroche) {
      const sommets = [...traces.flatMap(tr => tr.points), ...brouillon];
      const aimante = accrocher(p, sommets, TOLERANCE_PX / zoom);
      if (aimante !== p) return aimante;
    }
    const dernier = brouillon[brouillon.length - 1];
    return dernier && (ortho || shift) && !(poste?.type === 'comptage' && (outil === 'ajout' || outil === 'deduction'))
      ? contraindreOrtho(dernier, p)
      : p;
  };

  const clic = (brut: Point, shift: boolean) => {
    if (!page || busy) return;
    if (outil === 'selection') {
      setSelection(formeSousLePoint(traces, brut, TOLERANCE_PX / zoom));
      return;
    }
    const p = placer(brut, shift);
    if (outil === 'calage' || outil === 'controle') {
      if (!brouillon.length) { setBrouillon([p]); return; }
      setCote({ pour: outil, a: brouillon[0], b: p });
      setBrouillon([brouillon[0], p]);
      return;
    }
    if (!poste || !mesurable) return;
    const premier = brouillon[0];
    if (poste.type === 'surface' && brouillon.length >= 3 && Math.hypot(p.x - premier.x, p.y - premier.y) <= TOLERANCE_PX / zoom) {
      terminer();
      return;
    }
    setBrouillon(b => [...b, p]);
  };

  const survol = (p: Point, shift: boolean) => { if (brouillon.length) setCurseur(placer(p, shift)); };

  const annulerDernier = () => setBrouillon(b => b.slice(0, -1));

  const trace: TracePlan | null = (outil === 'ajout' || outil === 'deduction') && poste && brouillon.length
    ? {
      id: 'brouillon', type: poste.type, couleur: poste.couleur, deduction: outil === 'deduction',
      points: curseur && poste.type !== 'comptage' ? [...brouillon, curseur] : brouillon,
    }
    : null;
  const cotes = (outil === 'calage' || outil === 'controle') && brouillon.length
    ? [brouillon.length > 1 ? brouillon : [...brouillon, ...(curseur ? [curseur] : [])]]
    : page?.calage && outil === 'selection' ? [[page.calage.a, page.calage.b]] : [];

  const etiquette = (() => {
    if (!trace || !poste || poste.type === 'comptage' || !page?.metres_par_unite || trace.points.length < 2) return null;
    const mesure = calculerForme(
      { id: poste.id, type: trace.points.length < 3 && poste.type === 'surface' ? 'lineaire' : poste.type, hauteur: null },
      { id: '', posteId: poste.id, pageId: page.id, nature: 'ajout', points: trace.points }, page.metres_par_unite,
    );
    if (!mesure) return null;
    const unite = poste.type === 'surface' && trace.points.length >= 3 ? 'm²' : 'm';
    return `${formatNombre(mesure.valeur, i18n.language)} ${unite}`;
  })();

  // Changer de page ou de poste abandonne le tracé ; une forme disparue n'est plus sélectionnée.
  useEffect(() => {
    if (selection && !traces.some(tr => tr.id === selection)) setSelection(null);
  }, [donnees]);

  return {
    lecture, donnees, pages, postes, page, poste, traces, formesPage, mesurable,
    outil, choisirOutil, ortho, setOrtho, accroche, setAccroche, zoom, setZoom,
    brouillon, trace, cotes, etiquette, selection, setSelection, cote, setCote, ouverture, setOuverture,
    busy, executer, choisirPage, choisirPoste,
    clic, survol, terminer, abandonner, annulerDernier, creerForme,
  };
}
