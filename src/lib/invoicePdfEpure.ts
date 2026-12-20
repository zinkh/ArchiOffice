// ── Facture en disposition « épurée » : reprise de la facture F-2026-24 ─────
// Mise en page de la facture que le cabinet émettait jusqu'ici depuis Zoho
// Invoice (modèle « Standard ») : titre « FACTURE » et solde exigible en haut à
// gauche, logo et coordonnées du cabinet en haut à droite, dates et conditions
// à gauche, « Facturer à » et « Expédier à » à droite, tableau à entête gris
// foncé (# · Article & Description · Quantité · Taux · Taxe · Montant), ligne de
// sous-total, total et solde exigible sur fond gris clair, synthèse des taxes,
// puis coordonnées bancaires et conditions de paiement.
//
// Pied de page sur deux lignes centrées (identifiants légaux du cabinet) et
// pagination « P1|2 » en bas à droite, comme tous les documents du cabinet.
//
// Montants au format de la facture d'origine : « 1.982,00 » dans les colonnes,
// « €2.378,40 » pour les totaux ; dates « 18.12.2026 ».
import type { AgencySettings } from './proposalExport';
import type { LogoImage } from './pdfLetterhead';
import { appliquerProprietesPdf, proprietesDocument } from './documentProperties';
import { policePdf, themeDe, type DocumentTheme } from './documentTheme';
import { colonnesImprimees, themeAvecModele, type ColonneFactureId, type ConfigFacture } from './documentModels';
import { montantEnLettres } from './numberToFrenchWords';
import type { FacturePdfDonnees, LigneFacturePdf, OptionsFacturePdf } from './invoicePdf';

type Rgb = [number, number, number];
const NOIR: Rgb = [33, 33, 33];
const GRIS: Rgb = [102, 102, 102];
const GRIS_CLAIR: Rgb = [119, 119, 119];
const FILET: Rgb = [221, 221, 221];
const ENTETE: Rgb = [60, 60, 60];
const FOND_SOLDE: Rgb = [245, 244, 243];
// Cotes relevées sur la facture F-2026-24 (A4, en mm).
const MARGE = 16;
const MARGE_DROITE = 12;
/** Hauteur réservée au pied de page (filet, deux lignes, pagination). */
const PIED = 19;

// ── Formats de la facture d'origine ──────────────────────────────────────────

/** « 1.982,00 » : point des milliers, virgule des décimales, deux décimales. */
export function nombreEpure(n: number): string {
  const v = Number.isFinite(n) ? n : 0;
  const [ent, dec] = Math.abs(v).toFixed(2).split('.');
  return `${v < 0 ? '-' : ''}${ent.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${dec}`;
}

const SYMBOLES: Record<string, string> = { EUR: '€', USD: '$', GBP: '£', CHF: 'CHF\u00a0' };

/** « €2.378,40 » : symbole de la devise devant le montant. */
export function montantEpure(n: number, devise = 'EUR'): string {
  const symbole = SYMBOLES[devise] ?? `${devise}\u00a0`;
  return n < 0 ? `-${symbole}${nombreEpure(-n)}` : `${symbole}${nombreEpure(n)}`;
}

/** Montant à la française (« 1 251,73 € ») pour le texte des lignes, comme sur l'original. */
const montantTexte = (n: number): string =>
  `${new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n || 0).replace(/[\u202f\u00a0]/g, '\u00a0')}\u00a0€`;

/** « 18.12.2026 ». */
export function dateEpure(iso?: string): string {
  if (!iso) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  if (m) return `${m[3]}.${m[2]}.${m[1]}`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
}

/** « Payable à réception » quand l'échéance est le jour de la facture, sinon le délai en jours. */
export function conditionsReglement(emission?: string, echeance?: string): string {
  if (!emission || !echeance) return 'Payable à réception';
  const jours = Math.round((Date.parse(echeance.slice(0, 10)) - Date.parse(emission.slice(0, 10))) / 86_400_000);
  if (!Number.isFinite(jours) || jours <= 0) return 'Payable à réception';
  return `Paiement à ${jours} jours`;
}

const pourcent = (taux: number): string =>
  `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(taux || 0)}%`;

/** Lignes d'une adresse saisie avec des virgules ou des retours à la ligne. */
const lignesAdresse = (adresse?: string): string[] =>
  (adresse || '').split(/\n|,\s*/).map(l => l.trim()).filter(Boolean);

const ht = (it: LigneFacturePdf) => (Number(it.quantity) || 0) * (Number(it.unit_price) || 0);
const tvaLigne = (it: LigneFacturePdf) => ht(it) * ((Number(it.vat_rate) || 0) / 100);

/** Lignes grises sous la désignation : suite de la description, affaire, avancement par phase. */
function detailsLigne(donnees: FacturePdfDonnees, config: ConfigFacture, index: number): string[] {
  const [, ...suite] = (donnees.items[index].description || '').split('\n');
  const details = suite.map(l => l.trim()).filter(Boolean);
  if (index !== 0) return details;
  if (config.blocs.detailAffaire) {
    if (donnees.projectName) details.push(donnees.projectName);
    if (donnees.projectAddress) details.push(donnees.projectAddress);
  }
  const phases = donnees.phases || [];
  if (config.blocs.avancementPhases && donnees.invoice_type === 'acompte' && phases.length > 0) {
    details.push('Avancement par phase :');
    phases.forEach(p => details.push(`${p.phase_name} : ${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(p.avancement_pct || 0)}% d'avancement, ${montantTexte(p.montant_phase)}`));
  }
  return details;
}

const LARGEURS: Record<Exclude<ColonneFactureId, 'designation'>, number> = {
  numero: 9.5, quantite: 20, prix_unitaire: 20, tva: 20, total_ht: 27.6,
};
const ALIGNEMENT: Record<ColonneFactureId, 'left' | 'right'> = {
  numero: 'left', designation: 'left', quantite: 'right', prix_unitaire: 'right', tva: 'right', total_ht: 'right',
};

/** Deux lignes du pied de page : identifiants légaux, puis texte du modèle (forme, capital, RCS) ou TVA. */
export function piedDePageEpure(settings: AgencySettings, config: ConfigFacture): [string, string] {
  const texte = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const premiere = [
    texte(settings.siret) ? `SIRET ${texte(settings.siret)}` : '',
    texte(settings.ape) ? `Code APE ${texte(settings.ape)}` : '',
    texte(settings.oaNumber) ? `Inscription OA ${texte(settings.oaNumber)}` : '',
  ].filter(Boolean).join(' | ');
  const seconde = config.piedDePageTexte
    || [texte(settings.agencyName), texte(settings.vatNumber) ? `TVA Intracommunautaire : ${texte(settings.vatNumber)}` : ''].filter(Boolean).join(' - ');
  return [premiere, seconde];
}

/** Construit la facture en disposition épurée (appelé par construireFacturePdf). */
export async function construireFactureEpuree(
  donnees: FacturePdfDonnees, settings: AgencySettings, config: ConfigFacture, options: OptionsFacturePdf = {},
): Promise<any> {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import('jspdf'), import('jspdf-autotable')]);
  const pdf: any = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const theme: DocumentTheme = themeAvecModele(themeDe(settings), config);
  const police = policePdf(theme);
  const compact = config.densite === 'compacte';
  const devise = donnees.currency || 'EUR';
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const largeur = pageW - MARGE - MARGE_DROITE;
  const xDroite = pageW - MARGE_DROITE;
  const basUtile = pageH - PIED;
  const fond = theme.styleTableau === 'accent' && theme.couleurAccent ? themeHex(theme.couleurAccent) : ENTETE;
  const filets = theme.styleTableau === 'filets';

  const ecrire = (style: 'normal' | 'bold', taille: number, couleur: Rgb) => {
    pdf.setFont(police, style);
    pdf.setFontSize(compact ? taille - 0.5 : taille);
    pdf.setTextColor(...couleur);
  };
  let y = 0;
  const place = (h: number) => {
    if (y + h > basUtile) { pdf.addPage(); y = 30.5; }
  };

  // ── En-tête : titre et solde à gauche, logo et cabinet à droite ─────────
  const totaux = (() => {
    let net = 0; let vat = 0;
    const parTaux = new Map<number, { base: number; montant: number }>();
    for (const it of donnees.items) {
      net += ht(it); vat += tvaLigne(it);
      const taux = Number(it.vat_rate) || 0;
      const c = parTaux.get(taux) ?? { base: 0, montant: 0 };
      parTaux.set(taux, { base: c.base + ht(it), montant: c.montant + tvaLigne(it) });
    }
    return { net, vat, gross: net + vat, tva: [...parTaux.entries()].sort((a, b) => a[0] - b[0]).map(([taux, v]) => ({ taux, ...v })) };
  })();

  const titre = (donnees.invoice_type === 'acompte' ? config.titreAcompte : config.titre).toUpperCase();
  ecrire('normal', 28, NOIR);
  pdf.text(titre, MARGE, 30.5);
  ecrire('bold', 9.5, GRIS);
  pdf.text(`N° de facture ${donnees.invoice_number || ''}`.trim(), MARGE, 36.5);
  ecrire('bold', 7.5, NOIR);
  pdf.text('Solde exigible', MARGE, 46.4);
  ecrire('bold', 12, NOIR);
  pdf.text(montantEpure(totaux.gross, devise), MARGE, 52);

  let yDroite = 20;
  const logo = options.logo;
  if (logo) {
    try {
      const h = 20;
      const w = Math.min(45, (logo.width / Math.max(1, logo.height)) * h);
      const hReel = (logo.height / Math.max(1, logo.width)) * w;
      pdf.addImage(logo.dataUrl, logo.format, xDroite - w, yDroite, w, hReel);
      yDroite += hReel + 4.6;
    } catch { yDroite += 2; /* un logo illisible ne doit pas emporter l'export */ }
  } else {
    yDroite = 26;
  }
  if (config.blocs.emetteur) {
    ecrire('bold', 10, NOIR);
    pdf.text(donnees.seller.name || '', xDroite, yDroite, { align: 'right' });
    yDroite += 4.7;
    ecrire('normal', 10, GRIS);
    const lignes = [donnees.seller.phone, donnees.seller.email, ...lignesAdresse(donnees.seller.address), 'France'].filter(Boolean) as string[];
    lignes.forEach(l => { pdf.text(l, xDroite, yDroite, { align: 'right' }); yDroite += 4.7; });
  }

  // ── Dates à gauche, destinataire à droite ───────────────────────────────
  y = Math.max(yDroite - 4.7, 63) + 12.4;
  const xClient = 127;
  const infos: [string, string][] = [
    ['Date de facture :', dateEpure(donnees.issue_date)],
    ['Conditions :', conditionsReglement(donnees.issue_date, donnees.due_date)],
    ['Date d’échéance :', dateEpure(donnees.due_date) || dateEpure(donnees.issue_date)],
  ];
  if (config.blocs.referenceAffaire && donnees.affaire_invoice_number) infos.push(['Réf. affaire :', donnees.affaire_invoice_number]);
  let yInfos = y + 1.6;
  infos.forEach(([libelle, valeur]) => {
    ecrire('normal', 10, GRIS);
    pdf.text(libelle, MARGE, yInfos);
    ecrire('normal', 10, NOIR);
    pdf.text(valeur, MARGE + 45, yInfos);
    yInfos += 7.4;
  });

  let yClient = y;
  ecrire('normal', 10, GRIS);
  pdf.text('Facturer à', xClient, yClient);
  yClient += 5;
  ecrire('bold', 10, NOIR);
  const largeurClient = xDroite - xClient;
  const nomClient = pdf.splitTextToSize(donnees.buyer.name || 'Client', largeurClient) as string[];
  pdf.text(nomClient, xClient, yClient);
  yClient += 4.6 * nomClient.length;
  ecrire('normal', 10, NOIR);
  const lignesClient = [
    donnees.buyer.attention ? `À l'attention de : ${donnees.buyer.attention}` : '',
    ...lignesAdresse(donnees.buyer.address), 'France',
  ].filter(Boolean);
  lignesClient.forEach(l => {
    const morceaux = pdf.splitTextToSize(l, largeurClient) as string[];
    pdf.text(morceaux, xClient, yClient);
    yClient += 4.6 * morceaux.length;
  });
  if (config.blocs.expedierA) {
    yClient += 5.4;
    ecrire('normal', 10, GRIS);
    pdf.text('Expédier à', xClient, yClient);
    yClient += 4.8;
    ecrire('normal', 10, NOIR);
    const morceaux = pdf.splitTextToSize(donnees.buyer.name || 'Client', largeurClient) as string[];
    pdf.text(morceaux, xClient, yClient);
    yClient += 4.6 * morceaux.length;
  }
  y = Math.max(yInfos, yClient) + 7.5;

  // ── Lignes de la facture ────────────────────────────────────────────────
  const colonnes = colonnesImprimees(config);
  const avecTva = colonnes.some(c => c.id === 'tva');
  const largeurFixe = colonnes.reduce((s, c) => s + (c.id === 'designation' ? 0 : LARGEURS[c.id]), 0);
  const largeurDesignation = largeur - largeurFixe;
  const padding = compact ? 2 : 3.4;
  const tailleTexte = compact ? 8.5 : 9.5;
  const tailleDetail = compact ? 7 : 7.5;
  const interTexte = compact ? 3.8 : 4.2;
  const interDetail = compact ? 3.6 : 4.15;

  // Contenu calculé d'avance : les cellules à deux styles (désignation, taxe) sont dessinées à la main.
  const montantLigne = (it: LigneFacturePdf) => (config.montantLigneTtc ? ht(it) + tvaLigne(it) : ht(it));
  const lignesTableau = donnees.items.map((it, i) => {
    pdf.setFont(police, 'normal');
    pdf.setFontSize(tailleTexte);
    const premiere = (it.description || '').split('\n')[0] || '';
    const principales = pdf.splitTextToSize(premiere, largeurDesignation - 4) as string[];
    pdf.setFontSize(tailleDetail);
    const details = detailsLigne(donnees, config, i).flatMap(l => pdf.splitTextToSize(l, largeurDesignation - 4) as string[]);
    // Dernière ligne de base depuis le haut du texte, puis la marge basse relevée sur l'original.
    const derniere = 2.4 + (principales.length - 1) * interTexte + (details.length ? interTexte + (details.length - 1) * interDetail - 0.4 : 0);
    return { it, principales, details, hauteur: padding + derniere + (compact ? 3 : 4.6) };
  });

  const valeur = (id: ColonneFactureId, i: number): string => {
    const it = donnees.items[i];
    switch (id) {
      case 'numero': return String(i + 1);
      case 'designation': return '';
      case 'quantite': return nombreEpure(Number(it.quantity) || 0);
      case 'prix_unitaire': return nombreEpure(Number(it.unit_price) || 0);
      case 'tva': return '';
      case 'total_ht': return nombreEpure(montantLigne(it));
    }
  };
  const columnStyles: Record<number, Record<string, unknown>> = {};
  colonnes.forEach((c, i) => {
    columnStyles[i] = { halign: ALIGNEMENT[c.id], cellWidth: c.id === 'designation' ? largeurDesignation : LARGEURS[c.id] };
  });
  const iDesignation = colonnes.findIndex(c => c.id === 'designation');
  const iTva = colonnes.findIndex(c => c.id === 'tva');
  const iMontant = colonnes.findIndex(c => c.id === 'total_ht');

  const foot: any[][] = [];
  const sousTotal = config.montantLigneTtc ? totaux.gross : totaux.net;
  if (avecTva && iTva === colonnes.length - 2 && iMontant === colonnes.length - 1) {
    foot.push([
      { content: 'Sous-total', colSpan: colonnes.length - 2, styles: { halign: 'right', fontStyle: 'bold' } },
      { content: nombreEpure(totaux.vat), styles: { halign: 'right' } },
      { content: nombreEpure(sousTotal), styles: { halign: 'right' } },
    ]);
  } else {
    foot.push([
      { content: 'Sous-total', colSpan: colonnes.length - 1, styles: { halign: 'right', fontStyle: 'bold' } },
      { content: nombreEpure(sousTotal), styles: { halign: 'right' } },
    ]);
  }

  place(30);
  autoTable(pdf, {
    startY: y,
    margin: { left: MARGE, right: MARGE, top: 20, bottom: PIED },
    tableWidth: largeur,
    theme: 'plain',
    head: [colonnes.map(c => c.libelle)],
    body: lignesTableau.map((_, i) => colonnes.map(c => valeur(c.id, i))),
    foot,
    showFoot: 'lastPage',
    styles: { font: police, fontSize: tailleTexte, textColor: NOIR, cellPadding: { top: padding, bottom: padding, left: 2.2, right: 2.6 }, valign: 'top' },
    headStyles: filets
      ? { fillColor: [255, 255, 255], textColor: NOIR, fontStyle: 'normal', fontSize: compact ? 9 : 10, lineWidth: { bottom: 0.4 }, lineColor: NOIR }
      : { fillColor: fond, textColor: [255, 255, 255], fontStyle: 'normal', fontSize: compact ? 9 : 10, cellPadding: { top: 2.4, bottom: 2.4, left: 2.2, right: 2.6 } },
    footStyles: { fillColor: [255, 255, 255], textColor: NOIR, fontStyle: 'normal', lineWidth: { top: 0.2, bottom: 0.2 }, lineColor: FILET, cellPadding: { top: 2.6, bottom: 3, left: 2.2, right: 2.6 } },
    columnStyles,
    didParseCell: (cell: any) => {
      if (cell.section === 'head') cell.cell.styles.halign = ALIGNEMENT[colonnes[cell.column.index]?.id ?? 'designation'];
      if (cell.section === 'body') {
        cell.cell.styles.minCellHeight = lignesTableau[cell.row.index].hauteur;
        if (cell.column.index === iDesignation || cell.column.index === iTva) cell.cell.text = [];
      }
    },
    didDrawCell: (cell: any) => {
      if (cell.section !== 'body') return;
      const ligne = lignesTableau[cell.row.index];
      pdf.setDrawColor(...FILET);
      pdf.setLineWidth(0.2);
      pdf.line(cell.cell.x, cell.cell.y + cell.cell.height, cell.cell.x + cell.cell.width, cell.cell.y + cell.cell.height);
      const yTexte = cell.cell.y + padding + 2.4;
      if (cell.column.index === iDesignation) {
        const x = cell.cell.x + 2;
        pdf.setFont(police, 'normal');
        pdf.setFontSize(tailleTexte);
        pdf.setTextColor(...NOIR);
        ligne.principales.forEach((l, k) => pdf.text(l, x, yTexte + k * interTexte));
        let yd = yTexte + ligne.principales.length * interTexte - 0.4;
        pdf.setFontSize(tailleDetail);
        pdf.setTextColor(...GRIS_CLAIR);
        ligne.details.forEach(d => { pdf.text(d, x, yd); yd += interDetail; });
      } else if (cell.column.index === iTva) {
        const x = cell.cell.x + cell.cell.width - 2.6;
        pdf.setFont(police, 'normal');
        pdf.setFontSize(tailleTexte);
        pdf.setTextColor(...NOIR);
        pdf.text(nombreEpure(tvaLigne(ligne.it)), x, yTexte, { align: 'right' });
        pdf.setFontSize(tailleDetail);
        pdf.setTextColor(...GRIS_CLAIR);
        pdf.text(`${nombreEpure(Number(ligne.it.vat_rate) || 0)}%`, x, yTexte + interTexte, { align: 'right' });
      }
    },
  });
  y = (pdf as any).lastAutoTable.finalY + 2.8;

  // ── Mentions à gauche, total et solde exigible à droite ─────────────────
  const textes = [config.mentions, config.notes].filter(Boolean).join('\n');
  const lignesMentions = textes
    ? textes.split('\n').flatMap(l => { pdf.setFontSize(7); return pdf.splitTextToSize(l, largeur * 0.5) as string[]; })
    : [];
  const hMentions = lignesMentions.length * 3.8;
  place(Math.max(hMentions, 4) + 30);
  if (lignesMentions.length) {
    ecrire('normal', 7, NOIR);
    lignesMentions.forEach((l, k) => pdf.text(l, MARGE, y + k * 3.8));
  }
  const xLibelle = 159.3;
  const xBoite = 107;
  let yTotaux = y + Math.max(hMentions - 3.8, 0) + 6.4;
  ecrire('bold', 9, NOIR);
  pdf.text('Total', xLibelle, yTotaux, { align: 'right' });
  pdf.text(montantEpure(totaux.gross, devise), xDroite - 2.6, yTotaux, { align: 'right' });
  yTotaux += 4.8;
  pdf.setFillColor(...FOND_SOLDE);
  pdf.rect(xBoite, yTotaux, xDroite - xBoite, 10.4, 'F');
  pdf.text('Solde exigible', xLibelle, yTotaux + 6.4, { align: 'right' });
  pdf.text(montantEpure(totaux.gross, devise), xDroite - 2.6, yTotaux + 6.4, { align: 'right' });
  y = yTotaux + 10.4 + 6;

  if (config.blocs.totalEnLettres) {
    const lettres = montantEnLettres(totaux.gross, devise === 'EUR' ? 'euro' : devise);
    if (lettres) {
      ecrire('normal', 8, NOIR);
      const l = pdf.splitTextToSize(`Arrêtée la présente facture à la somme de ${lettres} TTC.`, largeur) as string[];
      place(l.length * 3.6 + 2);
      pdf.text(l, MARGE, y);
      y += l.length * 3.6 + 3;
    }
  }

  // ── Synthèse des taxes ──────────────────────────────────────────────────
  if (config.blocs.syntheseTaxes) {
    y += 9.6;
    place(34);
    ecrire('normal', 10, GRIS);
    pdf.text('Synthèse des taxes', MARGE, y);
    y += 5;
    const lignes = (totaux.tva.length ? totaux.tva : [{ taux: 0, base: totaux.net, montant: 0 }])
      .map(t => [`TVA ${pourcent(t.taux)} (${pourcent(t.taux)})`, nombreEpure(t.base), nombreEpure(t.montant), nombreEpure(t.base + t.montant)]);
    autoTable(pdf, {
      startY: y,
      margin: { left: MARGE, right: MARGE, top: 20, bottom: PIED },
      tableWidth: largeur,
      theme: 'plain',
      head: [['Détail des taxes', 'Montant soumis aux taxes (€)', 'Montant de la taxe (€)', 'Montant total (€)']],
      body: lignes,
      foot: [['Total', montantEpure(totaux.net, devise), montantEpure(totaux.vat, devise), montantEpure(totaux.gross, devise)]],
      showFoot: 'lastPage',
      styles: { font: police, fontSize: compact ? 8.5 : 9, textColor: NOIR, cellPadding: { top: 3.4, bottom: 3.4, left: 2.6, right: 2.6 }, valign: 'middle' },
      headStyles: filets
        ? { fillColor: [255, 255, 255], textColor: NOIR, fontStyle: 'normal', fontSize: compact ? 9 : 10, lineWidth: { bottom: 0.4 }, lineColor: NOIR }
        : { fillColor: fond, textColor: [255, 255, 255], fontStyle: 'normal', fontSize: compact ? 9 : 10, cellPadding: { top: 2, bottom: 2, left: 2.6, right: 2.6 } },
      bodyStyles: { lineWidth: { bottom: 0.2 }, lineColor: FILET },
      footStyles: { fillColor: [255, 255, 255], textColor: NOIR, fontStyle: 'bold', lineWidth: { top: 0.2, bottom: 0.2 }, lineColor: FILET },
      columnStyles: { 1: { halign: 'right', cellWidth: 40 }, 2: { halign: 'right', cellWidth: 31 }, 3: { halign: 'right', cellWidth: 37 } },
      didParseCell: (cell: any) => { if (cell.section !== 'body' && cell.column.index > 0) cell.cell.styles.halign = 'right'; },
    });
    y = (pdf as any).lastAutoTable.finalY + 10;
  }

  // ── Coordonnées bancaires et conditions de paiement ─────────────────────
  const section = (titreSection: string, sousTitre: string | null, corps: string[], tailleCorps: number) => {
    pdf.setFontSize(tailleCorps);
    const lignes = corps.flatMap(l => pdf.splitTextToSize(l, largeur) as string[]);
    const inter = tailleCorps >= 10 ? 4.6 : 3.7;
    place(12 + (sousTitre ? 7 : 0) + lignes.length * inter);
    ecrire('normal', 10, GRIS);
    pdf.text(titreSection, MARGE, y);
    y += 5.7;
    if (sousTitre) {
      ecrire('normal', 7.5, NOIR);
      pdf.text(pdf.splitTextToSize(sousTitre, largeur)[0] ?? '', MARGE, y);
      y += 7.4;
    }
    ecrire('normal', tailleCorps, NOIR);
    lignes.forEach((l, k) => pdf.text(l, MARGE, y + k * inter));
    y += lignes.length * inter + 11;
  };

  if (config.blocs.coordonneesBancaires && (donnees.seller.iban || donnees.seller.bic || config.texteBancaire)) {
    const corps = [
      'Coordonnées Bancaires :',
      donnees.seller.iban ? `IBAN : ${donnees.seller.iban}` : '',
      donnees.seller.bic ? `Code B.I.C : ${donnees.seller.bic}` : '',
      ...config.texteBancaire.split('\n'),
    ].filter(l => l.trim());
    const objet = (donnees.items[0]?.description || '').split('\n')[0] || null;
    section('Coordonnées Bancaires', objet, corps, 10);
  }
  section('Conditions de paiement', null, config.conditions.split('\n'), 7.5);

  // ── Pied de page et pagination ──────────────────────────────────────────
  const [pied1, pied2] = piedDePageEpure(settings, config);
  const total = pdf.internal.getNumberOfPages();
  for (let p = 1; p <= total; p++) {
    pdf.setPage(p);
    pdf.setDrawColor(...FILET);
    pdf.setLineWidth(0.2);
    pdf.line(14, pageH - 17.8, pageW - 10, pageH - 17.8);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);
    pdf.setTextColor(...NOIR);
    if (pied1) pdf.text(pdf.splitTextToSize(pied1, largeur)[0] ?? '', pageW / 2, pageH - 14.6, { align: 'center' });
    if (pied2) pdf.text(pdf.splitTextToSize(pied2, largeur)[0] ?? '', pageW / 2, pageH - 10.9, { align: 'center' });
    ecrire('bold', 7.5, NOIR);
    pdf.text(`P${p}|${total}`, xDroite, pageH - 5, { align: 'right' });
  }
  appliquerProprietesPdf(pdf, proprietesDocument({ titre: `${titre} ${donnees.invoice_number || ''}`.trim(), settings }));
  return pdf;
}

const themeHex = (hex: string): Rgb => {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
