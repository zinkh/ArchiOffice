// ── Suivi VISA : exports PDF et Excel de la fiche et du récapitulatif ─────────
// Charte du cabinet (.claude/rules/exports-charte.md) : en-tête avec logo, tableaux en nuances de
// gris, pied de page avec l'adresse et pagination « P1|2 ». Les états (V, VO, R, SO) restent du
// texte : aucune couleur n'est nécessaire. Les mentions de responsabilité du visa closent chaque
// document. La construction des lignes est pure (testée) ; seuls les `export*` touchent jsPDF/ExcelJS.
import type { AgencySettings } from './proposalExport';
import { drawAgencyFooters, drawAgencyHeader, loadLogoDataUrl, tableauGris, TABLEAU_GRIS } from './pdfLetterhead';
import { ajouterFeuille, chargerLogo, enregistrerClasseur, nouveauClasseur } from './xlsxLetterhead';
import { ETAT_COURTS, MENTIONS_VISA, TYPE_LIBELLES, dateFr, indicateursParEtat, type VisaEtat } from './visaSuivi';
import type { FicheVisa, LigneRecapVisa, LigneVisa, RecapVisa } from './visaSuiviApi';

export interface LotVisa { id: string; lot_number: string; lot_title: string }

export const ENTETES_FICHE = ['Type', 'Désignation', 'Émetteur / fabricant', 'Ind.', 'Date doc.', 'Date récep.', 'Ex.', 'État', 'Observations'];
export const ENTETES_RECAP = ['Lot', 'Entreprise', 'Envoi', 'Type', 'Désignation', 'Émetteur / fabricant', 'Ind.', 'Date récep.', 'Ex.', 'État', 'Observations'];

const lotLibelle = (lot: LotVisa | undefined) => (lot ? `Lot ${lot.lot_number} ${lot.lot_title}`.trim() : 'Sans lot');
const exemplaires = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));

export function lignesFiche(lignes: readonly LigneVisa[]): string[][] {
  return lignes.map(l => [
    TYPE_LIBELLES[l.type], l.designation, l.emetteur ?? '', l.indice ?? '', dateFr(l.date_document),
    dateFr(l.date_reception), exemplaires(l.nb_exemplaires), ETAT_COURTS[l.etat], l.observations ?? '',
  ]);
}

/** Récapitulatif trié par lot, entreprise, envoi puis ordre de saisie, avec le libellé du lot. */
export function lignesRecap(lignes: readonly LigneRecapVisa[], lots: readonly LotVisa[]): string[][] {
  const parLot = new Map(lots.map(l => [l.id, l]));
  const numero = (l: LigneRecapVisa) => parLot.get(l.lot_id ?? '')?.lot_number ?? '~';
  return [...lignes]
    .sort((a, b) => numero(a).localeCompare(numero(b), 'fr', { numeric: true })
      || (a.entreprise_nom ?? '').localeCompare(b.entreprise_nom ?? '', 'fr')
      || (a.numero_envoi ?? 0) - (b.numero_envoi ?? 0) || a.position - b.position)
    .map(l => [
      lotLibelle(parLot.get(l.lot_id ?? '')), l.entreprise_nom ?? '', l.numero_envoi ? String(l.numero_envoi) : '',
      TYPE_LIBELLES[l.type], l.designation, l.emetteur ?? '', l.indice ?? '', dateFr(l.date_reception),
      exemplaires(l.nb_exemplaires), ETAT_COURTS[l.etat], l.observations ?? '',
    ]);
}

export function resumeIndicateurs(lignes: readonly { etat: VisaEtat }[]): string {
  const i = indicateursParEtat(lignes);
  return `${i.total} document(s) : ${(['en_attente', 'V', 'VO', 'R', 'SO'] as VisaEtat[]).map(e => `${ETAT_COURTS[e]} ${i[e]}`).join(', ')}`;
}

const nomFichier = (prefixe: string, projet: string, ext: string) => `${prefixe}_${projet.replace(/[^\p{L}\p{N}]+/gu, '_')}.${ext}`;

function titreFiche(fiche: FicheVisa) {
  return `Fiche VISA${fiche.numero_envoi ? ` n° ${fiche.numero_envoi}` : ''}`;
}

function infosFiche(fiche: FicheVisa, lot: LotVisa | undefined): string[] {
  return [
    lotLibelle(lot),
    `Entreprise : ${fiche.entreprise_nom || 'non renseignée'}`,
    `Réception : ${dateFr(fiche.date_reception) || 'non renseignée'}${fiche.date_visa ? `    Visa du ${dateFr(fiche.date_visa)}` : ''}`,
    ...(fiche.comments ? [`Observations : ${fiche.comments}`] : []),
  ];
}

// ── PDF ──────────────────────────────────────────────────────────────────────

async function nouveauPdf(settings: AgencySettings, paysage: boolean) {
  const [{ default: jsPDF }, { default: autoTable }, logo] = await Promise.all([
    import('jspdf'), import('jspdf-autotable'), loadLogoDataUrl(settings.logoUrl),
  ]);
  return { doc: new jsPDF({ orientation: paysage ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' }), autoTable, logo };
}

function poserMentions(doc: any, y: number, margin: number) {
  const largeur = doc.internal.pageSize.getWidth() - margin * 2;
  const texte = MENTIONS_VISA.flatMap(m => doc.splitTextToSize(m, largeur) as string[]);
  const hauteur = texte.length * 4 + 4;
  if (y + hauteur > doc.internal.pageSize.getHeight() - 20) { doc.addPage(); y = 20; }
  doc.setFont('helvetica', 'italic'); doc.setFontSize(8); doc.setTextColor(...TABLEAU_GRIS.texte);
  doc.text(texte, margin, y + 4);
}

function poserInfos(doc: any, y: number, margin: number, infos: string[]): number {
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(...TABLEAU_GRIS.texte);
  const largeur = doc.internal.pageSize.getWidth() - margin * 2;
  for (const info of infos) {
    const lignes = doc.splitTextToSize(info, largeur) as string[];
    doc.text(lignes, margin, y + 3);
    y += lignes.length * 4.2;
  }
  return y + 3;
}

export async function exportFicheVisaToPDF(fiche: FicheVisa, lot: LotVisa | undefined, settings: AgencySettings, projectName: string): Promise<void> {
  const { doc, autoTable, logo } = await nouveauPdf(settings, true);
  const margin = 14;
  const titre = titreFiche(fiche);
  let y = drawAgencyHeader(doc, settings, { title: titre, subtitle: projectName, logo, margin });
  y = poserInfos(doc, y, margin, infosFiche(fiche, lot));
  const corps = lignesFiche(fiche.lignes);
  autoTable(doc, {
    ...tableauGris(margin), startY: y, head: [ENTETES_FICHE],
    body: corps.length ? corps : [[{ content: 'Aucun document sur cette fiche.', colSpan: ENTETES_FICHE.length, styles: { halign: 'center' } }]],
    columnStyles: { 3: { halign: 'center', cellWidth: 10 }, 4: { cellWidth: 20 }, 5: { cellWidth: 20 }, 6: { halign: 'center', cellWidth: 9 }, 7: { halign: 'center', cellWidth: 14 } },
  });
  poserMentions(doc, (doc as any).lastAutoTable?.finalY ?? y, margin);
  drawAgencyFooters(doc, settings, { title: titre, margin });
  doc.save(nomFichier(`Fiche_VISA${fiche.numero_envoi ? `_${fiche.numero_envoi}` : ''}`, projectName, 'pdf'));
}

export async function exportRecapVisaToPDF(recap: Pick<RecapVisa, 'lignes' | 'lots'>, filtres: string[], settings: AgencySettings, projectName: string): Promise<void> {
  const { doc, autoTable, logo } = await nouveauPdf(settings, true);
  const margin = 12;
  const titre = 'Récapitulatif des visas';
  let y = drawAgencyHeader(doc, settings, { title: titre, subtitle: projectName, logo, margin });
  y = poserInfos(doc, y, margin, [resumeIndicateurs(recap.lignes), ...filtres]);
  const corps = lignesRecap(recap.lignes, recap.lots);
  autoTable(doc, {
    ...tableauGris(margin), startY: y, head: [ENTETES_RECAP],
    body: corps.length ? corps : [[{ content: 'Aucun document pour ces filtres.', colSpan: ENTETES_RECAP.length, styles: { halign: 'center' } }]],
    styles: { ...tableauGris(margin).styles, fontSize: 7 },
    columnStyles: { 2: { halign: 'center', cellWidth: 9 }, 6: { halign: 'center', cellWidth: 9 }, 7: { cellWidth: 18 }, 8: { halign: 'center', cellWidth: 8 }, 9: { halign: 'center', cellWidth: 12 } },
  });
  poserMentions(doc, (doc as any).lastAutoTable?.finalY ?? y, margin);
  drawAgencyFooters(doc, settings, { title: titre, margin });
  doc.save(nomFichier('Recapitulatif_VISA', projectName, 'pdf'));
}

// ── Excel ────────────────────────────────────────────────────────────────────

export async function exportFicheVisaToExcel(fiche: FicheVisa, lot: LotVisa | undefined, settings: AgencySettings, projectName: string): Promise<void> {
  const [wb, logo] = await Promise.all([nouveauClasseur(), chargerLogo(settings)]);
  const feuille = ajouterFeuille(wb, {
    nom: titreFiche(fiche), settings, logo, title: titreFiche(fiche), subtitle: projectName, paysage: true,
    infos: infosFiche(fiche, lot),
    colonnes: [
      { header: ENTETES_FICHE[0], width: 18 }, { header: ENTETES_FICHE[1], width: 46 }, { header: ENTETES_FICHE[2], width: 28 },
      { header: ENTETES_FICHE[3], width: 6, align: 'center' }, { header: ENTETES_FICHE[4], width: 12, align: 'center' },
      { header: ENTETES_FICHE[5], width: 12, align: 'center' }, { header: ENTETES_FICHE[6], width: 6, align: 'center' },
      { header: ENTETES_FICHE[7], width: 9, align: 'center' }, { header: ENTETES_FICHE[8], width: 40 },
    ],
  });
  for (const l of lignesFiche(fiche.lignes)) feuille.ligne(l);
  feuille.vide();
  for (const m of MENTIONS_VISA) feuille.ligne([m], { italique: true, fusionner: true });
  await enregistrerClasseur(wb, nomFichier(`Fiche_VISA${fiche.numero_envoi ? `_${fiche.numero_envoi}` : ''}`, projectName, 'xlsx'));
}

export async function exportRecapVisaToExcel(recap: Pick<RecapVisa, 'lignes' | 'lots'>, filtres: string[], settings: AgencySettings, projectName: string): Promise<void> {
  const [wb, logo] = await Promise.all([nouveauClasseur(), chargerLogo(settings)]);
  const feuille = ajouterFeuille(wb, {
    nom: 'Récapitulatif VISA', settings, logo, title: 'Récapitulatif des visas', subtitle: projectName, paysage: true,
    infos: [resumeIndicateurs(recap.lignes), ...filtres],
    colonnes: [
      { header: ENTETES_RECAP[0], width: 26 }, { header: ENTETES_RECAP[1], width: 26 }, { header: ENTETES_RECAP[2], width: 7, align: 'center' },
      { header: ENTETES_RECAP[3], width: 16 }, { header: ENTETES_RECAP[4], width: 44 }, { header: ENTETES_RECAP[5], width: 26 },
      { header: ENTETES_RECAP[6], width: 6, align: 'center' }, { header: ENTETES_RECAP[7], width: 12, align: 'center' },
      { header: ENTETES_RECAP[8], width: 6, align: 'center' }, { header: ENTETES_RECAP[9], width: 9, align: 'center' }, { header: ENTETES_RECAP[10], width: 36 },
    ],
  });
  for (const l of lignesRecap(recap.lignes, recap.lots)) feuille.ligne(l);
  feuille.vide();
  for (const m of MENTIONS_VISA) feuille.ligne([m], { italique: true, fusionner: true });
  await enregistrerClasseur(wb, nomFichier('Recapitulatif_VISA', projectName, 'xlsx'));
}
