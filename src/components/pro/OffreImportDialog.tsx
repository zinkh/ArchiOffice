// Anciennement BPUImportDialog : sert désormais aussi bien un DPGF qu'un
// BPU/DQE — les deux partagent le même arbre lots > chapitres > articles
// (lib/bpuImport.ts, généralisé pour ne plus dépendre du seul type BPU), donc
// la même mécanique de rapprochement s'applique aux deux sans duplication.
import React, { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import {
  IconX, IconUpload, IconAlertTriangle, IconCheck, IconArrowRight, IconLoader2,
} from '@tabler/icons-react';
import type { OffreDocument, OffreAnomalie, Lot } from '../../types/dpgf';
import { postesDepuisLignes, totalPostesAjoutes } from '../../lib/postesAjoutes';
import { estTypeChiffrable } from '../../lib/ligneChiffrable';
import { parseOffreFile, type DocumentAvecArticles, type ResultatImport, type Rapprochement, type LigneImportee } from '../../lib/bpuImport';
import {
  limiterDocument, lotsRattaches, porteeParDefaut, PORTEE_ENTREPRISE, PORTEE_TOUS, type PorteeImport,
} from '../../lib/porteeImport';
import { formatCurrency } from '../../lib/utils';
import { quantitesUtiles } from '../../lib/quantitesEntreprise';
import { estTableur, formatOctets, lireDepot, type NaturePiece, type PieceIgnoree, type PieceRecue } from '../../lib/offresRecues';
import { LIBELLES_NATURES, NATURES_PIECES, choisirBordereau, classerPiece, grouperParNature } from '../../lib/piecesOffreClassement';
import { EntrepriseConsulteeCombobox } from '../act/EntrepriseConsulteeCombobox';

/** `lots_ids` : lots de projet (`project_lots.id`) pour lesquels l'entreprise est consultée. */
interface Entreprise { id: string; nom: string; lots_ids?: string[] }

/** Ce que la fenêtre sait de l'offre au moment de ranger les documents reçus hors plateforme. */
export interface ContexteDocumentsRecus { entrepriseId?: string; entrepriseNom: string; dateReception: string }

/** Formats proposés dans le sélecteur : bordereau chiffré, pièces de l'offre, ou dossier complet en archive. */
const ACCEPT_DEPOT = '.xlsx,.ods,.xls,.csv,.pdf,.docx,.odt,.zip';

interface Props {
  doc: DocumentAvecArticles;
  /** « bordereau » (BPU/DQE) ou « DPGF », pour les deux messages qui le nomment. */
  docLabel?: string;
  /** Entreprises déjà consultées (act_data.consultation.entreprises). */
  entreprises?: Entreprise[];
  /**
   * « offre » : le fichier est le bordereau chiffré d'une entreprise.
   * « document » : le fichier remplit un DPGF, un CCTP, un DQE ou un BPU encore
   * vierge ; pas d'entreprise, et les lignes sans article deviennent des articles.
   */
  mode?: 'offre' | 'document';
  onClose: () => void;
  onConfirm?: (offre: Omit<OffreDocument, 'id' | 'importedAt'>) => Promise<void> | void;
  /** Mode « document » : reçoit les lignes du fichier à créer comme articles. */
  onCreerPostes?: (sources: LigneImportee[]) => Promise<void> | void;
  /**
   * Mode « offre » : reçoit les documents (PDF, Word, tableurs, dossier ZIP) remis hors plateforme par
   * l'entreprise, pour les ranger avec l'offre. Absent : la zone de dépôt ne propose que le bordereau chiffré.
   */
  onDocumentsRecus?: (pieces: PieceRecue[], contexte: ContexteDocumentsRecus) => Promise<PieceRecue[] | void> | PieceRecue[] | void;
  /** Fichier déjà en main (bordereau remis sur le portail de dépôt) : évite de le re-sélectionner. */
  fichierInitial?: File;
  /** Entreprise connue d'avance (celle du lien de dépôt) et date de réception réelle. */
  entrepriseInitiale?: { id?: string; nom: string };
  dateReceptionInitiale?: string;
  /** Lot de projet (`project_lots.id`) d'où part l'import : seuls ses articles sont proposés au rattachement. */
  lotProjetInitial?: string | null;
}

type Etape = 'fichier' | 'rapprochement';

/** Valeur du menu « Rattacher à… » qui crée un poste au lieu de rattacher la ligne. */
const CREER = '__creer__';

const CONFIANCE_STYLE: Record<string, string> = {
  exacte: 'bg-green-100 text-green-800',
  haute: 'bg-sky-100 text-sky-800',
  basse: 'bg-amber-100 text-amber-800',
};
const CONFIANCE_LABEL: Record<string, string> = {
  exacte: 'Référence', haute: 'Sûr', basse: 'À confirmer',
};

export const OffreImportDialog: React.FC<Props> = ({
  doc, docLabel = 'bordereau', entreprises = [], mode = 'offre', onClose, onConfirm, onCreerPostes, onDocumentsRecus,
  fichierInitial, entrepriseInitiale, dateReceptionInitiale, lotProjetInitial,
}) => {
  const [etape, setEtape] = useState<Etape>('fichier');
  // Tableur à analyser, avec sa provenance : tiré d'un ZIP, il est aussi rangé avec les autres pièces.
  const [bordereau, setBordereau] = useState<PieceRecue | null>(fichierInitial ? { chemin: fichierInitial.name, file: fichierInitial } : null);
  const fichier = bordereau?.file ?? null;
  const [entrepriseNom, setEntrepriseNom] = useState(entrepriseInitiale?.nom ?? '');
  const [entrepriseId, setEntrepriseId] = useState<string | undefined>(entrepriseInitiale?.id);
  const [dateReception, setDateReception] = useState(dateReceptionInitiale ?? new Date().toISOString().slice(0, 10));
  const [resultat, setResultat] = useState<ResultatImport | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  // Fichier déjà dans l'application (remise du portail) : l'analyse part seule, on ne redemande pas le bordereau.
  const [analyse, setAnalyse] = useState(!!fichierInitial);
  const [enregistrement, setEnregistrement] = useState(false);
  const modeDocument = mode === 'document';

  // Lot(s) que le fichier chiffre. `null` : le choix par défaut, qui suit l'entreprise tant que rien n'est choisi à la main.
  const [porteeChoisie, setPorteeChoisie] = useState<PorteeImport | null>(null);
  const lotsEntreprise = useMemo(
    () => entreprises.find(e => e.id === entrepriseId)?.lots_ids ?? [], [entreprises, entrepriseId],
  );
  const nbLotsEntreprise = useMemo(() => lotsRattaches(doc.lots, lotsEntreprise).length, [doc.lots, lotsEntreprise]);
  // « Les lots de l'entreprise » n'a plus de sens si l'entreprise change pour une autre qui n'en a qu'un : retour au choix par défaut.
  const portee: PorteeImport = modeDocument ? PORTEE_TOUS
    : porteeChoisie && !(porteeChoisie === PORTEE_ENTREPRISE && nbLotsEntreprise < 2) ? porteeChoisie
      : porteeParDefaut(doc.lots, { lotProjetId: lotProjetInitial, lotsEntreprise });
  /** Le document réduit aux lots de l'offre : rapprochement, rattachements, postes créés et estimation n'en sortent pas. */
  const docPortee = useMemo(() => limiterDocument(doc, portee, lotsEntreprise), [doc, portee, lotsEntreprise]);
  const libellePortee = docPortee === doc
    ? 'tous les lots'
    : docPortee.lots.map(l => `lot ${l.numero} ${l.titre}`).join(', ');

  // Documents remis hors plateforme (PDF, pièces diverses, contenu d'un ZIP) : rangés avec l'offre, jamais lus comme bordereau.
  const accepteDocuments = !modeDocument && !!onDocumentsRecus;
  const [pieces, setPieces] = useState<PieceRecue[]>([]);
  const [ignoreesDepot, setIgnoreesDepot] = useState<PieceIgnoree[]>([]);
  const [lectureDepot, setLectureDepot] = useState(false);
  const [survol, setSurvol] = useState(false);

  /** Trie ce qui est déposé : le tableur qui ressemble le plus au bordereau est à analyser, le reste devient pièce de l'offre. */
  const deposer = useCallback(async (liste: File[]) => {
    if (liste.length === 0) return;
    setErreur(null); setLectureDepot(true);
    try {
      if (!accepteDocuments) {
        // Sans rangement des documents : comportement d'origine, un seul bordereau.
        setBordereau({ chemin: liste[0].name, file: liste[0] });
        return;
      }
      const lecture = await lireDepot(liste);
      const choisi = bordereau ?? choisirBordereau(lecture.pieces).bordereau;
      const autres = lecture.pieces.filter(p => p !== choisi);
      setBordereau(choisi);
      setPieces(prev => {
        const dejaLa = new Set(prev.map(p => `${p.chemin}|${p.file.size}`));
        return [...prev, ...autres.filter(p => !dejaLa.has(`${p.chemin}|${p.file.size}`))];
      });
      setIgnoreesDepot(prev => [...prev, ...lecture.ignorees]);
      if (lecture.pieces.length === 0 && lecture.ignorees.length > 0) {
        setErreur('Aucun document exploitable dans ce dépôt : voir la liste des fichiers ignorés ci-dessous.');
      }
    } finally {
      setLectureDepot(false);
    }
  }, [accepteDocuments, bordereau]);

  /** Analyse ce tableur à la place du bordereau courant, qui redevient une simple pièce de l'offre. */
  const analyserCommeBordereau = (piece: PieceRecue) => {
    setPieces(prev => [...(bordereau ? [bordereau] : []), ...prev.filter(p => p !== piece)]);
    setBordereau(piece);
  };
  /** Range le bordereau avec les autres pièces, sans l'analyser. */
  const nePasAnalyser = () => {
    if (!bordereau) return;
    setPieces(prev => [bordereau, ...prev]);
    setBordereau(null);
  };
  const changerNature = (piece: PieceRecue, nature: NaturePiece) =>
    setPieces(prev => prev.map(p => (p === piece ? { ...p, nature } : p)));

  const natureDePiece = (p: PieceRecue): NaturePiece => p.nature ?? classerPiece(p.chemin);
  const piecesParNature = grouperParNature(pieces, natureDePiece);
  /** Plusieurs tableurs possibles et aucun retenu : l'architecte désigne celui qui porte les prix. */
  const bordereauADesigner = !bordereau && choisirBordereau(pieces).ambigu;

  // Un rapprochement approximatif ne compte que si l'architecte l'a coché.
  const [approxValides, setApproxValides] = useState<Set<number>>(new Set());
  // Rattachements faits à la main depuis les lignes non appariées.
  const [manuels, setManuels] = useState<Map<number, string>>(new Map());
  const [ignorees, setIgnorees] = useState<Set<number>>(new Set());

  /** Articles chiffrables des lots de l'offre, groupés par lot, pour les listes de rattachement manuel. */
  const articlesParLot = useMemo(() => docPortee.lots.map(lot => {
    const articles: { id: string; numero: string; designation: string }[] = [];
    const walk = (lignes: any[]) => lignes.forEach(l => {
      if (l.children?.length) { walk(l.children); return; }
      if (!estTypeChiffrable(l)) return;
      articles.push({ id: l.id, numero: l.numero, designation: l.designation });
    });
    lot.chapitres.forEach(c => walk(c.lignes));
    return { id: lot.id, libelle: `Lot ${lot.numero} ${lot.titre}`, articles };
  }).filter(g => g.articles.length > 0), [docPortee]);
  const nbArticles = articlesParLot.reduce((s, g) => s + g.articles.length, 0);

  const lancerAnalyse = useCallback(async () => {
    if (!fichier) return;
    setAnalyse(true); setErreur(null);
    try {
      const r = await parseOffreFile(fichier, docPortee, {
        prixOptionnel: modeDocument,
        autresLots: doc.lots.filter(l => !docPortee.lots.includes(l)),
      });
      if (r.rapprochements.length === 0 && r.nonAppariees.length === 0 && r.horsPortee.length > 0) {
        setErreur(`Les ${r.horsPortee.length} ligne(s) de ce fichier chiffrent un autre lot que celui choisi (${libellePortee}). Changez de lot, puis relancez l'analyse.`);
      } else if (r.rapprochements.length === 0 && r.nonAppariees.length === 0) {
        setErreur(modeDocument
          ? "Aucune ligne n'a pu être lue dans ce fichier. Vérifiez qu'il contient bien une colonne de désignation."
          : "Aucune ligne de prix n'a pu être lue dans ce fichier. Vérifiez qu'il contient bien "
            + "une colonne de désignation et une colonne de prix unitaire.",
        );
      } else {
        setResultat(r);
        // Les rapprochements sûrs sont retenus d'office ; les approximatifs
        // attendent une confirmation explicite.
        setApproxValides(new Set());
        // Dans un document vierge, tout ce qui n'existe pas encore est à créer.
        setManuels(modeDocument ? new Map(r.nonAppariees.map((_, i) => [i, CREER] as [number, string])) : new Map());
        setIgnorees(new Set());
        setEtape('rapprochement');
      }
    } catch (e: any) {
      setErreur(e?.message || 'Fichier illisible.');
    } finally {
      setAnalyse(false);
    }
  }, [fichier, doc, docPortee, libellePortee, modeDocument]);

  const analyseAutoLancee = useRef(false);
  useEffect(() => {
    if (!fichierInitial || analyseAutoLancee.current) return;
    analyseAutoLancee.current = true;
    void lancerAnalyse();
  }, [fichierInitial, lancerAnalyse]);

  // ── Décompte et total, tels qu'ils seront enregistrés ──────────────────────
  const retenus = useMemo(() => {
    if (!resultat) return [] as Rapprochement[];
    return resultat.rapprochements.filter((r, i) => r.confiance !== 'basse' || approxValides.has(i));
  }, [resultat, approxValides]);

  const quantiteParArticle = useMemo(() => {
    const m = new Map<string, number>();
    const walk = (lignes: any[]) => lignes.forEach(l => {
      if (l.children?.length) { walk(l.children); return; }
      m.set(l.id, l.quantite || 0);
    });
    docPortee.lots.forEach(lot => lot.chapitres.forEach(c => walk(c.lignes)));
    return m;
  }, [docPortee]);

  const prixFinal = useMemo(() => {
    const prix: Record<string, number | null> = {};
    for (const r of retenus) prix[r.articleId] = r.prixUnitaire;
    if (resultat) {
      for (const [idx, articleId] of manuels) {
        if (articleId === CREER) continue;
        const src = resultat.nonAppariees[idx];
        if (src && !ignorees.has(idx)) prix[articleId] = src.prixUnitaire;
      }
    }
    return prix;
  }, [retenus, manuels, ignorees, resultat]);

  // Lignes du fichier à créer comme postes (offre) ou comme articles (document).
  const aCreer = useMemo(
    () => (resultat?.nonAppariees ?? []).filter((_, i) => manuels.get(i) === CREER && !ignorees.has(i)),
    [resultat, manuels, ignorees],
  );
  const postesCrees = useMemo(
    () => (modeDocument ? [] : postesDepuisLignes(aCreer, docPortee.lots as Lot[])),
    [aCreer, docPortee.lots, modeDocument],
  );
  const totalPostes = totalPostesAjoutes(postesCrees);

  const toutCreer = () => setManuels(prev => {
    const m = new Map(prev);
    resultat?.nonAppariees.forEach((_, i) => { if (!m.has(i) && !ignorees.has(i)) m.set(i, CREER); });
    return m;
  });
  const defaireCreations = () => setManuels(prev => {
    const m = new Map(prev);
    for (const [i, v] of prev) if (v === CREER) m.delete(i);
    return m;
  });

  const totalOffre = useMemo(
    () => Object.entries(prixFinal).reduce(
      (s, [id, pu]) => s + (pu != null ? pu * (quantiteParArticle.get(id) ?? 0) : 0), 0,
    ),
    [prixFinal, quantiteParArticle],
  );

  const ecartEstimation = docPortee.totalHT > 0 ? (totalOffre - docPortee.totalHT) / docPortee.totalHT * 100 : null;
  const nbNonChiffres = nbArticles - Object.values(prixFinal).filter(p => p != null).length;
  const nbAConfirmer = resultat
    ? resultat.rapprochements.filter((r, i) => r.confiance === 'basse' && !approxValides.has(i)).length : 0;
  const nbNonRattachees = resultat
    ? resultat.nonAppariees.filter((_, i) => !manuels.has(i) && !ignorees.has(i)).length : 0;

  const contexteDocuments: ContexteDocumentsRecus = { entrepriseId, entrepriseNom: entrepriseNom.trim(), dateReception };

  /** Sans bordereau à analyser : seuls les documents reçus sont rangés avec l'entreprise. */
  const enregistrerDocuments = async () => {
    setEnregistrement(true); setErreur(null);
    try {
      const restantes = await onDocumentsRecus?.(pieces, contexteDocuments);
      if (restantes && restantes.length > 0) {
        // Seuls les documents non envoyés restent : un nouvel essai ne crée pas de doublon.
        setPieces(restantes);
        setErreur(`${restantes.length} document(s) n'ont pas pu être enregistrés. Réessayez, ou retirez-les de la liste.`);
        setEnregistrement(false);
        return;
      }
      onClose();
    } catch (e: any) {
      setErreur(e?.message || "L'enregistrement des documents a échoué.");
      setEnregistrement(false);
    }
  };

  const valider = async () => {
    if (!resultat || !fichier) return;
    setEnregistrement(true);
    try {
      if (modeDocument) {
        await onCreerPostes?.(aCreer);
        onClose();
        return;
      }
      const anomalies: OffreAnomalie[] = [];
      for (const r of retenus) {
        for (const a of r.alertes) {
          anomalies.push({
            articleId: r.articleId,
            code: a.startsWith('Unité') ? 'unite_differente'
              : a.startsWith('Désignation') ? 'designation_modifiee'
              : a.startsWith('Quantité') ? 'quantite_modifiee'
              : a === 'Poste non chiffré' ? 'pu_manquant'
              : a === 'Prix unitaire à zéro' ? 'pu_zero'
              : 'pu_aberrant',
            message: `${r.articleNumero} — ${a}`,
          });
        }
      }
      // Un poste créé garde sa trace dans les anomalies de l'offre.
      for (const p of postesCrees) {
        anomalies.push({
          articleId: p.id, code: 'ligne_ajoutee',
          message: `Poste ajouté par l'entreprise : ${p.numero} ${p.designation}`,
        });
      }
      for (const [idx] of resultat.nonAppariees.entries()) {
        if (!manuels.has(idx) && !ignorees.has(idx)) {
          const l = resultat.nonAppariees[idx];
          anomalies.push({
            rowIndex: l.rowIndex, code: 'ligne_ajoutee',
            message: `Ligne du fichier non rattachée : ${l.numero} ${l.designation}`,
          });
        }
      }

      // Quantités remises par l'entreprise : gardées dans l'offre quand elles diffèrent du document (le document n'est
      // pas modifié). Un poste sans quantité au document (bordereau de prix) n'en a pas : rien n'est comparé.
      const saisies: Record<string, number | null> = {};
      for (const r of retenus) saisies[r.articleId] = r.source.quantite;
      if (resultat) {
        for (const [idx, articleId] of manuels) {
          if (articleId === CREER || ignorees.has(idx)) continue;
          const src = resultat.nonAppariees[idx];
          if (src) saisies[articleId] = src.quantite;
        }
      }
      const quantites = quantitesUtiles(saisies, quantiteParArticle);

      await onConfirm?.({
        entrepriseId, entrepriseNom: entrepriseNom.trim(),
        dateReception, fichierNom: fichier.name,
        documentVersion: doc.version,
        prix: prixFinal, anomalies,
        ...(postesCrees.length ? { postesAjoutes: postesCrees } : {}),
        ...(Object.keys(quantites).length ? { quantites } : {}),
        totalOffreHT: totalOffre + totalPostes,
        statut: 'validee',
      });
      // Un bordereau tiré d'un ZIP reste une pièce du dossier remis : il est rangé avec les autres, déjà traité.
      const aRanger: PieceRecue[] = bordereau?.archive
        ? [{ ...bordereau, nature: 'financier', traitee: true }, ...pieces] : pieces;
      if (aRanger.length > 0) {
        const restantes = await onDocumentsRecus?.(aRanger, contexteDocuments);
        if (restantes && restantes.length > 0) {
          // L'offre est enregistrée : on revient à l'étape 1 avec les seuls documents restants, sans rejouer l'offre.
          setPieces(restantes); setBordereau(null); setResultat(null); setEtape('fichier');
          setErreur(`L'offre est enregistrée, mais ${restantes.length} document(s) n'ont pas pu l'être. Réessayez, ou retirez-les de la liste.`);
          setEnregistrement(false);
          return;
        }
      }
      onClose();
    } catch (e: any) {
      setErreur(e?.message || "L'enregistrement de l'offre a échoué.");
      setEnregistrement(false);
    }
  };

  const champ = 'px-2 py-1.5 text-sm border border-zinc-300 rounded focus:ring-1 focus:ring-blue-400 outline-none w-full';
  const label = 'block text-[0.6875rem] font-semibold text-zinc-500 mb-1';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white dark:bg-zinc-900 rounded-lg shadow-xl w-full max-w-5xl max-h-[90dvh] flex flex-col"
           onClick={e => e.stopPropagation()}>

        <div className="flex items-center justify-between px-5 py-3 border-b border-zinc-200 dark:border-zinc-700">
          <h2 className="text-sm font-semibold">
            {modeDocument ? `Importer un fichier dans le ${docLabel}` : 'Importer une offre'}
            {etape === 'rapprochement' && ' — rapprochement'}
          </h2>
          <button onClick={onClose} className="text-zinc-400 hover:text-zinc-700"><IconX size={18} /></button>
        </div>

        {erreur && (
          <div className="mx-5 mt-3 px-3 py-2 rounded bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
            <IconAlertTriangle size={14} className="shrink-0 mt-0.5" />
            <span>{erreur}</span>
          </div>
        )}

        {/* ── Étape 1 : le fichier et son émetteur ────────────────────────── */}
        {etape === 'fichier' && fichierInitial && analyse && !erreur && (
          <div className="p-8 flex items-center justify-center gap-2 text-sm text-zinc-600" role="status">
            <IconLoader2 size={16} className="animate-spin" /> Lecture de {fichierInitial.name}…
          </div>
        )}
        {etape === 'fichier' && !(fichierInitial && analyse && !erreur) && (
          <div className="p-5 space-y-4 flex-1 min-h-0 overflow-y-auto">
            <div>
              <label className={label}>
                {modeDocument
                  ? `Fichier à importer dans le ${docLabel} (lots, chapitres et articles)`
                  : `${docLabel[0].toUpperCase() + docLabel.slice(1)} chiffré renvoyé par l'entreprise`}
              </label>
              <label
                className={`flex flex-col items-center justify-center gap-2 border-2 border-dashed rounded-lg p-8 cursor-pointer hover:border-blue-400 transition-colors ${survol ? 'border-blue-400 bg-blue-50/40' : 'border-zinc-300'}`}
                onDragOver={accepteDocuments ? (e => { e.preventDefault(); setSurvol(true); }) : undefined}
                onDragLeave={accepteDocuments ? (() => setSurvol(false)) : undefined}
                onDrop={accepteDocuments ? (e => { e.preventDefault(); setSurvol(false); void deposer(Array.from(e.dataTransfer.files)); }) : undefined}
              >
                {lectureDepot ? <IconLoader2 size={22} className="text-zinc-400 animate-spin" /> : <IconUpload size={22} className="text-zinc-400" />}
                <span className="text-sm text-zinc-600 text-center">
                  {accepteDocuments
                    ? 'Choisir ou déposer des fichiers : bordereau chiffré (.xlsx, .ods, .xls, .csv), PDF, ou un dossier complet (.zip)'
                    : fichier ? fichier.name : 'Choisir un fichier .xlsx, .ods, .xls ou .csv'}
                </span>
                <input type="file" accept={accepteDocuments ? ACCEPT_DEPOT : '.xlsx,.ods,.xls,.csv'} multiple={accepteDocuments} className="hidden"
                       onChange={e => { void deposer(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
              </label>
              <p className="mt-2 text-[0.6875rem] text-zinc-400">
                {modeDocument
                  ? 'Les lignes qui ne sont pas déjà dans le document pourront être créées comme articles, rangées sous leur lot.'
                  : accepteDocuments
                    ? "Offre remise hors plateforme : les PDF et le contenu d'un ZIP sont rangés avec l'entreprise ; le bordereau chiffré, même dans le ZIP, est proposé à l'analyse."
                    : "Une offre reçue en PDF se saisit à la main sur l'écran suivant, dans la même structure."}
              </p>

              {accepteDocuments && bordereauADesigner && (
                <p role="status" className="mt-3 flex items-start gap-1.5 text-xs text-[var(--tblr-text)]">
                  <IconAlertTriangle size={14} className="shrink-0 mt-0.5" />
                  Plusieurs tableurs peuvent être le bordereau chiffré. Désignez celui à analyser, ou enregistrez les documents sans analyse.
                </p>
              )}
              {accepteDocuments && bordereau && (
                <div className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 border border-[var(--tblr-border)] rounded text-xs">
                  <span className="px-1.5 py-0.5 rounded bg-[var(--tblr-primary-lt)] text-[var(--tblr-primary)] font-semibold shrink-0">Bordereau à analyser</span>
                  <span className="min-w-0 flex-1 basis-40 break-words">{bordereau.chemin}</span>
                  <span className="text-[var(--tblr-muted)] shrink-0">{formatOctets(bordereau.file.size)}</span>
                  <button type="button" className="underline text-[var(--tblr-primary)] shrink-0" onClick={nePasAnalyser}>Ne pas analyser</button>
                  <button type="button" aria-label={`Retirer ${bordereau.chemin}`} className="p-1 text-[var(--tblr-muted)] hover:text-[var(--tblr-text)]" onClick={() => setBordereau(null)}><IconX size={13} /></button>
                </div>
              )}
              {accepteDocuments && piecesParNature.map(g => (
                <section key={g.nature} className="mt-3" aria-label={`Pièces : ${LIBELLES_NATURES[g.nature]}`}>
                  <h3 className="mb-1 text-[0.6875rem] font-semibold text-[var(--tblr-muted)]">{LIBELLES_NATURES[g.nature]} ({g.pieces.length})</h3>
                  <ul className="divide-y divide-[var(--tblr-border)] border border-[var(--tblr-border)] rounded text-xs">
                    {g.pieces.map(p => (
                      <li key={`${p.archive ?? ''}|${p.chemin}|${p.file.size}`} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5">
                        <span className="min-w-0 flex-1 basis-40 break-words" title={p.archive ? `Dans ${p.archive}` : undefined}>{p.chemin}</span>
                        <span className="text-[var(--tblr-muted)] shrink-0">{formatOctets(p.file.size)}</span>
                        {estTableur(p.file.name) && (
                          <button type="button" className="underline text-[var(--tblr-primary)] shrink-0" onClick={() => analyserCommeBordereau(p)}>Analyser ce tableur</button>
                        )}
                        <select
                          aria-label={`Nature de ${p.chemin}`} value={g.nature} onChange={e => changerNature(p, e.target.value as NaturePiece)}
                          className="px-1.5 py-0.5 rounded text-[0.6875rem] bg-[var(--tblr-surface)] border border-[var(--tblr-border)]"
                        >
                          {NATURES_PIECES.map(n => <option key={n} value={n}>{LIBELLES_NATURES[n]}</option>)}
                        </select>
                        <button type="button" aria-label={`Retirer ${p.chemin}`} className="p-1 text-[var(--tblr-muted)] hover:text-[var(--tblr-text)]" onClick={() => setPieces(prev => prev.filter(x => x !== p))}><IconX size={13} /></button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              {accepteDocuments && ignoreesDepot.length > 0 && (
                <details className="mt-2 text-[0.6875rem] text-amber-800">
                  <summary className="cursor-pointer">{ignoreesDepot.length} fichier(s) ignoré(s)</summary>
                  <ul className="mt-1 space-y-0.5 max-h-28 overflow-auto">
                    {ignoreesDepot.map((x, i) => <li key={i} className="truncate" title={x.nom}>{x.nom} : {x.motif}</li>)}
                  </ul>
                </details>
              )}
            </div>

            {!modeDocument && <div className="grid grid-cols-2 gap-3">
              <div>
                <label className={label}>Entreprise</label>
                {/* Autocomplétion à la frappe : choisir une entreprise de la consultation la rattache, un autre nom reste saisi tel quel. */}
                <EntrepriseConsulteeCombobox
                  className={champ} entreprises={entreprises}
                  valeur={entrepriseNom} entrepriseId={entrepriseId}
                  placeholder={entreprises.length ? 'Rechercher une entreprise ou saisir un nom…' : "Nom de l'entreprise"}
                  onChange={(nom, e) => { setEntrepriseNom(nom); setEntrepriseId(e?.id); }}
                />
              </div>
              <div>
                <label className={label}>Date de réception</label>
                <input type="date" className={champ} value={dateReception} onChange={e => setDateReception(e.target.value)} />
              </div>
              {doc.lots.length > 1 && (
                <div className="col-span-2">
                  <label className={label} htmlFor="offre-import-lot">Lot chiffré par ce fichier</label>
                  <select id="offre-import-lot" className={champ} value={portee} onChange={e => setPorteeChoisie(e.target.value)}>
                    {nbLotsEntreprise > 1 && (
                      <option value={PORTEE_ENTREPRISE}>Les {nbLotsEntreprise} lots de l'entreprise</option>
                    )}
                    {doc.lots.map(l => <option key={l.id} value={l.id}>Lot {l.numero} : {l.titre}</option>)}
                    <option value={PORTEE_TOUS}>Tous les lots du {docLabel}</option>
                  </select>
                  <p className="mt-1 text-[0.6875rem] text-[var(--tblr-muted)]">
                    Seuls les articles de ce lot sont rapprochés et proposés au rattachement.
                  </p>
                </div>
              )}
            </div>}
          </div>
        )}

        {/* ── Étape 2 : le rapprochement, avant toute écriture ─────────────── */}
        {etape === 'rapprochement' && resultat && (
          <div className="flex-1 overflow-hidden flex flex-col">
            {/* Décompte et écart : le seul chiffre qui dit d'un coup d'œil si
                l'import est cohérent. */}
            <div className="px-5 py-3 border-b border-zinc-200 dark:border-zinc-700 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs">
              <span className="text-green-700 font-semibold">
                {retenus.length} {modeDocument ? 'déjà dans le document' : 'rattaché(s)'}
              </span>
              {aCreer.length > 0 && (
                <span className="text-violet-700 font-semibold">
                  {aCreer.length} {modeDocument ? 'à créer' : 'poste(s) créé(s)'}
                </span>
              )}
              {nbAConfirmer > 0 && <span className="text-amber-700 font-semibold">{nbAConfirmer} à confirmer</span>}
              {nbNonRattachees > 0 && <span className="text-red-600 font-semibold">{nbNonRattachees} non rattaché(s)</span>}
              {nbNonChiffres > 0 && <span className="text-zinc-500">{nbNonChiffres} article(s) non chiffré(s)</span>}
              {!modeDocument && <span className="ml-auto font-mono">
                Total de l'offre : <strong>{formatCurrency(totalOffre + totalPostes)}</strong>
                {totalPostes > 0 && (
                  <span className="text-violet-700 ml-2">dont {formatCurrency(totalPostes)} de postes ajoutés</span>
                )}
                {ecartEstimation != null && (
                  <span className={ecartEstimation > 0 ? 'text-red-600 ml-2' : 'text-green-700 ml-2'}>
                    {ecartEstimation > 0 ? '+' : ''}{ecartEstimation.toFixed(1)} % / estimation
                  </span>
                )}
              </span>}
            </div>

            {!modeDocument && doc.lots.length > 1 && (
              <div className="px-5 py-2 border-b border-[var(--tblr-border)] text-xs text-[var(--tblr-muted)] flex flex-wrap items-center gap-x-3 gap-y-1">
                <span>Articles proposés : <strong className="text-[var(--tblr-text)]">{libellePortee}</strong></span>
                <button type="button" className="underline text-[var(--tblr-primary)]" onClick={() => setEtape('fichier')}>
                  Changer de lot
                </button>
                {resultat.horsPortee.length > 0 && (
                  <span role="status">
                    {resultat.horsPortee.length} ligne(s) du fichier chiffrent un autre lot et ne seront pas importées.
                  </span>
                )}
              </div>
            )}

            {!resultat.meta.correspond && !modeDocument && (
              <div className="mx-5 mt-3 px-3 py-2 rounded bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-start gap-2">
                <IconAlertTriangle size={14} className="shrink-0 mt-0.5" />
                <span>
                  Ce fichier ne semble pas issu de la version courante de ce {docLabel}
                  {resultat.meta.version && ` (version ${resultat.meta.version})`}. Vérifiez les
                  rattachements avant de valider.
                </span>
              </div>
            )}

            <div className="flex-1 overflow-auto px-5 py-3">
              <table className="w-full text-xs border-collapse">
                <thead className="sticky top-0 bg-white dark:bg-zinc-900">
                  <tr className="text-left text-zinc-500 border-b border-zinc-200">
                    <th className="py-1.5 pr-2 w-8"></th>
                    <th className="py-1.5 pr-2 w-20">N°</th>
                    <th className="py-1.5 pr-2">Désignation</th>
                    <th className="py-1.5 pr-2 w-14">Unité</th>
                    <th className="py-1.5 pr-2 w-24 text-right">Estim. P.U.</th>
                    <th className="py-1.5 pr-2 w-24 text-right">P.U. remis</th>
                    <th className="py-1.5 pr-2 w-20 text-right">Écart</th>
                    <th className="py-1.5 pr-2 w-24">Rattachement</th>
                  </tr>
                </thead>
                <tbody>
                  {resultat.rapprochements.map((r, i) => {
                    const doitConfirmer = r.confiance === 'basse';
                    const retenu = !doitConfirmer || approxValides.has(i);
                    const ecart = r.prixUnitaire != null && r.estimation > 0
                      ? (r.prixUnitaire - r.estimation) / r.estimation * 100 : null;
                    return (
                      <tr key={i} className={`border-b border-zinc-100 ${retenu ? '' : 'opacity-50'}`}>
                        <td className="py-1 pr-2">
                          {doitConfirmer ? (
                            <input type="checkbox" checked={approxValides.has(i)}
                                   onChange={() => setApproxValides(prev => {
                                     const s = new Set(prev); s.has(i) ? s.delete(i) : s.add(i); return s;
                                   })} />
                          ) : <IconCheck size={13} className="text-green-600" />}
                        </td>
                        <td className="py-1 pr-2 text-zinc-400">{r.articleNumero}</td>
                        <td className="py-1 pr-2">
                          <div className="truncate max-w-[280px]">{r.articleDesignation}</div>
                          {r.alertes.length > 0 && (
                            <div className="text-[0.6875rem] text-amber-700 flex items-center gap-1">
                              <IconAlertTriangle size={10} /> {r.alertes.join(' · ')}
                            </div>
                          )}
                        </td>
                        <td className="py-1 pr-2 text-zinc-500">{r.articleUnite}</td>
                        <td className="py-1 pr-2 text-right font-mono text-zinc-400">
                          {r.estimation > 0 ? formatCurrency(r.estimation) : ''}
                        </td>
                        <td className="py-1 pr-2 text-right font-mono font-medium">
                          {r.prixUnitaire == null
                            ? <span className="text-zinc-300" title="Non chiffré">—</span>
                            : formatCurrency(r.prixUnitaire)}
                        </td>
                        <td className={`py-1 pr-2 text-right font-mono ${ecart == null ? '' : ecart > 0 ? 'text-red-600' : 'text-green-700'}`}>
                          {ecart == null ? '' : `${ecart > 0 ? '+' : ''}${ecart.toFixed(0)} %`}
                        </td>
                        <td className="py-1 pr-2">
                          <span className={`px-1.5 py-0.5 rounded text-[0.6875rem] font-semibold ${CONFIANCE_STYLE[r.confiance] ?? ''}`}>
                            {CONFIANCE_LABEL[r.confiance] ?? r.confiance}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {/* Lignes du fichier sans article : rattachement à la main. */}
              {resultat.nonAppariees.length > 0 && (
                <div className="mt-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <h3 className="text-[0.6875rem] font-semibold uppercase tracking-wider text-zinc-500">
                      {modeDocument ? 'Lignes du fichier absentes du document' : 'Lignes du fichier non rattachées'} ({resultat.nonAppariees.length})
                    </h3>
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={toutCreer}
                              className="px-2 py-1 text-[0.6875rem] rounded border border-violet-300 text-violet-800 hover:bg-violet-50">
                        {modeDocument ? 'Tout créer' : 'Créer un poste pour toutes les lignes non rattachées'}
                      </button>
                      {aCreer.length > 0 && (
                        <button type="button" onClick={defaireCreations}
                                className="px-2 py-1 text-[0.6875rem] rounded border border-zinc-300 text-zinc-600 hover:bg-zinc-50">
                          Défaire les créations
                        </button>
                      )}
                    </div>
                  </div>
                  <table className="w-full text-xs border-collapse">
                    <tbody>
                      {resultat.nonAppariees.map((l, i) => (
                        <tr key={i} className={`border-b border-zinc-100 ${ignorees.has(i) ? 'opacity-40' : manuels.get(i) === CREER ? 'bg-violet-50' : ''}`}>
                          <td className="py-1 pr-2 text-zinc-400 w-20">{l.numero || l.ref}</td>
                          <td className="py-1 pr-2"><div className="truncate max-w-[240px]">{l.designation}</div></td>
                          <td className="py-1 pr-2 w-14 text-zinc-500">{l.unite}</td>
                          <td className="py-1 pr-2 w-24 text-right font-mono">
                            {l.prixUnitaire == null ? '—' : formatCurrency(l.prixUnitaire)}
                          </td>
                          <td className="py-1 pr-2 w-64">
                            <select
                              className="w-full px-1 py-0.5 text-[0.6875rem] border border-zinc-300 rounded"
                              value={manuels.get(i) ?? ''}
                              disabled={ignorees.has(i)}
                              onChange={e => setManuels(prev => {
                                const m = new Map(prev);
                                e.target.value ? m.set(i, e.target.value) : m.delete(i);
                                return m;
                              })}
                            >
                              <option value="">Rattacher à…</option>
                              <option value={CREER}>
                                {modeDocument ? '+ Créer un article' : '+ Créer un poste (non prévu au marché)'}
                              </option>
                              {articlesParLot.map(g => {
                                const options = g.articles.map(a => (
                                  <option key={a.id} value={a.id}>{a.numero} — {a.designation}</option>
                                ));
                                return articlesParLot.length > 1
                                  ? <optgroup key={g.id} label={g.libelle}>{options}</optgroup>
                                  : <React.Fragment key={g.id}>{options}</React.Fragment>;
                              })}
                            </select>
                          </td>
                          <td className="py-1 w-16 text-right">
                            <button
                              className="text-[0.6875rem] text-zinc-400 hover:text-zinc-700 underline"
                              onClick={() => setIgnorees(prev => {
                                const s = new Set(prev); s.has(i) ? s.delete(i) : s.add(i); return s;
                              })}
                            >
                              {ignorees.has(i) ? 'Rétablir' : 'Ignorer'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── Pied de modale ───────────────────────────────────────────────── */}
        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-zinc-200 dark:border-zinc-700">
          <span className="text-[0.6875rem] text-zinc-400">
            {etape === 'rapprochement' && (modeDocument
              ? 'Rien n’est ajouté au document tant que vous n’avez pas validé.'
              : 'Rien n’est enregistré tant que vous n’avez pas validé.')}
          </span>
          <div className="flex items-center gap-2">
            <button onClick={onClose} className="px-3 py-1.5 text-xs rounded border border-zinc-300 hover:bg-zinc-50">
              Annuler
            </button>
            {etape === 'fichier' && accepteDocuments && !fichier ? (
              <button
                onClick={enregistrerDocuments}
                disabled={pieces.length === 0 || !entrepriseNom.trim() || enregistrement || lectureDepot}
                className="px-3 py-1.5 text-xs rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 flex items-center gap-1.5"
              >
                {enregistrement ? <IconLoader2 size={13} className="animate-spin" /> : <IconCheck size={13} />}
                {pieces.length > 1 ? `Enregistrer ${pieces.length} documents` : 'Enregistrer le document'}
              </button>
            ) : etape === 'fichier' ? (
              <button
                onClick={lancerAnalyse}
                disabled={!fichier || (!modeDocument && !entrepriseNom.trim()) || analyse || lectureDepot}
                className="px-3 py-1.5 text-xs rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 flex items-center gap-1.5"
              >
                {analyse ? <IconLoader2 size={13} className="animate-spin" /> : <IconArrowRight size={13} />}
                Analyser le fichier
              </button>
            ) : (
              <button
                onClick={valider}
                disabled={enregistrement || (modeDocument ? aCreer.length === 0 : retenus.length === 0 && aCreer.length === 0)}
                className="px-3 py-1.5 text-xs rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 flex items-center gap-1.5"
              >
                {enregistrement ? <IconLoader2 size={13} className="animate-spin" /> : <IconCheck size={13} />}
                {modeDocument ? `Ajouter ${aCreer.length} article(s) au ${docLabel}` : "Enregistrer l'offre"}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
