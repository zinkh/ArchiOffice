// ── Export du CCTP (PDF et Word) ─────────────────────────────────────────────
// Le CCTP est le même arbre que le DPGF (lots > chapitres > articles) lu par
// son texte technique : `cctpDescription`. Pas de quantité ni de prix, qui
// relèvent du DPGF. Deux usages :
//   - l'opération complète : chaque article dit à quels bâtiments il s'applique ;
//   - un CCTP par bâtiment : seuls ses articles (`cctpPourBatiment`).
// Charte du cabinet : en-tête avec logo, pied de page avec adresse et mentions,
// pagination « P1|2 », nuances de gris. jsPDF et docx sont chargés à la demande.
import { wordAvecProprietes } from './documentProperties';
import type { Batiment, DPGF, ImageArticle, Ligne } from '../types/dpgf';
import { imagesDeLigne } from './cctpImages';
import { estPhoto } from './fichePhoto';
import { enregistrerPdf, type Sortie } from './exportSortie';
import type { AgencySettings } from './proposalExport';
import { partnerLogosParagraph } from './docxPartnerLogos';
import { docxSectionChrome } from './docxRunningHeader';
import { drawAgencyFooters, piedDePageDocument, piedDePageMandataire, ENTETE_REDUIT_BAS, loadLogoDataUrl, reglagesEntete } from './pdfLetterhead';
import { chargerPhotoCouverture, donneesPageDeGarde, drawPageDeGardePdf, pageDeGardeDocx, type CouvertureOptions } from './pageDeGarde';
import { batimentsDeLigne, batimentsDuNoeud, batimentsParOrdre, cctpPourBatiment } from './batimentsArticles';
import { libellesLots, resoudreVariables, type ContexteCctp, type NoeudCctp } from './cctpVariables';
import { ORIENTATION_CCTP, orientationPdf, suffixeLot, type Orientation } from './exportOrientation';
import { mettreEnLignes, paragraphesRiches, type StyleRiche } from './cctpRichText';
import { textePdf } from './pdfTexte';
import { installerLiberationSans, POLICE_LIBERATION } from './pdfPolice';

/** Fiches rappelées sous l'article : les photos (descriptions pour l'IA) n'en sont pas. */
const fichesRappelees = (l: Ligne): string[] => (l.fichesTechniques ?? [])
  .filter(f => !estPhoto(f.nom))
  .map((f, i) => (f.anonymiser ? `Fiche technique ${i + 1} (marque non citée)` : f.nom))
  .filter(Boolean);

export interface CctpBloc {
  niveau: number;          // 1 lot, 2 chapitre, 3+ article et sous-articles
  numero: string;
  titre: string;
  texte: string;
  localisation?: string;
  /** Illustrations de l'article, imprimées sous son texte. */
  images?: ImageArticle[];
  /** Noms des fiches techniques du poste, rappelés sous son titre. */
  fiches?: string[];
  /** Bâtiments concernés (opération complète seulement). */
  batiments?: string[];
}

export interface CctpExportOptions {
  projectName?: string;
  settings: AgencySettings;
  /** CCTP d'un seul bâtiment ; absent, l'opération complète. */
  batiment?: Batiment;
  /** Données de l'opération pour les textes automatiques ({{operation}}, {{adresse}}...). */
  contexte?: ContexteCctp;
  /** Destination du fichier ; absente, il est téléchargé. */
  sortie?: Sortie;
  /** Orientation de la page A4 ; absente, vertical. */
  orientation?: Orientation;
  /** Export d'un seul lot : il figure dans le titre et le nom du fichier. */
  lot?: { numero: string; titre: string };
  /** Page de garde : photo du projet, adresse, maître d'ouvrage, numéro d'affaire. */
  couverture?: CouvertureOptions;
}

/** Données de la page de garde du CCTP exporté. */
async function pageDeGardeCctp(doc: DPGF, opts: CctpExportOptions) {
  const photo = await chargerPhotoCouverture(opts.couverture?.imageUrl);
  return donneesPageDeGarde({
    operation: opts.projectName, titreDocument: doc.titre, intitule: SOUS_TITRE,
    precision: [opts.batiment ? libelleBatiment(opts.batiment) : '', opts.lot ? suffixeLot(opts.lot) : ''].filter(Boolean).join(' · ') || undefined,
    version: doc.version, dateCreation: doc.dateCreation, couverture: opts.couverture, photo,
  });
}

/** #rrggbb vers [r, g, b] ; une couleur illisible rend le repli. */
function hexVersRgb(hex: string | undefined, repli: [number, number, number]): [number, number, number] {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex ?? '');
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : repli;
}

const libelleBatiment = (b: Batiment) => (b.libelle ? `${b.code} ${b.libelle}` : b.code);

/**
 * Le contenu à imprimer, à plat et dans l'ordre. Un article mentionne ses
 * bâtiments seulement dans le CCTP de l'opération complète d'une opération à
 * plusieurs bâtiments : dans le CCTP d'un bâtiment, la mention serait redite
 * à chaque article.
 */
export function cctpBlocs(doc: DPGF, batimentId?: string, contexte: ContexteCctp = {}): CctpBloc[] {
  const source = batimentId ? cctpPourBatiment(doc, batimentId) : doc;
  const mention = !batimentId && !!doc.multiBatiments;
  const parId = new Map((doc.batiments ?? []).map(b => [b.id, b]));
  const ordre = new Map(batimentsParOrdre(doc.batiments).map((b, i) => [b.id, i]));
  const blocs: CctpBloc[] = [];
  const date = new Date();
  // La liste des lots suit le document exporté (un CCTP par bâtiment : ses seuls lots).
  const contexteComplet: ContexteCctp = { ...contexte, lots: contexte.lots ?? libellesLots(source.lots) };
  const texte = (v: string | undefined, n: NoeudCctp) => resoudreVariables((v ?? '').trim(), contexteComplet, n, date);
  const libelles = (ids: string[]) => ids
    .filter(id => parId.has(id))
    .sort((a, b) => (ordre.get(a) ?? 0) - (ordre.get(b) ?? 0))
    .map(id => libelleBatiment(parId.get(id)!));

  const batimentCible = batimentId && parId.has(batimentId) ? [libelleBatiment(parId.get(batimentId)!)] : undefined;
  const concernes = (ids: string[]) => batimentCible ?? libelles(ids);

  const articles = (lignes: Ligne[], niveau: number, noeud: NoeudCctp, herite?: string) => lignes.forEach(l => {
    const enfants = !!l.children?.length;
    const ids = batimentsDeLigne(l, herite);
    const n: NoeudCctp = { ...noeud, articleNumero: l.numero, articleDesignation: l.designation, localisation: l.localisation, batiments: concernes(ids) };
    blocs.push({
      niveau, numero: l.numero, titre: l.designation, texte: texte(l.cctpDescription, n),
      localisation: texte(l.localisation, n) || undefined,
      images: imagesDeLigne(l).length ? imagesDeLigne(l) : undefined,
      // Une fiche anonymisée ne donne pas son nom de fichier (il porte souvent la marque).
      fiches: fichesRappelees(l).length ? fichesRappelees(l) : undefined,
      batiments: mention && !enfants && libelles(ids).length ? libelles(ids) : undefined,
    });
    if (enfants) articles(l.children!, niveau + 1, noeud, l.batimentId ?? herite);
  });

  for (const lot of source.lots) {
    const idsLot = batimentsDuNoeud(lot);
    const nLot: NoeudCctp = { lotNumero: lot.numero, lotTitre: lot.titre, batiments: concernes(idsLot) };
    // Un lot sans chapitre porte ses bâtiments lui-même.
    blocs.push({
      niveau: 1, numero: lot.numero, titre: lot.titre, texte: texte((lot as { cctpDescription?: string }).cctpDescription, nLot),
      batiments: mention && !lot.chapitres.length && libelles(idsLot).length ? libelles(idsLot) : undefined,
    });
    for (const chap of lot.chapitres) {
      const idsChap = batimentsDuNoeud(chap, idsLot);
      const nChap: NoeudCctp = { ...nLot, chapitreNumero: chap.numero, chapitreTitre: chap.titre, batiments: concernes(idsChap) };
      blocs.push({
        niveau: 2, numero: chap.numero, titre: chap.titre, texte: texte(chap.cctpDescription, nChap),
        // Un chapitre sans article (prescriptions générales) porte ses bâtiments lui-même.
        batiments: mention && !chap.lignes.length && libelles(idsChap).length ? libelles(idsChap) : undefined,
      });
      articles(chap.lignes, 3, nChap, chap.batimentId ?? lot.batimentId);
    }
  }
  return blocs;
}

export function cctpTitre(opts: Pick<CctpExportOptions, 'batiment' | 'lot'>): string {
  return ['CCTP', opts.batiment ? libelleBatiment(opts.batiment) : '', opts.lot ? suffixeLot(opts.lot) : ''].filter(Boolean).join(' · ');
}

export function cctpNomFichier(opts: Pick<CctpExportOptions, 'projectName' | 'batiment' | 'lot'>, ext: 'pdf' | 'docx'): string {
  const morceaux = ['CCTP', opts.projectName, opts.batiment?.code, opts.lot ? suffixeLot(opts.lot) : ''].filter(Boolean) as string[];
  const nom = morceaux.join('_').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/_+/g, '_');
  return `${nom}.${ext}`;
}

const SOUS_TITRE = 'Cahier des clauses techniques particulières';
const GRIS_TEXTE: [number, number, number] = [17, 24, 39];
const GRIS_DOUX: [number, number, number] = [107, 114, 128];

// ── Illustrations ────────────────────────────────────────────────────────────
// Chargées une fois avant la mise en page (réduites à 1000 px : assez pour une
// vignette de 70 mm). Une image illisible est sautée, jamais bloquante.
type ImageChargee = { dataUrl: string; width: number; height: number };

async function chargerImages(blocs: CctpBloc[]): Promise<Map<string, ImageChargee>> {
  const urls = [...new Set(blocs.flatMap(b => (b.images ?? []).map(i => i.fileUrl)))];
  if (!urls.length) return new Map();
  // Chargé à la demande : planRender embarque pdf.js, inutile à un CCTP sans image.
  const { loadPhotoDataUrl } = await import('./planRender');
  const charges = await Promise.all(urls.map(async u => [u, await loadPhotoDataUrl(u, 1000)] as const));
  return new Map(charges.filter((c): c is readonly [string, ImageChargee] => !!c[1]));
}

const LARGEUR_IMAGE_MM = 70;
const HAUTEUR_IMAGE_MAX_MM = 80;

function dimensionsImage(img: ImageChargee, largeurMax: number, hauteurMax: number): { w: number; h: number } {
  const echelle = Math.min(largeurMax / img.width, hauteurMax / img.height);
  return { w: img.width * echelle, h: img.height * echelle };
}

// ── PDF ──────────────────────────────────────────────────────────────────────

export async function exportCctpPdf(doc: DPGF, opts: CctpExportOptions): Promise<void> {
  const [{ default: JsPDF }, logo] = await Promise.all([import('jspdf'), loadLogoDataUrl(opts.settings.logoUrl)]);
  const pdf = new JsPDF({ orientation: orientationPdf(opts.orientation ?? ORIENTATION_CCTP), unit: 'mm', format: 'a4', compress: true });
  // Liberation Sans (≤, ≥, ≈, ≠, →...) ; à défaut Helvetica, et textePdf remplace alors ces symboles.
  const liberation = await installerLiberationSans(pdf);
  const famille = liberation ? POLICE_LIBERATION : 'helvetica';
  const margin = 18;
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const largeur = pageW - margin * 2;
  const garde = await pageDeGardeCctp(doc, opts);
  const letterhead = {
    title: cctpTitre(opts), subtitle: opts.projectName, reference: `v${doc.version}`, margin, logo,
    // Page de garde : ni nom ni adresse en pied (elle porte son bloc de dates). Pages suivantes : le mandataire.
    piedDePage: piedDePageDocument(opts.settings, { pageDeGarde: true }),
  };
  // Page de garde, puis le texte à la page suivante sous l'en-tête réduit (agence | document).
  drawPageDeGardePdf(pdf, opts.settings, logo, garde, margin);
  pdf.addPage();
  let y = Math.max(ENTETE_REDUIT_BAS, margin) + 2;
  const basDePage = pageH - 18;
  const place = (h: number) => { if (y + h > basDePage) { pdf.addPage(); y = Math.max(ENTETE_REDUIT_BAS, margin) + 2; } };

  pdf.setFont(famille,'bold');
  pdf.setFontSize(16);
  pdf.setTextColor(...GRIS_TEXTE);
  pdf.text(SOUS_TITRE, margin, y + 4);
  y += 10;
  const portee = [opts.batiment ? libelleBatiment(opts.batiment) : '', opts.lot ? suffixeLot(opts.lot) : ''].filter(Boolean).join(' · ');
  if (portee) {
    pdf.setFont(famille,'normal');
    pdf.setFontSize(11);
    pdf.setTextColor(...GRIS_DOUX);
    pdf.text(portee, margin, y + 2);
    y += 8;
  }

  const ecrire = (valeur: string, taille: number, style: 'normal' | 'bold' | 'italic', couleur: [number, number, number], retrait = 0, apres = 1.5) => {
    pdf.setFont(famille,style);
    pdf.setFontSize(taille);
    pdf.setTextColor(...couleur);
    const hLigne = taille * 0.42;
    for (const paragraphe of textePdf(valeur, { liberation }).split(/\n/)) {
      const lignes = pdf.splitTextToSize(paragraphe || ' ', largeur - retrait) as string[];
      for (const ligne of lignes) {
        place(hLigne);
        pdf.text(ligne, margin + retrait, y + hLigne * 0.8);
        y += hLigne;
      }
    }
    y += apres;
  };

  // Texte technique : gras, italique, souligné et couleur (voir cctpRichText).
  // Mise en lignes mot par mot, car splitTextToSize ne sait pas changer de police.
  const ecrireRiche = (valeur: string, taille: number, couleur: [number, number, number], retrait = 0, apres = 1.5) => {
    const police = (s: StyleRiche) => (s.b && s.i ? 'bolditalic' : s.b ? 'bold' : s.i ? 'italic' : 'normal');
    const mesurer = (t: string, s: StyleRiche) => {
      pdf.setFont(famille,police(s));
      pdf.setFontSize(taille);
      return pdf.getTextWidth(t);
    };
    const hLigne = taille * 0.42;
    for (const paragraphe of paragraphesRiches(textePdf(valeur, { liberation }))) {
      for (const ligne of mettreEnLignes(paragraphe, largeur - retrait, mesurer)) {
        place(hLigne);
        const base = y + hLigne * 0.8;
        let x = margin + retrait;
        for (const m of ligne) {
          const rgb = hexVersRgb(m.color, couleur);
          pdf.setFont(famille,police(m));
          pdf.setFontSize(taille);
          pdf.setTextColor(...rgb);
          pdf.text(m.text, x, base);
          if (m.u) {
            pdf.setDrawColor(...rgb);
            pdf.setLineWidth(0.2);
            pdf.line(x, base + 0.6, x + mesurer(m.text.replace(/\s+$/, ''), m), base + 0.6);
          }
          x += m.largeur;
        }
        y += hLigne;
      }
    }
    y += apres;
  };

  const blocsPdf = cctpBlocs(doc, opts.batiment?.id, opts.contexte);
  const images = await chargerImages(blocsPdf);
  let premierBlocPdf = true;
  for (const b of blocsPdf) {
    const retrait = Math.max(0, b.niveau - 3) * 4;
    // Chaque lot et chaque chapitre commence en haut d'une page (sauf le tout premier, déjà sous le titre).
    if (b.niveau <= 2 && !premierBlocPdf) { pdf.addPage(); y = Math.max(ENTETE_REDUIT_BAS, margin) + 2; }
    premierBlocPdf = false;
    if (b.niveau === 1) { place(34); y += 4; ecrire(`${b.numero}  ${b.titre}`, 13, 'bold', GRIS_TEXTE, 0, 2); }
    else if (b.niveau === 2) { place(26); y += 2; ecrire(`${b.numero}  ${b.titre}`, 11, 'bold', GRIS_TEXTE, 0, 1.5); }
    else { place(18); ecrire(`${b.numero}  ${b.titre}`, 10, 'bold', GRIS_TEXTE, retrait, 1); }
    if (b.batiments) ecrire(`Bâtiments concernés : ${b.batiments.join(', ')}`, 8.5, 'italic', GRIS_DOUX, retrait, 1);
    if (b.fiches) ecrire(`Fiches techniques : ${b.fiches.join(', ')}`, 8.5, 'italic', GRIS_DOUX, retrait, 1);
    if (b.texte) ecrireRiche(b.texte, 9.5, GRIS_TEXTE, retrait, b.localisation ? 1 : 2.5);
    // La localisation (pièce, ouvrage) vient sous le texte de l'article.
    if (b.localisation) ecrire(`Localisation : ${b.localisation}`, 8.5, 'italic', GRIS_DOUX, retrait, 2.5);
    for (const illustration of b.images ?? []) {
      const img = images.get(illustration.fileUrl);
      if (!img) continue;
      const { w, h } = dimensionsImage(img, Math.min(LARGEUR_IMAGE_MM, largeur - retrait), HAUTEUR_IMAGE_MAX_MM);
      place(h + (illustration.legende ? 8 : 2));
      pdf.addImage(img.dataUrl, 'JPEG', margin + retrait, y, w, h);
      y += h + 1.5;
      if (illustration.legende) ecrire(illustration.legende, 8.5, 'italic', GRIS_DOUX, retrait, 2.5);
      else y += 1;
    }
  }

  drawAgencyFooters(pdf, opts.settings, letterhead);
  await enregistrerPdf(pdf, cctpNomFichier(opts, 'pdf'), opts.sortie);
}

// ── Word ─────────────────────────────────────────────────────────────────────

export async function exportCctpDocx(doc: DPGF, opts: CctpExportOptions): Promise<void> {
  const {
    Document, Packer, Paragraph, TextRun, ImageRun, Header, Footer, PageNumber, AlignmentType, HeadingLevel, BorderStyle,
  } = await import('docx');
  const { compressImage } = await import('./imageCompression');
  const { settings } = opts;
  const cab = reglagesEntete(settings); // cabinet ou cotraitant mandataire

  const headerChildren: InstanceType<typeof Paragraph>[] = [];
  const logo = cab.logoUrl ? await compressImage(cab.logoUrl, 400, 400, 0.92, 'image/png').catch(() => null) : null;
  if (logo) {
    const h = 40;
    headerChildren.push(new Paragraph({
      children: [new ImageRun({ type: 'png', data: logo.buffer, transformation: { width: Math.round((logo.w / logo.h) * h), height: h } })],
    }));
  }
  headerChildren.push(
    new Paragraph({ children: [new TextRun({ text: cab.agencyName || '', bold: true, size: 20, color: '111827' })] }),
    new Paragraph({
      border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: 'D1D5DB' } },
      spacing: { after: 120 },
      children: [new TextRun({ text: [cab.address, cab.phone ? `Tél : ${cab.phone}` : '', cab.email].filter(Boolean).join('  ·  '), size: 15, color: '6B7280' })],
    }),
  );
  const bandeau = await partnerLogosParagraph();
  if (bandeau) headerChildren.push(bandeau);
  const garde = await pageDeGardeCctp(doc, opts);
  const pagination = new Paragraph({
    alignment: AlignmentType.RIGHT,
    children: [
      new TextRun({ text: 'P', bold: true, size: 15, color: '111827' }),
      new TextRun({ children: [PageNumber.CURRENT], bold: true, size: 15, color: '111827' }),
      new TextRun({ text: '|', bold: true, size: 15, color: '111827' }),
      new TextRun({ children: [PageNumber.TOTAL_PAGES], bold: true, size: 15, color: '111827' }),
    ],
  });
  // Pages suivantes : identité du mandataire ; la page de garde n'a que la pagination (son bloc de dates est dans le corps).
  const footerChildren = [
    new Paragraph({
      border: { top: { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' } },
      children: [new TextRun({ text: piedDePageMandataire(settings), size: 13, color: '6B7280' })],
    }),
    pagination,
  ];
  const firstFooterChildren = [
    new Paragraph({ border: { top: { style: BorderStyle.SINGLE, size: 4, color: 'D1D5DB' } }, children: [] }),
    pagination,
  ];

  const retrait = (niveau: number) => ({ left: Math.max(0, niveau - 3) * 360 });
  const body: InstanceType<typeof Paragraph>[] = [
    new Paragraph({ heading: HeadingLevel.TITLE, spacing: { after: 120 }, children: [new TextRun({ text: SOUS_TITRE, bold: true, size: 36, color: '111827' })] }),
  ];
  const sousTitre = [opts.projectName, opts.batiment ? libelleBatiment(opts.batiment) : '', opts.lot ? suffixeLot(opts.lot) : ''].filter(Boolean).join(' · ');
  if (sousTitre) body.push(new Paragraph({ spacing: { after: 360 }, children: [new TextRun({ text: sousTitre, size: 24, color: '6B7280' })] }));

  const blocsWord = cctpBlocs(doc, opts.batiment?.id, opts.contexte);
  const images = await chargerImages(blocsWord);
  let premierBlocWord = true;
  for (const b of blocsWord) {
    const debutDePage = b.niveau <= 2 && !premierBlocWord;
    premierBlocWord = false;
    const heading = b.niveau === 1 ? HeadingLevel.HEADING_1 : b.niveau === 2 ? HeadingLevel.HEADING_2 : HeadingLevel.HEADING_3;
    const taille = b.niveau === 1 ? 26 : b.niveau === 2 ? 22 : 20;
    body.push(new Paragraph({
      heading, keepNext: true, pageBreakBefore: debutDePage, indent: retrait(b.niveau), spacing: { before: b.niveau <= 2 ? 240 : 140, after: 80 },
      children: [new TextRun({ text: `${b.numero}  ${b.titre}`, bold: true, size: taille, color: '111827' })],
    }));
    const mention = (texte: string) => body.push(new Paragraph({
      indent: retrait(b.niveau), spacing: { after: 60 },
      children: [new TextRun({ text: texte, italics: true, size: 17, color: '6B7280' })],
    }));
    if (b.batiments) mention(`Bâtiments concernés : ${b.batiments.join(', ')}`);
    if (b.fiches) mention(`Fiches techniques : ${b.fiches.join(', ')}`);
    for (const segments of paragraphesRiches(b.texte)) {
      const brut = segments.map(x => x.text).join('');
      if (!brut.trim()) continue;
      const puce = /^\s*[-•]\s+/.test(brut);
      // La puce est retirée du premier morceau, qui porte les premiers caractères.
      const morceaux = puce ? segments.map((x, i) => (i === 0 ? { ...x, text: x.text.replace(/^\s*[-•]\s+/, '') } : x)) : segments;
      body.push(new Paragraph({
        indent: retrait(b.niveau), spacing: { after: 80 },
        ...(puce ? { bullet: { level: 0 } } : {}),
        children: morceaux.filter(x => x.text).map(x => new TextRun({
          text: x.text, size: 19, color: (x.color ?? '#111827').replace('#', '').toUpperCase(),
          bold: x.b || undefined, italics: x.i || undefined, underline: x.u ? {} : undefined,
        })),
      }));
    }
    // La localisation (pièce, ouvrage) vient sous le texte de l'article.
    if (b.localisation) mention(`Localisation : ${b.localisation}`);
    for (const illustration of b.images ?? []) {
      const img = images.get(illustration.fileUrl);
      if (!img) continue;
      // 265 px de large au plus (environ 7 cm), même proportion que le PDF.
      const echelle = Math.min(265 / img.width, 300 / img.height);
      const data = Uint8Array.from(atob(img.dataUrl.split(',')[1]), c => c.charCodeAt(0));
      body.push(new Paragraph({
        indent: retrait(b.niveau), spacing: { before: 60, after: illustration.legende ? 20 : 120 }, keepNext: !!illustration.legende,
        children: [new ImageRun({ type: 'jpg', data, transformation: { width: Math.round(img.width * echelle), height: Math.round(img.height * echelle) } })],
      }));
      if (illustration.legende) body.push(new Paragraph({
        indent: retrait(b.niveau), spacing: { after: 120 },
        children: [new TextRun({ text: illustration.legende, italics: true, size: 17, color: '6B7280' })],
      }));
    }
  }

  const paysage = (opts.orientation ?? ORIENTATION_CCTP) === 'paysage';
  const chrome = await docxSectionChrome({ agencyName: cab.agencyName, documentTitle: cctpTitre(opts), firstHeader: headerChildren, footer: footerChildren, firstFooter: firstFooterChildren, orientation: opts.orientation ?? ORIENTATION_CCTP });
  const document_ = new Document({
    // Sans style par défaut, Word retombe sur Times New Roman : la charte est en Arial.
    styles: {
      default: {
        document: { run: { font: 'Arial', size: 19, color: '111827' } },
        heading1: { run: { font: 'Arial', bold: true, size: 26, color: '111827' } },
        heading2: { run: { font: 'Arial', bold: true, size: 22, color: '111827' } },
        heading3: { run: { font: 'Arial', bold: true, size: 20, color: '111827' } },
        title: { run: { font: 'Arial', bold: true, size: 36, color: '111827' } },
      },
    },
    // Section 1 : la page de garde (logo en en-tête de première page). Section 2 : le texte,
    // sous l'en-tête réduit dès sa première page ; la pagination continue d'une section à l'autre.
    sections: [{
      ...chrome,
      children: await pageDeGardeDocx(garde, paysage ? { largeurMax: 620, hauteurMax: 250 } : { largeurMax: 600, hauteurMax: 380 }),
    }, {
      ...chrome,
      properties: { ...chrome.properties, titlePage: false as any },
      children: body,
    }],
  });
  const blob = await wordAvecProprietes(await Packer.toBlob(document_), { titre: cctpTitre(opts), settings, categorie: 'CCTP' });
  if (opts.sortie) { await opts.sortie(cctpNomFichier(opts, 'docx'), blob); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = cctpNomFichier(opts, 'docx');
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
