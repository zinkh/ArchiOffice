// État de l'atelier de métré : lecture garantie, page et poste actifs, tracé en cours et écritures.
// Chaque écriture ne touche qu'une ligne (page, poste ou forme) puis relit : aucun bloc n'est réécrit.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLectureGarantie } from '../../hooks/useLectureGarantie';
import { accrocher, contraindreOrtho, formeSousLePoint, pointsMinimum, sansDoublons } from '../../lib/atelierMetre';
import { calculerForme, type NatureForme, type Point } from '../../lib/metreGeometrie';
import { metresApi, type DonneesMetres } from '../../lib/metresApi';
import { annotationSousLePoint, libelleAnnotation, pointsAnnotation, COULEUR_ANNOTATION, type Annotation, type TypeAnnotation } from '../../lib/metreAnnotations';
import type { ProNotify } from '../pro/DPGFWorkspace';
import { formatNombre } from './formatMetre';
import type { TracePlan } from './MetrePlan';

export type Outil = 'selection' | 'calage' | 'controle' | 'ajout' | 'deduction' | TypeAnnotation;

const estAnnotation = (o: Outil): o is TypeAnnotation => o === 'texte' || o === 'fleche' || o === 'cote' || o === 'cadre';

/** Une annotation passe par les mêmes poignées qu'un tracé : points seuls, sans insertion ni retrait. */
function traceAnnotation(a: Pick<Annotation, 'id' | 'type' | 'points' | 'texte' | 'couleur'>, echelle: number | null, langue: string): TracePlan {
  return {
    id: a.id, type: 'comptage', couleur: a.couleur, deduction: false, points: a.points,
    annotation: { type: a.type, texte: a.type === 'cote' ? libelleAnnotation({ ...a, texte: a.texte }, echelle, langue) : a.texte ?? '' },
  };
}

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
  /** Texte en cours de saisie : annotation à créer (points) ou à modifier (id). */
  const [saisie, setSaisie] = useState<{ type: TypeAnnotation; points: Point[] } | { id: string; type: TypeAnnotation } | null>(null);
  const [couleur, setCouleur] = useState(COULEUR_ANNOTATION);
  const [busy, setBusy] = useState(false);
  const occupe = useRef(false);

  const lire = useCallback(() => metresApi.charger(projectId), [projectId]);
  const lecture = useLectureGarantie<DonneesMetres>(lire, setDonnees);

  const pages = donnees?.pages ?? [];
  const postes = donnees?.postes ?? [];
  const page = pages.find(p => p.id === pageId) ?? pages[0] ?? null;
  const poste = postes.find(p => p.id === posteId) ?? null;
  const formesPage = (donnees?.formes ?? []).filter(f => f.page_id === page?.id);
  const annotationsPage = (donnees?.annotations ?? []).filter(a => a.page_id === page?.id);
  const tracesFormes: TracePlan[] = formesPage.flatMap(f => {
    const p = postes.find(x => x.id === f.poste_id);
    return p ? [{ id: f.id, type: p.type, couleur: p.couleur, deduction: f.nature === 'deduction', points: f.points }] : [];
  });
  const echelle = page?.metres_par_unite ?? null;
  const traces: TracePlan[] = [...tracesFormes, ...annotationsPage.map(a => traceAnnotation(a, echelle, i18n.language))];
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

  const creerAnnotation = async (type: TypeAnnotation, points: Point[], texte: string | null) => {
    if (!page) return;
    const ok = await executer(() => metresApi.creerAnnotation(projectId, { page_id: page.id, type, points, texte, couleur }));
    if (ok) { abandonner(); setSaisie(null); }
  };

  const validerSaisie = async (texte: string) => {
    if (!saisie) return;
    const contenu = texte.trim() || null;
    if ('points' in saisie) { await creerAnnotation(saisie.type, saisie.points, contenu); return; }
    const a = annotationsPage.find(x => x.id === saisie.id);
    if (a && await executer(() => metresApi.majAnnotation(projectId, a.id, { texte: contenu }, a.updated_at))) setSaisie(null);
  };

  const fermerSaisie = () => { setSaisie(null); abandonner(); };

  /** La couleur choisie sert aux prochaines annotations et repeint celle qui est sélectionnée. */
  const choisirCouleur = async (valeur: string) => {
    setCouleur(valeur);
    const a = annotationsPage.find(x => x.id === selection);
    if (a && a.couleur !== valeur) await executer(() => metresApi.majAnnotation(projectId, a.id, { couleur: valeur }, a.updated_at));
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
      const sommets = [...tracesFormes.flatMap(tr => tr.points), ...brouillon];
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
      // Les annotations sont dessinées au-dessus des tracés : elles passent d'abord.
      setSelection(annotationSousLePoint(annotationsPage, brut, TOLERANCE_PX / zoom) ?? formeSousLePoint(tracesFormes, brut, TOLERANCE_PX / zoom));
      return;
    }
    const p = placer(brut, shift);
    if (outil === 'calage' || outil === 'controle') {
      if (!brouillon.length) { setBrouillon([p]); return; }
      setCote({ pour: outil, a: brouillon[0], b: p });
      setBrouillon([brouillon[0], p]);
      return;
    }
    if (estAnnotation(outil)) {
      const points = [...brouillon, p];
      if (points.length < pointsAnnotation(outil)) { setBrouillon(points); return; }
      if (outil === 'cote') { void creerAnnotation(outil, points, null); return; }
      setBrouillon(points);
      setSaisie({ type: outil, points });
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

  const apercu = estAnnotation(outil) && brouillon.length
    ? traceAnnotation({
      id: 'brouillon', type: outil, couleur, texte: null,
      points: brouillon.length < pointsAnnotation(outil) && curseur ? [...brouillon, curseur] : brouillon,
    }, echelle, i18n.language)
    : null;

  const trace: TracePlan | null = apercu ?? ((outil === 'ajout' || outil === 'deduction') && poste && brouillon.length
    ? {
      id: 'brouillon', type: poste.type, couleur: poste.couleur, deduction: outil === 'deduction',
      points: curseur && poste.type !== 'comptage' ? [...brouillon, curseur] : brouillon,
    }
    : null);
  const cotes = (outil === 'calage' || outil === 'controle') && brouillon.length
    ? [brouillon.length > 1 ? brouillon : [...brouillon, ...(curseur ? [curseur] : [])]]
    : page?.calage && outil === 'selection' ? [[page.calage.a, page.calage.b]] : [];

  const etiquette = (() => {
    if (!trace || trace.annotation || !poste || poste.type === 'comptage' || !page?.metres_par_unite || trace.points.length < 2) return null;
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
    lecture, donnees, pages, postes, page, poste, traces, formesPage, annotationsPage, mesurable,
    saisie, setSaisie, validerSaisie, fermerSaisie, choisirCouleur,
    couleurAnnotation: annotationsPage.find(x => x.id === selection)?.couleur ?? couleur,
    outil, choisirOutil, ortho, setOrtho, accroche, setAccroche, zoom, setZoom,
    brouillon, trace, cotes, etiquette, selection, setSelection, cote, setCote, ouverture, setOuverture,
    busy, executer, choisirPage, choisirPoste,
    clic, survol, terminer, abandonner, annulerDernier, creerForme,
  };
}
