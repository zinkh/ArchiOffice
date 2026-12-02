// ── Exports de l'analyse des offres (module ACT) ─────────────────────────────
// Le rapport d'analyse des offres (RAO, PDF) et le comparatif des offres
// (Excel). Mêmes règles que le reste des exports : charte du cabinet, nuances
// de gris, pagination « P1|2 ». Sortis de ACTModule.tsx pour y rester lisibles.
import type { ProjectLot } from '../types';
import type { AgencySettings } from './proposalExport';
import { drawAgencyHeader, drawAgencyFooters, loadLogoDataUrl, tableauGris, TABLEAU_GRIS } from './pdfLetterhead';
import {
  ajouterFeuille, chargerLogo, enregistrerClasseur, nouveauClasseur, FORMAT_EURO, FORMAT_QUANTITE,
  type Cellule, type Colonne,
} from './xlsxLetterhead';
import { LIBELLE_BASE, type BaseQuantites } from './quantitesOffre';
import {
  REPONSE_LABELS, estimationDuLot, reponsesParLot, syntheseConsultes, syntheseRetenues,
  type EntrepriseRao, type LigneConsultee,
} from './actRaoSynthese';
import { colonnesRetenues, orientationJsPdf, resoudreMiseEnPage, type MiseEnPageAct } from './actMiseEnPage';
import { bareme, classerOffres, coefficient, montantReference, totalPonderations, type CritereNote } from './actNotation';
import { construireRaoDetaille, type OffreRaoDetail } from './actRaoDetail';
import type { AnalyseLot, AnalyseOffre } from './actAnalyseDetail';
import type { Negociation } from './actNegociation';

interface OffreExport extends AnalyseOffre {
  id?: string;
  lot_id: string;
  entreprise_id: string;
  montant_base: number;
  note_technique: number;
  /** Points par critère hors prix et valeur technique (voir actNotation.ts). */
  notes_criteres?: Record<string, number>;
  conforme: boolean;
  motif_nc?: string;
  /** Devis partiel : affiché avec son périmètre, jamais pris pour moins-disant ni noté. */
  partielle?: boolean;
  perimetre?: string;
}

interface ComparatifArticleExport {
  code: string;
  titre: string;
  estimatif?: number;
  prix: Record<string, number>;
  is_section_header?: boolean;
  is_subtotal?: boolean;
  ajoute_par?: string;
  /** Propositions d'entreprises rattachées à cet article (leur montant est déjà dans `prix`). */
  propositions?: { entrepriseId: string; entrepriseNom: string; designation: string; montant: number }[];
  unite?: string;
  /** Quantité du document (DPGF ou DQE). */
  quantite?: number;
  /** Entreprises qui ont remis une autre quantité que celle du document. */
  ecartsQuantites?: Record<string, { quantite: number; acceptee: boolean; prixUnitaire: number | null }>;
}

/** Ce que ces exports lisent d'une consultation ; ACTModule en porte davantage. */
export interface ConsultationExport {
  /** Les champs de suivi (lots, DCE transmis, offre reçue...) alimentent la liste des entreprises consultées du RAO. */
  entreprises: EntrepriseRao[];
  criteres: CritereNote[];
  offres: OffreExport[];
  attributions: { lot_id: string; entreprise_id: string; montant: number; directe?: boolean }[];
  comparatif?: { lot_id: string; articles: ComparatifArticleExport[] }[];
  /** Rapport détaillé : offres telles qu'ouvertes, négociations (montants vérifiés), objet du marché et analyses par lot. */
  offres_ouverture?: { lot_id: string; entreprise_id: string; montant_base: number }[];
  negociations?: Negociation[];
  objet?: string;
  analyses_lots?: Record<string, AnalyseLot>;
  /** Estimations saisies par lot (synthèse économique) ; à défaut, l'estimatif du comparatif. */
  synthese?: Record<string, { estimation_pro_base?: number }>;
  /** Base de quantités des montants du comparatif : celle du maître d'œuvre (défaut) ou celles des entreprises. */
  base_quantites?: BaseQuantites;
}

const nomFichier = (s: string) => s.replace(/\s+/g, '_');

const CRITERES_PAR_DEFAUT: CritereNote[] = [
  { id: 'prix', nom: 'Prix (offre financière)', poids: 60 },
  { id: 'tech', nom: 'Valeur technique (mémoire)', poids: 40 },
];

const euros = (n?: number) =>
  n == null ? '—' : new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n).replace(/[  ]/g, ' ');

// ── RAO (PDF) ─────────────────────────────────────────────────────────────────

/** Un poste ajouté par une entreprise le dit dans l'export, où la couleur ne passe pas. */
const titreArticle = (a: { titre: string; ajoute_par?: string; propositions?: { entrepriseNom: string; designation: string }[] }) => {
  if (a.ajoute_par) return `${a.titre} (ajouté par ${a.ajoute_par})`;
  const propositions = (a.propositions ?? []).map(p => `${p.entrepriseNom} : ${p.designation}`);
  return propositions.length ? `${a.titre} (proposition rattachée, ${propositions.join(' ; ')})` : a.titre;
};

export async function generateRAO(
  lots: ProjectLot[],
  consultation: ConsultationExport,
  projectName: string,
  settings: AgencySettings = {},
  lotId?: string,
  miseEnPage?: Partial<MiseEnPageAct>,
): Promise<void> {
  const [{ default: jsPDF }, { default: autoTable }, logo] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
    loadLogoDataUrl(settings.logoUrl),
  ]);
  const mep = resoudreMiseEnPage('rao', miseEnPage);
  const doc = new jsPDF({ orientation: orientationJsPdf(mep), unit: 'mm', format: 'a4' });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const margin = 14;
  const letterhead = { title: "Rapport d'analyse des offres", subtitle: projectName, margin, logo };

  const lotsToAnalyse = lotId
    ? lots.filter(l => l.id === lotId)
    : lots.filter(l => consultation.offres.some(o => o.lot_id === l.id));

  // Le RAO global s'ouvre sur les entreprises consultées et se clôt sur la synthèse des retenues ;
  // le RAO d'un seul lot reste la fiche de ce lot.
  const global = !lotId;
  const avecConsultes = global && consultation.entreprises.length > 0;
  const avecRetenues = global && lots.length > 0 && (consultation.attributions.length > 0 || lotsToAnalyse.length > 0);

  // Avec saut de page, chaque partie ouvre une page neuve ; sans, elle suit la précédente tant qu'il reste
  // assez de place (`bas` : ordonnée où s'arrête le contenu déjà posé).
  let pagesOuvertes = 0;
  let bas = 0;
  const PLACE_MINI = 40;
  // `forcer` : un chapitre qui ouvre toujours une page neuve, quel que soit le réglage des sauts de page.
  const ouvrirPage = (subtitle: string, forcer = false): number => {
    if (pagesOuvertes++ === 0) return drawAgencyHeader(doc, settings, { ...letterhead, subtitle });
    if (!forcer && !mep.sautsDePage && bas + PLACE_MINI < H - 18) return bas + 8;
    doc.addPage();
    return drawAgencyHeader(doc, settings, { ...letterhead, subtitle });
  };
  /** Les tableaux se poursuivent seuls d'une page à l'autre : le contenu suivant part de leur fin. */
  const finTableau = (): number => {
    bas = (doc as any).lastAutoTable?.finalY ?? bas;
    return bas;
  };
  const titreSection = (texte: string, y: number): number => {
    doc.setTextColor(...TABLEAU_GRIS.texte);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.text(texte, margin, y);
    return y + 5;
  };
  // Un montant ne se coupe jamais sur deux lignes : sa colonne prend la largeur de son contenu.
  const MONTANT = { cellWidth: 'wrap' as const, halign: 'right' as const };
  // Colonnes facultatives que l'architecte a masquées : elles ne s'impriment dans aucun des tableaux.
  // L'estimation est un réglage à part : décochée, ses colonnes se masquent comme les autres.
  const avecEstimation = mep.afficherEstimation;
  const masquees = avecEstimation ? mep.colonnesMasquees : [...mep.colonnesMasquees, 'estimation'];
  const estimations = Object.fromEntries(lots.map(l => [l.id, estimationDuLot(l.id, consultation.synthese, consultation.comparatif)]));
  const colConsultes = colonnesRetenues([null, null, 'dce'], masquees);
  const colReponses = colonnesRetenues([null, null, 'lots_chiffres'], masquees);
  const colRetenues = colonnesRetenues([null, null, null, 'estimation', 'estimation', 'moins_disant', 'classement', 'ecart', 'offres'], masquees);
  // Chapitres numérotés ; un paragraphe se met en lignes sur la largeur utile (jamais coupé hors de la page).
  let chapitre = 0;
  const titreChapitre = (texte: string, y: number): number => titreSection(`${++chapitre}. ${texte}`, y);
  const paragraphe = (texte: string, y: number): number => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(...TABLEAU_GRIS.texte);
    const lignes = doc.splitTextToSize(texte, W - 2 * margin) as string[];
    // Un paragraphe qui ne tient plus sous le contenu déjà posé passe sur la page suivante.
    if (y + lignes.length * 4.2 > H - 18) {
      doc.addPage();
      y = drawAgencyHeader(doc, settings, { ...letterhead, subtitle: projectName });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(9);
      doc.setTextColor(...TABLEAU_GRIS.texte);
    }
    doc.text(lignes, margin, y + 1);
    return y + lignes.length * 4.2 + 3;
  };
  const pct = (n: number) => `${n > 0 ? '+' : ''}${(Math.round(n * 10) / 10).toFixed(1).replace('.', ',')} %`;

  if (avecConsultes) {
    const synthese = syntheseConsultes(consultation.entreprises, consultation.offres, lots);
    const nbParLigne = (cellules: (l: LigneConsultee) => string[], col: { filtrer: <T>(l: T[]) => T[] }, nbCol: number) =>
      (mep.classementConsultes === 'lot'
        // Par lot : un intitulé de lot sur toute la largeur, puis ses entreprises ; une entreprise sur plusieurs lots figure sous chacun.
        ? synthese.parLot.flatMap(g => [
          [{ content: g.lot, colSpan: nbCol, styles: { fillColor: TABLEAU_GRIS.groupe, fontStyle: 'bold' as const } }],
          ...g.lignes.map(l => col.filtrer(cellules(l))),
        ])
        : synthese.lignes.map(l => col.filtrer(cellules(l)))) as any[];

    // ── 1. Entreprises consultées ────────────────────────────────────────────
    const lotsConsultes = lots.filter(l => consultation.entreprises.some(e => e.lots_ids?.includes(l.id))).length;
    let y = titreChapitre('Entreprises consultées', ouvrirPage(`${projectName} - Entreprises consultées`));
    y = paragraphe(
      `${synthese.consultees} entreprise${synthese.consultees > 1 ? 's' : ''} consultée${synthese.consultees > 1 ? 's' : ''} sur ${lotsConsultes} lot${lotsConsultes > 1 ? 's' : ''}`
      + (mep.classementConsultes === 'lot' ? ', classées par lot (une entreprise consultée sur plusieurs lots figure sous chacun).' : ', classées par nom.'),
      y,
    );
    autoTable(doc, {
      ...tableauGris(margin),
      startY: y,
      head: [colConsultes.filtrer(['Entreprise', 'Lots consultés', 'DCE transmis le'])],
      body: nbParLigne(l => [l.nom, l.lots, l.dceTransmisLe], colConsultes, colConsultes.filtrer([0, 1, 2]).length),
      styles: { fontSize: 8, textColor: TABLEAU_GRIS.texte, cellPadding: 2 },
      columnStyles: colConsultes.styles({ 0: { cellWidth: mep.orientation === 'portrait' ? 80 : 110 } }),
    });
    finTableau();

    // ── 2. Réponses des entreprises : toujours sur une page neuve ────────────
    const parReponse = (r: LigneConsultee['reponse']) => synthese.lignes.filter(l => l.reponse === r).length;
    const reponses = reponsesParLot(lots, consultation.entreprises, consultation.offres);
    const lotsSansReponse = reponses.filter(r => r.aucuneReponse);
    const taux = synthese.tauxReponse === null ? '' : ` (${synthese.tauxReponse} %)`;
    let y2 = titreChapitre('Réponses des entreprises', ouvrirPage(`${projectName} - Réponses des entreprises`, true));
    y2 = paragraphe(
      `${synthese.ayantRepondu} entreprise${synthese.ayantRepondu > 1 ? 's' : ''} sur ${synthese.consultees} ayant remis une offre${taux} : `
      + `${parReponse('ne_repond_pas')} ne répond${parReponse('ne_repond_pas') > 1 ? 'ent' : ''} pas, `
      + `${parReponse('sans_reponse')} sans réponse, ${parReponse('dce_non_transmis')} DCE non transmis.`
      + (lotsSansReponse.length
        ? ` Lot${lotsSansReponse.length > 1 ? 's' : ''} sans aucune réponse : ${lotsSansReponse.map(r => r.lot).join(' ; ')}.`
        : ' Chaque lot a reçu au moins une réponse.'),
      y2,
    );
    y2 = titreSection(`${chapitre}.1 Réponses par lot`, y2 + 1);
    autoTable(doc, {
      ...tableauGris(margin),
      startY: y2,
      head: [['Lot', 'Consultées', 'Offres\nremises', 'Ne répondent\npas', 'Sans\nréponse', 'DCE non\ntransmis', 'Situation']],
      body: reponses.map(r => [
        r.lot, String(r.consultees), String(r.offres), String(r.neRepondPas), String(r.sansReponse), String(r.dceNonTransmis),
        r.consultees === 0 ? 'Aucune entreprise consultée' : r.aucuneReponse ? 'Aucune réponse' : `${r.offres} offre${r.offres > 1 ? 's' : ''} reçue${r.offres > 1 ? 's' : ''}`,
      ]),
      styles: { fontSize: 8, textColor: TABLEAU_GRIS.texte, cellPadding: 2 },
      columnStyles: { 0: { cellWidth: mep.orientation === 'portrait' ? 62 : 90 }, 1: { halign: 'center' }, 2: { halign: 'center' }, 3: { halign: 'center' }, 4: { halign: 'center' }, 5: { halign: 'center' } },
      // Un lot sans aucune réponse se repère d'un coup d'œil : ligne grisée en gras.
      didParseCell: (data: any) => {
        if (data.section === 'body' && reponses[data.row.index]?.aucuneReponse) {
          data.cell.styles.fontStyle = 'bold';
          data.cell.styles.fillColor = TABLEAU_GRIS.groupe;
        }
      },
    });
    finTableau();

    let y3 = bas + 8;
    if (y3 + 30 > H - 18) {
      doc.addPage();
      y3 = drawAgencyHeader(doc, settings, { ...letterhead, subtitle: `${projectName} - Réponses des entreprises` });
    }
    y3 = titreSection(`${chapitre}.2 Réponse de chaque entreprise`, y3);
    autoTable(doc, {
      ...tableauGris(margin),
      startY: y3,
      head: [colReponses.filtrer(['Entreprise', 'Réponse', 'Lots chiffrés'])],
      body: nbParLigne(l => [l.nom, REPONSE_LABELS[l.reponse], l.lotsAvecOffre], colReponses, colReponses.filtrer([0, 1, 2]).length),
      styles: { fontSize: 8, textColor: TABLEAU_GRIS.texte, cellPadding: 2 },
      columnStyles: colReponses.styles({ 0: { cellWidth: mep.orientation === 'portrait' ? 80 : 110 } }),
    });
    finTableau();
  }

  if (lotsToAnalyse.length === 0 && !avecConsultes) {
    const y = ouvrirPage(projectName);
    doc.setTextColor(...TABLEAU_GRIS.texte);
    doc.setFontSize(11);
    doc.text('Aucun lot avec des offres à analyser.', W / 2, y + 30, { align: 'center' });
  }

  // ── Grille de notation : critères, pondérations et formules, avant l'analyse lot par lot ──
  if (global && lotsToAnalyse.length > 0) {
    const criteres = consultation.criteres.length ? consultation.criteres : CRITERES_PAR_DEFAUT;
    const pPrix = criteres.find(c => c.id === 'prix')?.poids ?? 0;
    const autres = criteres.filter(c => c.id !== 'prix');
    let yg = titreChapitre('Grille de notation', ouvrirPage(`${projectName} - Grille de notation`));
    yg = paragraphe(`Le jugement des offres repose sur ${criteres.length} critère${criteres.length > 1 ? 's' : ''}, pondérés comme suit :`, yg);
    autoTable(doc, {
      ...tableauGris(margin),
      startY: yg,
      head: [['Critère', 'Pondération', 'Barème', 'Coefficient']],
      body: criteres.map(c => (c.id === 'prix'
        ? [c.nom, `${c.poids} %`, 'Formule du prix', '-']
        : [c.nom, `${c.poids} %`, `De 0 à ${bareme(c)}`, String(Math.round(coefficient(c) * 100) / 100).replace('.', ',')])),
      foot: [['Total', `${totalPonderations(criteres)} %`, '', '']],
      styles: { fontSize: 8, textColor: TABLEAU_GRIS.texte, cellPadding: 2 },
      columnStyles: { 1: { halign: 'right' }, 3: { halign: 'right' } },
    });
    yg = finTableau() + 6;
    yg = paragraphe(`Note de prix : (montant de l'offre conforme la moins élevée / montant de l'offre du candidat) x ${pPrix}.`, yg);
    if (autres.length) {
      yg = paragraphe(`Note d'un autre critère : pondération x points obtenus / barème (par exemple 20 % noté sur 5 : coefficient 4). La valeur technique se note sur 100.`, yg);
    }
    yg = paragraphe(`Note globale : somme des notes de chaque critère${totalPonderations(criteres) === 100 ? ', sur 100' : ''}. Le classement suit la note globale décroissante.`, yg);
    paragraphe("Une offre non conforme n'est pas notée (NC). Une offre partielle, qui ne couvre pas tout le lot, n'est ni notée ni classée.", yg);
    bas = Math.max(bas, yg);
  }

  let chapitreLotsOuvert = false;
  let numeroLot = 0;
  lotsToAnalyse.forEach(lot => {
    const intitule = `Lot ${lot.lot_number} : ${lot.lot_title}`;
    const debut = ouvrirPage(`${projectName} - ${intitule}`);
    let y: number;
    if (global) {
      // RAO global : chapitre « Analyse des offres par lot » (ouvert au premier lot), puis chaque lot numéroté.
      y = debut;
      if (!chapitreLotsOuvert) { y = titreChapitre('Analyse des offres par lot', y) + 1; chapitreLotsOuvert = true; }
      numeroLot += 1;
      y = titreSection(`${chapitre}.${numeroLot} ${intitule}`, y);
    } else {
      // RAO d'un lot : une page, l'intitulé est déjà dans l'en-tête.
      y = mep.sautsDePage ? debut : titreSection(intitule, debut + 2);
    }

    const offresLot = consultation.offres.filter(o => o.lot_id === lot.id);
    if (offresLot.length === 0) {
      doc.setTextColor(...TABLEAU_GRIS.texte);
      doc.setFontSize(10);
      if (mep.sautsDePage && !global) doc.text('Aucune offre saisie pour ce lot.', W / 2, y + 30, { align: 'center' });
      else doc.text('Aucune offre saisie pour ce lot.', margin, y + 2);
      bas = y + 6;
      return;
    }

    // Notes et classement : un seul calcul, partagé avec l'écran d'analyse (actNotation.ts). Une offre non conforme ou partielle
    // n'est ni moins-disante, ni notée, ni classée.
    const grille = consultation.criteres.length ? consultation.criteres : CRITERES_PAR_DEFAUT;
    const poidsPrix = grille.find(c => c.id === 'prix')?.poids ?? 0;
    const autresCriteres = grille.filter(c => c.id !== 'prix');
    const minMontant = montantReference(offresLot);
    const notation = classerOffres(offresLot, grille);
    const estimationLot = estimations[lot.id] ?? null;
    const head = [['Entreprise', 'Montant HT', '% / moins-\ndisant', 'Écart à l\'\nestimation', 'Conformité', `Note prix\n(/${poidsPrix})`, ...autresCriteres.map(c => `${c.nom}\n(/${c.poids})`), 'NOTE\nGLOBALE', 'Rang']];
    const body = notation.map(ligne => {
      const offre = ligne.offre;
      const entreprise = consultation.entreprises.find(e => e.id === offre.entreprise_id);
      const partielle = !!offre.partielle;
      const horsNotation = !ligne.notable;
      const symbole = !offre.conforme ? 'NC' : '—';
      return [
        entreprise?.nom || '—',
        euros(offre.montant_base),
        horsNotation ? symbole : `+${(((offre.montant_base - minMontant) / minMontant) * 100).toFixed(1)}%`,
        estimationLot && offre.montant_base > 0 ? pct(((offre.montant_base - estimationLot) / estimationLot) * 100) : '—',
        !offre.conforme ? `Non conforme : ${offre.motif_nc || 'motif non précisé'}`
          : partielle ? `Offre partielle${offre.perimetre ? ` : ${offre.perimetre}` : ''}` : 'Conforme',
        horsNotation ? symbole : (ligne.notePrix ?? 0).toFixed(1),
        ...autresCriteres.map((_, k) => (horsNotation ? symbole : (ligne.criteres[k]?.note ?? 0).toFixed(1))),
        horsNotation ? symbole : (ligne.total ?? 0).toFixed(1),
        ligne.rang === null ? '—' : String(ligne.rang),
      ];
    });

    const colLot = colonnesRetenues(
      [null, null, 'ecart', 'estimation', 'conformite', 'notes', ...autresCriteres.map(() => 'notes'), 'classement', 'classement'],
      masquees,
    );

    // Estimation du lot au-dessus du tableau, quand le réglage l'affiche.
    let departTableau = y;
    if (avecEstimation) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.5);
      doc.setTextColor(...TABLEAU_GRIS.texte);
      doc.text(`Estimation du lot : ${estimationLot ? `${euros(estimationLot)} HT` : 'non renseignée'}`, margin, y + 1);
      departTableau = y + 4;
    }
    autoTable(doc, {
      ...tableauGris(margin),
      startY: departTableau,
      head: head.map(l => colLot.filtrer(l)),
      body: body.map(l => colLot.filtrer(l)),
      styles: { fontSize: mep.orientation === 'portrait' ? 6.5 : 7.5, textColor: TABLEAU_GRIS.texte, cellPadding: mep.orientation === 'portrait' ? 1.2 : 2 },
      columnStyles: colLot.styles({
        0: { cellWidth: mep.orientation === 'portrait' ? 32 : 40 }, 1: MONTANT,
        4: { cellWidth: mep.orientation === 'portrait' ? 24 : 34 },
      }),
    });
    finTableau();

    const attribution = consultation.attributions.find(a => a.lot_id === lot.id);
    if (attribution) {
      const entreprise = consultation.entreprises.find(e => e.id === attribution.entreprise_id);
      let finalY = bas + 6;
      // Le bandeau ne se coupe pas : sans place sous le tableau, il passe sur la page suivante.
      if (finalY + 10 > H - 18) {
        doc.addPage();
        finalY = drawAgencyHeader(doc, settings, { ...letterhead, subtitle: `${projectName} - ${intitule}` });
      }
      doc.setFillColor(...TABLEAU_GRIS.groupe);
      doc.rect(margin, finalY, W - 2 * margin, 10, 'F');
      doc.setTextColor(...TABLEAU_GRIS.texte);
      doc.setFontSize(9);
      doc.setFont('helvetica', 'bold');
      const [ligne] = doc.splitTextToSize(`LOT ATTRIBUÉ À : ${entreprise?.nom || '—'} — ${euros(attribution.montant)} HT`, W - 2 * margin - 6) as string[];
      doc.text(ligne ?? '', margin + 3, finalY + 6.5);
      bas = finalY + 10;
    }
  });

  if (avecRetenues) {
    const retenues = syntheseRetenues(lots, consultation.entreprises, consultation.offres, consultation.attributions, estimations);
    // Chapitre toujours sur une page neuve.
    const y = paragraphe(
      `${retenues.lotsAttribues} lot${retenues.lotsAttribues > 1 ? 's' : ''} avec une offre pressentie sur ${retenues.totalLots}.`,
      titreChapitre('Synthèse des offres pressenties', ouvrirPage(`${projectName} - Synthèse des offres pressenties`, true)),
    );
    const montant = (n: number | null) => (n == null ? '-' : euros(n));
    autoTable(doc, {
      ...tableauGris(margin),
      startY: y,
      head: [colRetenues.filtrer(['Lot', 'Entreprise pressentie', 'Montant HT', 'Estimation HT', 'Écart à l\'estimation', 'Moins-disant', 'Rang', 'Écart', 'Offres / consultées'])],
      body: retenues.lignes.map(l => colRetenues.filtrer([
        l.lot,
        l.retenue ?? 'Aucune offre pressentie',
        montant(l.montant),
        l.estimation === null ? '-' : euros(l.estimation),
        l.ecartEstimationPct === null ? '-' : pct(l.ecartEstimationPct),
        l.moinsDisant ? `${l.moinsDisant.nom}\n${euros(l.moinsDisant.montant)}` : '-',
        l.directe && l.retenue ? 'Directe' : l.rang === null ? '-' : l.rang === 1 ? '1 (moins-disant)' : String(l.rang),
        l.ecartMoinsDisantPct === null ? '-' : `${l.ecartMoinsDisantPct > 0 ? '+' : ''}${String(l.ecartMoinsDisantPct).replace('.', ',')} %`,
        `${l.offres} / ${l.consultees}`,
      ])),
      foot: [colRetenues.filtrer(['Total pressenti HT', '', euros(retenues.totalRetenuHT),
        retenues.totalEstimationAttribues === null ? '' : euros(retenues.totalEstimationAttribues),
        retenues.totalEstimationAttribues ? pct(((retenues.totalRetenuHT - retenues.totalEstimationAttribues) / retenues.totalEstimationAttribues) * 100) : '',
        '', '', '', ''])],
      styles: { fontSize: mep.orientation === 'portrait' ? 6.5 : 8, textColor: TABLEAU_GRIS.texte, cellPadding: mep.orientation === 'portrait' ? 1.2 : 2 },
      // En vertical, les colonnes de chiffres prennent leur contenu et laissent la place aux noms (lot, entreprise, moins-disant).
      columnStyles: colRetenues.styles(mep.orientation === 'portrait'
        ? { 0: { cellWidth: 30 }, 1: { cellWidth: 26 }, 2: MONTANT, 3: MONTANT, 4: MONTANT, 5: { cellWidth: 36 }, 6: { cellWidth: 'wrap' as const }, 7: MONTANT, 8: { cellWidth: 'wrap' as const } }
        : { 0: { cellWidth: 60 }, 2: MONTANT, 3: MONTANT, 4: MONTANT, 7: MONTANT }),
    });
    finTableau();
  }

  drawAgencyFooters(doc, settings, letterhead);
  doc.save(`RAO_${nomFichier(projectName)}_${lotId ? `Lot${lotId}` : 'Global'}.pdf`);
}

// ── RAO détaillé (PDF ou Word) ────────────────────────────────────────────────

export type FormatRao = 'pdf' | 'word';

/**
 * Version DÉTAILLÉE du rapport : présentation de la consultation, analyse de chaque offre avec ses commentaires et ses notes
 * par critère, classement après analyse, propositions de la maîtrise d'œuvre. Même contenu en PDF et en Word (blocs de
 * `actRaoDetail.ts`) ; la version synthétique reste `generateRAO`.
 */
export async function generateRAODetaille(
  lots: ProjectLot[],
  consultation: ConsultationExport,
  projectName: string,
  settings: AgencySettings = {},
  format: FormatRao = 'pdf',
  miseEnPage?: Partial<MiseEnPageAct>,
): Promise<void> {
  const mep = resoudreMiseEnPage('rao_detaille', miseEnPage);
  const rao = construireRaoDetaille({
    projectName,
    objet: consultation.objet,
    lots,
    entreprises: consultation.entreprises,
    offres: consultation.offres as OffreRaoDetail[],
    offresOuverture: consultation.offres_ouverture,
    negociations: consultation.negociations,
    criteres: consultation.criteres,
    attributions: consultation.attributions,
    analysesLots: consultation.analyses_lots,
    synthese: consultation.synthese,
    comparatif: consultation.comparatif,
    afficherEstimation: mep.afficherEstimation,
    sautsDePage: mep.sautsDePage,
  });
  const nom = `RAO_${nomFichier(projectName)}_Detaille`;
  if (format === 'word') {
    const [{ construireDocxRaoDetaille }, { saveAs }] = await Promise.all([import('./actRaoDetailDocx'), import('file-saver')]);
    saveAs(await construireDocxRaoDetaille(rao, projectName, settings, mep), `${nom}.docx`);
    return;
  }
  const { dessinerRaoDetaillePdf } = await import('./actRaoDetailPdf');
  (await dessinerRaoDetaillePdf(rao, projectName, settings, mep)).save(`${nom}.pdf`);
}

// ── Comparatif des offres (Excel) ─────────────────────────────────────────────

const cellule = (v: number | undefined | null): Cellule => (v == null ? '' : v);

/** Une quantité remise par une entreprise et différente de celle du document, prête à être tabulée. */
export interface LigneEcartQuantite {
  lot: string;
  entrepriseId: string;
  entreprise: string;
  code: string;
  titre: string;
  unite: string;
  quantiteDocument: number;
  quantiteEntreprise: number;
  ecart: number;
  prixUnitaire: number | null;
  /** (quantité entreprise - quantité du document) x P.U. ; null sans prix chiffré. */
  effet: number | null;
  acceptee: boolean;
}

/**
 * Les quantités changées par les entreprises, dans l'ordre des lots, puis du plus lourd en euros au plus léger
 * (les postes sans prix en dernier). Le document n'est jamais modifié : ces lignes ne font que les rapporter.
 */
export function lignesEcartsQuantites(
  lots: Array<{ id: string; lot_number: string; lot_title: string }>,
  comparatif: NonNullable<ConsultationExport['comparatif']>,
  entreprises: Array<{ id: string; nom: string }>,
): LigneEcartQuantite[] {
  const sortie: LigneEcartQuantite[] = [];
  for (const lot of lots) {
    const lignes: LigneEcartQuantite[] = [];
    for (const a of comparatif.find(c => c.lot_id === lot.id)?.articles ?? []) {
      if (!a.ecartsQuantites) continue;
      for (const e of entreprises) {
        const ec = a.ecartsQuantites[e.id];
        if (!ec) continue;
        const doc = a.quantite ?? 0;
        lignes.push({
          lot: `Lot ${lot.lot_number} - ${lot.lot_title}`, entrepriseId: e.id, entreprise: e.nom, code: a.code || '', titre: a.titre,
          unite: a.unite ?? '', quantiteDocument: doc, quantiteEntreprise: ec.quantite, ecart: ec.quantite - doc,
          prixUnitaire: ec.prixUnitaire, effet: ec.prixUnitaire != null ? (ec.quantite - doc) * ec.prixUnitaire : null, acceptee: ec.acceptee,
        });
      }
    }
    lignes.sort((x, y) => {
      if ((x.effet == null) !== (y.effet == null)) return x.effet == null ? 1 : -1;
      return Math.abs(y.effet ?? 0) - Math.abs(x.effet ?? 0) || x.code.localeCompare(y.code, 'fr', { numeric: true });
    });
    sortie.push(...lignes);
  }
  return sortie;
}


// ── Codes couleur du comparatif Excel : des DONNÉES, donc les seules couleurs admises par la charte ──
/** Un P.U. s'écarte « anormalement » de l'estimation au-delà de ce seuil (même règle que le comparatif à l'écran). */
const SEUIL_ECART_PU = 0.15;
const FORMAT_ECART = '+0.0%;-0.0%;0.0%';
const COULEURS_ENTREPRISES = [
  'FF2F5597', 'FFC55A11', 'FF548235', 'FF7030A0', 'FF1F7A7A', 'FFA52A2A',
  'FFBF8F00', 'FF5B6B7B', 'FFB03A6F', 'FF3B5BA5', 'FF6B8E23', 'FF8B4513',
];
const CODE_COULEUR = {
  haut: { fond: 'FFFFC7CE', texte: 'FF9C0006', legende: 'P.U. anormalement haut (plus de 15 % au-dessus de l\'estimation)' },
  bas: { fond: 'FFFFEB9C', texte: 'FF7F6000', legende: 'P.U. anormalement bas (plus de 15 % sous l\'estimation)' },
  manquant: { fond: 'FFD9D9D9', texte: 'FF595959', legende: 'Prix manquant (l\'entreprise n\'a pas chiffré ce poste)' },
  quantite: { fond: 'FFBDD7EE', texte: 'FF1F3864', legende: 'Quantité modifiée par l\'entreprise' },
  ajout: { fond: 'FFE4DFEC', texte: 'FF3F3151', legende: 'Poste ajouté ou proposition de l\'entreprise' },
} as const;
type CodeCouleur = keyof typeof CODE_COULEUR;

const couleurEntreprise = (rang: number) => COULEURS_ENTREPRISES[rang % COULEURS_ENTREPRISES.length];

function peindreCellule(cell: { fill: unknown; font: unknown }, code: CodeCouleur, gras = false): void {
  const { fond, texte } = CODE_COULEUR[code];
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fond } };
  cell.font = { ...(cell.font as object), color: { argb: texte }, bold: gras };
}

/** Entête d'entreprise : fond de sa couleur, texte blanc, sur toutes ses colonnes. */
function colorerEntete(ws: any, ligneEntete: number, premiereColonne: number, nbColonnes: number, argb: string): void {
  const row = ws.getRow(ligneEntete);
  for (let c = premiereColonne; c < premiereColonne + nbColonnes; c++) {
    const cell = row.getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb } };
    cell.font = { ...(cell.font as object), bold: true, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  }
}

export interface LecturePrixUnitaire {
  quantite: number | null;
  prixUnitaire: number | null;
  ecart: number | null;
  code?: CodeCouleur;
}

/**
 * Lecture d'un article chez une entreprise : quantité retenue, P.U. et écart à l'estimation.
 * `estimeePU` est le P.U. de l'estimation ; un poste sans quantité (forfait) se compare montant contre montant.
 * Logique pure : tout le code couleur du comparatif en dépend.
 */
export function lirePrixUnitaire(
  article: ComparatifArticleExport,
  entrepriseId: string,
  seuil = SEUIL_ECART_PU,
): LecturePrixUnitaire {
  const qDoc = article.quantite && article.quantite > 0 ? article.quantite : null;
  const diviseurDoc = qDoc ?? 1;
  const estimeePU = article.estimatif && article.estimatif > 0 ? article.estimatif / diviseurDoc : null;
  const prix = article.prix[entrepriseId];
  const ec = article.ecartsQuantites?.[entrepriseId];
  const quantite = ec ? ec.quantite : qDoc;
  const prixUnitaire = ec ? ec.prixUnitaire : typeof prix === 'number' ? prix / diviseurDoc : null;
  if (prixUnitaire == null) {
    return { quantite, prixUnitaire: null, ecart: null, code: typeof prix === 'number' ? undefined : 'manquant' };
  }
  const ecart = estimeePU ? prixUnitaire / estimeePU - 1 : null;
  const code: CodeCouleur | undefined = ecart == null ? undefined : ecart > seuil ? 'haut' : ecart < -seuil ? 'bas' : undefined;
  return { quantite, prixUnitaire, ecart, code };
}

export async function generateComparatifExcel(
  lots: ProjectLot[],
  consultation: ConsultationExport,
  projectName: string,
  settings: AgencySettings = {},
): Promise<void> {
  const [wb, logo] = await Promise.all([nouveauClasseur(), chargerLogo(settings)]);
  const entreprises = consultation.entreprises;
  const comparatif = consultation.comparatif ?? [];
  const base = consultation.base_quantites ?? 'moe';
  const ecarts = lignesEcartsQuantites(lots, comparatif, entreprises);

  // ── Entreprises ayant remis une offre, lot par lot ─────────────────────────
  // Une entreprise consultée qui n'a rien remis sur un lot n'a pas de colonne dans l'onglet de ce lot.
  const offreDuLot = (lotId: string, entrepriseId: string) =>
    consultation.offres.find(o => o.lot_id === lotId && o.entreprise_id === entrepriseId);
  const aRemisOffre = (lotId: string, entrepriseId: string): boolean => {
    const offre = offreDuLot(lotId, entrepriseId);
    if (offre && offre.montant_base > 0) return true;
    return (comparatif.find(c => c.lot_id === lotId)?.articles ?? [])
      .some(a => !a.is_section_header && !a.is_subtotal && typeof a.prix[entrepriseId] === 'number');
  };
  const offrantsDuLot = (lotId: string) => entreprises.filter(e => aRemisOffre(lotId, e.id));
  const lotsAvecOffre = lots.filter(l => offrantsDuLot(l.id).length > 0);
  const subtitle = ecarts.length ? `${projectName} - Base de comparaison : ${LIBELLE_BASE[base]}` : projectName;

  // ── Récapitulatif : un lot par ligne, une colonne par entreprise ayant remis une offre ──
  const offrantsRecap = entreprises.filter(e => lots.some(l => aRemisOffre(l.id, e.id)));
  const recap = ajouterFeuille(wb, {
    nom: 'Récapitulatif', settings, logo,
    title: 'Comparatif des offres - Récapitulatif',
    subtitle,
    colonnes: [
      { header: 'Lot', width: 45 },
      { header: 'Estimatif HT (€)', width: 16, align: 'right', numFmt: FORMAT_EURO },
      ...offrantsRecap.map(e => ({ header: e.nom, width: 18, align: 'right' as const, numFmt: FORMAT_EURO })),
    ],
  });
  offrantsRecap.forEach(e => {
    const col = 3 + offrantsRecap.indexOf(e);
    colorerEntete(recap.ws, recap.entete, col, 1, couleurEntreprise(entreprises.indexOf(e)));
  });
  for (const lot of lots) {
    recap.ligne([
      `Lot ${lot.lot_number} - ${lot.lot_title}`,
      cellule(estimationDuLot(lot.id, consultation.synthese, comparatif)),
      ...offrantsRecap.map(e => (aRemisOffre(lot.id, e.id) ? cellule(offreDuLot(lot.id, e.id)?.montant_base || undefined) : '')),
    ]);
  }

  // ── Un onglet par lot, avec les seules entreprises ayant remis une offre ───
  const noms = new Set<string>(['récapitulatif']);
  for (const lot of lotsAvecOffre) {
    const offrants = offrantsDuLot(lot.id);
    // Les noms d'onglet sont uniques et limités à 31 caractères.
    const base31 = `Lot ${lot.lot_number} - ${lot.lot_title}`.substring(0, 31).replace(/[\\/:*?[\]]/g, '_');
    let nom = base31;
    for (let n = 2; noms.has(nom.toLowerCase()); n++) nom = `${base31.substring(0, 28)} ${n}`;
    noms.add(nom.toLowerCase());

    const NB = 4; // Qté, P.U., Écart, Montant par entreprise
    const PREMIERE = 7;
    const f = ajouterFeuille(wb, {
      nom, settings, logo,
      title: `Lot ${lot.lot_number} - ${lot.lot_title}`,
      subtitle: `Comparatif des offres - ${subtitle}`,
      colonnes: [
        { header: 'Code', width: 12 },
        { header: 'Titre', width: 45 },
        { header: 'U', width: 6 },
        { header: 'Qté document', width: 11, align: 'right', numFmt: FORMAT_QUANTITE },
        { header: 'P.U. estimé HT', width: 13, align: 'right', numFmt: FORMAT_EURO },
        { header: 'Estimatif HT (€)', width: 15, align: 'right', numFmt: FORMAT_EURO },
        ...offrants.flatMap(e => [
          { header: `${e.nom}\nQté`, width: 10, align: 'right' as const, numFmt: FORMAT_QUANTITE },
          { header: `${e.nom}\nP.U. HT`, width: 13, align: 'right' as const, numFmt: FORMAT_EURO },
          { header: `${e.nom}\nÉcart / estimation`, width: 11, align: 'right' as const, numFmt: FORMAT_ECART },
          { header: `${e.nom}\nMontant HT`, width: 15, align: 'right' as const, numFmt: FORMAT_EURO },
        ]),
      ],
    });
    f.ws.getRow(f.entete).height = 42;
    offrants.forEach((e, i) => colorerEntete(f.ws, f.entete, PREMIERE + i * NB, NB, couleurEntreprise(entreprises.indexOf(e))));

    const cl = comparatif.find(c => c.lot_id === lot.id);
    const vides = offrants.flatMap((): Cellule[] => ['', '', '', '']);
    const codesUtilises = new Set<CodeCouleur>();
    for (const article of cl?.articles ?? []) {
      if (article.is_section_header) {
        f.ligne([article.code || '', article.titre, '', '', '', '', ...vides], { gras: true, fond: 'doux' });
        continue;
      }
      if (article.is_subtotal) {
        f.ligne(['', article.titre, '', '', '', cellule(article.estimatif),
          ...offrants.flatMap(e => ['', '', '', cellule(article.prix[e.id])])], { gras: true });
        continue;
      }
      const qDoc = article.quantite && article.quantite > 0 ? article.quantite : null;
      const estimeePU = article.estimatif && article.estimatif > 0 ? article.estimatif / (qDoc ?? 1) : null;
      // Un poste ajouté par une entreprise n'a pas d'estimation : les autres n'ont pas à être signalées « manquantes ».
      const poste = article.ajoute_par ? entreprises.find(e => e.nom === article.ajoute_par) : undefined;
      const lectures = offrants.map(e => (article.ajoute_par ? null : lirePrixUnitaire(article, e.id)));
      f.ligne([
        article.code || '', titreArticle(article), article.unite ?? '', cellule(qDoc), cellule(estimeePU), cellule(article.estimatif),
        ...offrants.flatMap((e, i) => {
          const l = lectures[i];
          if (!l) return ['', '', '', cellule(article.prix[e.id])];
          return [cellule(l.quantite), l.code === 'manquant' ? 'Manquant' : cellule(l.prixUnitaire), cellule(l.ecart), cellule(article.prix[e.id])];
        }),
      ]);
      const row = f.ws.lastRow!;
      if (poste) {
        peindreCellule(row.getCell(2), 'ajout'); codesUtilises.add('ajout');
      }
      offrants.forEach((e, i) => {
        const debut = PREMIERE + i * NB;
        if (article.ajoute_par) {
          if (poste && poste.id === e.id) { peindreCellule(row.getCell(debut + 3), 'ajout'); }
          return;
        }
        const l = lectures[i]!;
        if (l.code === 'manquant') { peindreCellule(row.getCell(debut + 1), 'manquant'); codesUtilises.add('manquant'); }
        else if (l.code) {
          peindreCellule(row.getCell(debut + 1), l.code, true);
          peindreCellule(row.getCell(debut + 2), l.code, true);
          codesUtilises.add(l.code);
        }
        if (article.ecartsQuantites?.[e.id] && article.ecartsQuantites[e.id].quantite !== (qDoc ?? undefined)) {
          peindreCellule(row.getCell(debut), 'quantite', true); codesUtilises.add('quantite');
        }
        if (article.propositions?.some(p => p.entrepriseId === e.id)) {
          peindreCellule(row.getCell(debut + 3), 'ajout'); codesUtilises.add('ajout');
        }
      });
      if (poste) codesUtilises.add('ajout');
    }
    const estimationLot = estimationDuLot(lot.id, consultation.synthese, comparatif);
    f.total(['', 'Total du lot HT', '', '', '', cellule(estimationLot),
      ...offrants.flatMap(e => {
        const montant = offreDuLot(lot.id, e.id)?.montant_base || undefined;
        return ['', '', estimationLot && montant ? montant / estimationLot - 1 : '', cellule(montant)];
      })]);
    // Légende : seulement les codes qui apparaissent dans cet onglet.
    if (codesUtilises.size) {
      f.vide();
      f.ligne(['Légende'], { gras: true });
      for (const code of Object.keys(CODE_COULEUR) as CodeCouleur[]) {
        if (!codesUtilises.has(code)) continue;
        f.ligne(['', CODE_COULEUR[code].legende]);
        peindreCellule(f.ws.lastRow!.getCell(2), code);
      }
    }
  }

  // ── Quantités modifiées par les entreprises ────────────────────────────────
  if (ecarts.length) {
    const q = ajouterFeuille(wb, {
      nom: 'Quantités modifiées', settings, logo,
      title: 'Quantités modifiées par les entreprises',
      subtitle: `${projectName} - Base de comparaison : ${LIBELLE_BASE[base]}`,
      colonnes: [
        { header: 'Entreprise', width: 28 },
        { header: 'Code', width: 12 },
        { header: 'Désignation', width: 45 },
        { header: 'U', width: 7 },
        { header: 'Qté document', width: 14, align: 'right', numFmt: FORMAT_QUANTITE },
        { header: 'Qté entreprise', width: 14, align: 'right', numFmt: FORMAT_QUANTITE },
        { header: 'Écart', width: 12, align: 'right', numFmt: FORMAT_QUANTITE },
        { header: 'P.U. HT (€)', width: 14, align: 'right', numFmt: FORMAT_EURO },
        { header: 'Effet HT (€)', width: 16, align: 'right', numFmt: FORMAT_EURO },
        { header: 'Acceptée', width: 11 },
      ],
    });
    let lotCourant = '';
    for (const l of ecarts) {
      if (l.lot !== lotCourant) { lotCourant = l.lot; q.ligne([l.lot, '', '', '', '', '', '', '', '', ''], { gras: true, fond: 'groupe' }); }
      q.ligne([l.entreprise, l.code, l.titre, l.unite, l.quantiteDocument, l.quantiteEntreprise, l.ecart, cellule(l.prixUnitaire), cellule(l.effet), l.acceptee ? 'Oui' : 'Non']);
    }
    q.vide();
    q.ligne(['Le DPGF (ou DQE) n\'est jamais modifié : une quantité acceptée ne change que l\'offre de l\'entreprise.'], { fusionner: true });
  }

  await enregistrerClasseur(wb, `Comparatif_${nomFichier(projectName)}.xlsx`);
}
