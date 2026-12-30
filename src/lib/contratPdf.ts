// Contrat de maîtrise d'œuvre en PDF, à la charte du cabinet : les articles (contratTexte.ts), les
// signatures, puis les annexes (conventions du groupement, plan et photos de la proposition).
import type { jsPDF } from 'jspdf';
import type { ContratMOE, Proposal } from '../types';
import { contratFieldsFromProposal } from './contratFromProposal';
import { completerContrat, estModifiable } from './contratDetails';
import {
  annexesDuContrat, articlesDuContrat, nomClient, type ArticleContrat, type BlocContrat, type ContexteContrat, type TableauContrat,
} from './contratTexte';
import { conventionsDuContrat } from './conventionsMoe';
import {
  BAS_UTILE, Curseur, dessinerConvention, dessinerSignatures, GRIS_DOUX, HAUT, INTERLIGNE, MARGE, type AutoTable,
} from './conventionsPdf';
import { compressImage } from './imageCompression';
import { drawAgencyFooters, drawAgencyHeader, fetchAgencySettings, loadCotraitantIdentities, loadGroupementHeader, loadLogoDataUrl, tableauGris } from './pdfLetterhead';
import { textePdf } from './pdfTexte';
import { orderIllustrations, parseProposalIllustrations } from './proposalIllustrations';
import { textesDeProposition } from './contratTextesProposition';
import { resolveSignedUrl } from './signedStorageUrl';

export const TYPE_CONTRAT_LABELS: Record<string, string> = {
  construction_neuve: 'Construction neuve',
  rehabilitation: 'Réhabilitation / Rénovation',
  concours: "Concours d'architecture",
  amo: 'Mission AMO',
  diagnostic: 'Diagnostic / Audit',
  urbanisme: 'Urbanisme / PLU',
};

export const TYPE_MOA_LABELS: Record<string, string> = {
  prive: 'Maître d\'ouvrage privé',
  public: 'Maître d\'ouvrage public',
  copropriete: 'Copropriété',
};

export function fmtMontant(n?: number | null) {
  if (n == null) return 'À compléter';
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n).replace(/\u202f/g, '\u00a0');
}

const CORPS = 8.5;
const RETRAIT_LISTE = 4;
const LARGEUR_LIBELLE = 46;

/** Texte imprimable ; une ponctuation double ou un numéro d'article ne passe jamais seul à la ligne. */
const enTexte = (t: string): string => textePdf(t)
  .replace(/ ([;:!?»])/g, '\u00a0$1')
  .replace(/« /g, '«\u00a0')
  .replace(/\b(articles?|annexe|loi n°|[LR]\.) (?=[\dLR])/g, '$1\u00a0');

const finDuTableau = (doc: jsPDF): number => (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;

function dessinerChamps(c: Curseur, champs: [string, string][], autoTable: AutoTable): void {
  autoTable(c.doc, {
    startY: c.y - 3, theme: 'plain', rowPageBreak: 'avoid',
    margin: { left: MARGE, right: MARGE, top: HAUT, bottom: 297 - BAS_UTILE },
    body: champs.map(([libelle, valeur]) => [enTexte(libelle), enTexte(valeur)]),
    styles: { fontSize: CORPS, cellPadding: { top: 0.7, bottom: 0.7, left: 0, right: 2 }, textColor: [17, 24, 39] },
    columnStyles: { 0: { cellWidth: LARGEUR_LIBELLE, textColor: GRIS_DOUX } },
  });
  c.y = finDuTableau(c.doc) + 4;
}

function dessinerTableau(c: Curseur, tableau: TableauContrat, autoTable: AutoTable): void {
  // L'entête et la première ligne restent ensemble.
  c.reserver(18);
  const base = tableauGris(MARGE);
  const droite = new Set(tableau.droite ?? []);
  autoTable(c.doc, {
    ...base,
    startY: c.y - 1,
    margin: { left: MARGE, right: MARGE, top: HAUT, bottom: 297 - BAS_UTILE },
    head: [tableau.entete.map(enTexte)], body: tableau.lignes.map(l => l.map(enTexte)),
    foot: tableau.total ? [tableau.total.map(enTexte)] : undefined,
    showFoot: 'lastPage', rowPageBreak: 'avoid',
    didParseCell: (data: { column: { index: number }; cell: { styles: Record<string, unknown> } }) => {
      if (!droite.has(data.column.index)) return;
      data.cell.styles.halign = 'right';
      data.cell.styles.cellWidth = 'wrap';
    },
  });
  c.y = finDuTableau(c.doc) + 6;
}

const HAUTEUR_DEBUT_TABLEAU = 26;

/** Place à garder sous un titre pour qu'il ne reste pas seul en bas de page. */
const placeSousTitre = (suivant: BlocContrat | undefined): number =>
  suivant?.type === 'tableau' ? HAUTEUR_DEBUT_TABLEAU : INTERLIGNE * (suivant?.type === 'intertitre' ? 5 : 3);

function dessinerBloc(c: Curseur, bloc: BlocContrat, suivant: BlocContrat | undefined, autoTable: AutoTable): void {
  switch (bloc.type) {
    case 'titre':
      c.reserver(INTERLIGNE + 2.5 + placeSousTitre(suivant));
      c.y += 1.5;
      c.style(true, 9);
      c.texte(enTexte(bloc.texte));
      c.y += 0.8;
      return;
    case 'intertitre':
      c.reserver(INTERLIGNE * 3);
      c.y += 0.5;
      c.style(true, CORPS, GRIS_DOUX);
      c.texte(enTexte(bloc.texte));
      c.y += 0.3;
      return;
    case 'p':
      c.style(false, CORPS);
      c.texte(enTexte(bloc.texte));
      c.y += 1.2;
      return;
    case 'liste':
      c.style(false, CORPS);
      for (const element of bloc.elements) {
        c.reserver(INTERLIGNE);
        c.doc.text('-', MARGE + 1, c.y);
        c.texte(enTexte(element), MARGE + RETRAIT_LISTE, c.largeur - RETRAIT_LISTE);
      }
      c.y += 1.2;
      return;
    case 'champs': return dessinerChamps(c, bloc.champs, autoTable);
    case 'tableau': return dessinerTableau(c, bloc.tableau, autoTable);
  }
}

function dessinerArticle(c: Curseur, article: ArticleContrat, numero: number, autoTable: AutoTable): void {
  // Le titre d'un article ne reste jamais seul en bas de page.
  const [premier, second] = article.blocs;
  c.reserver(INTERLIGNE * 6 + (premier?.type === 'titre' ? placeSousTitre(second) : 0));
  c.y += 3;
  c.style(true, 10.5);
  c.texte(`Article ${numero}. ${article.titre}`);
  c.doc.setDrawColor(200, 200, 200);
  c.doc.setLineWidth(0.2);
  c.doc.line(MARGE, c.y - 2.4, MARGE + c.largeur, c.y - 2.4);
  c.y += 2.4;
  article.blocs.forEach((b, i) => dessinerBloc(c, b, article.blocs[i + 1], autoTable));
}

interface ImageContrat { dataUrl: string; w: number; h: number; legende: string }

/** Plan et photos de la proposition. Une image illisible est ignorée, jamais bloquante. */
async function chargerIllustrations(proposition: Proposal | undefined): Promise<ImageContrat[]> {
  const liste = orderIllustrations(parseProposalIllustrations(proposition?.illustrations));
  const images = await Promise.all(liste.map(async (ill): Promise<ImageContrat | null> => {
    try {
      const img = await compressImage(await resolveSignedUrl(ill.file_url), 1600, 1100, 0.85);
      return img ? { dataUrl: img.dataUrl, w: img.w, h: img.h, legende: ill.caption } : null;
    } catch (e) {
      console.error('Illustration du contrat illisible', e);
      return null;
    }
  }));
  return images.filter((i): i is ImageContrat => !!i);
}

const HAUTEUR_IMAGE_MAX = 110;

function dessinerIllustrations(doc: jsPDF, images: ImageContrat[], numeroAnnexe: number): void {
  doc.addPage();
  const c = new Curseur(doc, doc.internal.pageSize.getWidth() - 2 * MARGE);
  c.style(false, CORPS, GRIS_DOUX);
  c.texte(`Annexe ${numeroAnnexe} au contrat de maîtrise d'œuvre`);
  c.y += 2;
  c.style(true, 14);
  c.texte('Plan et photos');
  c.y += 3;
  for (const image of images) {
    const echelle = Math.min(c.largeur / image.w, HAUTEUR_IMAGE_MAX / image.h);
    const [w, h] = [image.w * echelle, image.h * echelle];
    c.reserver(h + 10);
    doc.addImage(image.dataUrl, image.dataUrl.startsWith('data:image/png') ? 'PNG' : 'JPEG', MARGE + (c.largeur - w) / 2, c.y, w, h);
    c.y += h + 5;
    c.style(false, 8, GRIS_DOUX);
    if (image.legende) c.texte(textePdf(image.legende));
    c.y += 4;
  }
}

/**
 * Le contrat tel qu'il s'imprime : un brouillon reçoit de sa proposition ce qui lui manque encore. Un
 * contrat signé est imprimé tel qu'il est enregistré, la proposition ne le complète plus.
 */
export function contratAImprimer(contrat: ContratMOE, proposition?: Proposal): ContratMOE {
  if (!proposition || !estModifiable(contrat)) return contrat;
  const champs = contratFieldsFromProposal(proposition);
  return completerContrat(contrat, { ...champs, details: { ...textesDeProposition(), ...champs.details } });
}

export async function generateContratPdf(source: ContratMOE, proposition?: Proposal) {
  const [{ default: JsPDF }, { default: autoTableBrut }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const autoTable = autoTableBrut as unknown as AutoTable;
  const contrat = contratAImprimer(source, proposition);
  const doc = new JsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

  // En-tête et pied du cabinet, comme les autres documents. Le mandataire (cotraitant) tient l'en-tête
  // principal ; le cabinet et les autres cotraitants passent dans le bandeau « En groupement avec ».
  const settings = await fetchAgencySettings();
  const membres = [{ contact_id: contrat.client_id }, ...(contrat.cotraitants || []), ...(contrat.sous_traitants || [])];
  const [logo, { mandataire, partnerLogos }, identites, images] = await Promise.all([
    loadLogoDataUrl(settings.logoUrl), loadGroupementHeader(contrat.cotraitants), loadCotraitantIdentities(membres), chargerIllustrations(proposition),
  ]);
  const ctx: ContexteContrat = { settings, identites: new Map(identites.map(i => [i.contactId, i])) };
  const letterhead = {
    title: "Contrat de maîtrise d'œuvre",
    subtitle: TYPE_CONTRAT_LABELS[contrat.type_contrat] ?? contrat.type_contrat,
    reference: contrat.numero ? `Réf. : ${contrat.numero}` : undefined,
    margin: MARGE, logo, partnerLogos, mandataire,
  };
  const c = new Curseur(doc, doc.internal.pageSize.getWidth() - 2 * MARGE);
  c.y = drawAgencyHeader(doc, settings, letterhead) + 8;

  c.style(true, 16);
  c.texte("Contrat d'architecte");
  c.y += 3;
  c.style(false, 9.5, GRIS_DOUX);
  c.texte([TYPE_CONTRAT_LABELS[contrat.type_contrat], TYPE_MOA_LABELS[contrat.type_moa]].filter(Boolean).join(' - '));
  c.y += 1;
  c.style(true, 10);
  c.texte(textePdf(contrat.intitule_projet || ''));
  c.y += 1;

  const conventions = conventionsDuContrat(contrat, ctx);
  articlesDuContrat(contrat, ctx, annexesDuContrat(contrat, ctx, images.length > 0))
    .forEach((article, i) => dessinerArticle(c, article, i + 1, autoTable));

  // Tous les cadres de signature tiennent sur la même page, par rangées de deux.
  c.reserver(20 + 35 * Math.ceil((2 + (contrat.cotraitants?.length ?? 0)) / 2));
  c.y += 3;
  c.style(true, 10.5);
  c.texte('Signatures');
  dessinerSignatures(c, [
    { nom: textePdf(nomClient(contrat)), qualite: 'Le client' },
    { nom: textePdf(settings.agencyName || ''), qualite: "L'architecte" },
    ...(contrat.cotraitants || []).map(ct => ({
      nom: textePdf(ct.contact_name || ct.specialty || ''), qualite: ct.mandataire ? 'Mandataire du groupement' : 'Cotraitant',
    })),
  ]);

  conventions.forEach((convention, i) => dessinerConvention(doc, convention, i + 1, autoTable));
  if (images.length > 0) dessinerIllustrations(doc, images, conventions.length + 1);

  drawAgencyFooters(doc, settings, letterhead);

  doc.save(`Contrat_MOE_${contrat.numero || contrat.intitule_projet || 'nouveau'}.pdf`);
}
